import { expect, test, type Page } from "@playwright/test";
import { buyerOrderFixture, fulfillJson, recordCancellation, setupMobileAccount } from "./helpers/mobileAccount";
import { createRefreshSession } from "./helpers/caseRefresh";
import { orderCalculation } from "./helpers/orderCalculation";

const checkoutId = "2a957f1c-ec13-4c35-aaa2-ff758b175e87";
const otherId = "00000000-0000-0000-0000-000000000001";
const reason = "Отмена группы";
const dialog = (page: Page) => page.getByRole("dialog");
const action = (page: Page, name: string) => dialog(page).getByRole("button", { name, exact: true });

async function expectCancelled(page: Page, id: number) {
  await expect(page.getByRole("button", { name: "Проверить результат отмены", exact: true })).toHaveCount(0);
  await expect(dialog(page)).toBeHidden();
  await page.getByRole("button", { name: `Подробнее о заказе №${id}`, exact: true }).first().click();
  await expect(dialog(page).getByText("Отменён", { exact: true }).first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeHidden();
}

async function setup(page: Page, baseURL: string | undefined, role: "customer" | "seller" = "customer", width = 1280, prepare?: () => Promise<void>) {
  await page.setViewportSize({ width, height: 900 });
  const account = await setupMobileAccount(page, baseURL);
  const order = (id: number, checkout: string | null, day: number) => ({
    ...buyerOrderFixture(id, "BOOKED", day), promotion: { code: "FIGURE500", checkoutId: checkout, originalGoodsAmount: "4500.00", discountAmount: "500.00" },
    paymentProofImageId: null as number | null,
  });
  const target = order(41, checkoutId, 20);
  const sibling = order(42, checkoutId, 19);
  const unrelated = order(43, otherId, 18);
  const historical = order(44, checkoutId, 17);
  recordCancellation(historical);
  if (role === "seller") for (const row of [target, sibling, unrelated, historical]) {
    row.product.sellerId = 1;
    row.canCancel = false;
  }
  const foreign = order(45, otherId, 16);
  foreign.product.sellerId = 90;
  foreign.userInfo.id = 90;
  const rows = [target, sibling, unrelated, historical, ...(role === "customer" ? [foreign] : [])];
  account[role === "customer" ? "customerOrders" : "sellerOrders"] = rows;
  const state = { account, target, sibling, unrelated, historical, rows, writes: [] as unknown[], direct: false,
    result: "accepted", partial: false, failControl: false, cannotTargetStatus: false, cases: [] as unknown[] };
  await page.route("**/order/*/cases", route => fulfillJson(route, new URL(route.request().url()).pathname === "/order/41/cases" ? state.cases : []));
  await page.route("**/order/*/CANCELLED", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    expect(new URL(route.request().url()).pathname).toBe("/order/41/CANCELLED");
    const body = route.request().postDataJSON();
    state.writes.push(body);
    if (!body.cancelPromoGroup) {
      expect(body).toEqual({ comment: reason });
      if (state.direct) { recordCancellation(target); return fulfillJson(route, 41); }
      return fulfillJson(route, { code: "ORDER_PROMO_GROUP_REQUIRED", message: "Требуется группа" }, 409);
    }
    expect(body).toEqual({ comment: reason, cancelPromoGroup: true });
    if (state.result === "cannot") {
      if (state.cannotTargetStatus) { target.actualStatus = "COMPLETED"; target.termsVersion = 1; target.canCancel = false; }
      return fulfillJson(route, { code: "ORDER_PROMO_GROUP_CANNOT_CANCEL", message: "Нельзя отменить" }, 409);
    }
    if (state.result === "open") return fulfillJson(route, { code: "ORDER_CASE_ALREADY_OPEN", message: "Открыто обращение" }, 409);
    if (state.result === "expired") return fulfillJson(route, { code: "TOKEN_INVALID_OR_EXPIRED", message: "Истёк токен" }, 401);
    recordCancellation(target);
    if (!state.partial) recordCancellation(sibling);
    if (state.failControl) account.ordersStatus = 503;
    if (state.result === "lost") return route.abort("connectionfailed");
    return fulfillJson(route, 41);
  });
  await page.route("**/order/41/cancellation-request?*", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    state.writes.push(new URL(route.request().url()).searchParams.get("comment"));
    state.cases.push({ buyerId: 1, sellerId: 10, orderCase: { id: 8, orderId: 41, state: "OPEN", kind: "CANCELLATION_REQUEST", openedBy: 1, openingComment: reason } });
    return fulfillJson(route, 8);
  });
  await prepare?.();
  await page.goto(role === "customer" ? "/dashboard/purchase" : "/dashboard/sales");
  await page.getByRole("button", { name: "Отменить", exact: true }).first().click();
  await dialog(page).getByLabel("Причина отмены").fill(reason);
  return state;
}

for (const [role, width] of [["customer", 1280], ["customer", 393], ["seller", 1280]] as const) test(`F18 ${role} ${width}: explicit one-request group cancellation`, async ({ page, baseURL }) => {
  const state = await setup(page, baseURL, role, width);
  await action(page, "Отменить заказ").click();
  const group = dialog(page).getByTestId("promo-cancel-group");
  await expect(group).toContainText("Заказ №42");
  await expect(group).toContainText("Заказ №44");
  await expect(group).toContainText("Не входит в отмену");
  await expect(group).not.toContainText("Заказ №43");
  await expect(group).not.toContainText("Заказ №45");
  await expect(action(page, "Отменить всю группу")).toBeEnabled();
  await action(page, "Отменить всю группу").dblclick();
  await expectCancelled(page, 41);
  await expectCancelled(page, 42);
  expect(state.writes).toEqual([{ comment: reason }, { comment: reason, cancelPromoGroup: true }]);
  expect([state.target.actualStatus, state.sibling.actualStatus, state.unrelated.actualStatus]).toEqual(["CANCELLED", "CANCELLED", "BOOKED"]);
});

test("F18 separate cancellation with promo uses the ordinary payload", async ({page, baseURL}) => {
  const state = await setup(page, baseURL);
  state.direct = true;
  await action(page, "Отменить заказ").click();
  await expectCancelled(page, 41);
  expect(state.writes).toEqual([{ comment: reason }]);
  expect(state.sibling.actualStatus).toBe("BOOKED");
});

for (const role of ["customer", "seller"] as const) test(`F19 ${role}: F18 group includes a free ASSEMBLING order`, async ({ page, baseURL }) => {
  const state = await setup(page, baseURL, role);
  state.sibling.actualStatus = "ASSEMBLING";
  state.sibling.calculation = orderCalculation({ goodsAmount: "0.00", deliveryAmount: "0.00", totalAmount: "0.00",
    confirmedPaidAmount: "0.00", remainingAmount: "0.00" });
  state.sibling.promotion.originalGoodsAmount = "500.00";
  await action(page, "Отменить заказ").click();
  await expect(dialog(page).getByTestId("promo-cancel-group")).toContainText("Заказ №42");
  await expect(action(page, "Отменить всю группу")).toBeEnabled();
  await action(page, "Отменить всю группу").click();
  await expectCancelled(page, 41);
  await expectCancelled(page, 42);
  expect(state.writes).toEqual([{ comment: reason }, { comment: reason, cancelPromoGroup: true }]);
});

test("F18 declining group cancellation does not send another POST", async ({page, baseURL}) => {
  const state = await setup(page, baseURL);
  await action(page, "Отменить заказ").click();
  await expect(action(page, "Отменить всю группу")).toBeEnabled();
  await action(page, "Назад").click();
  await expect(dialog(page)).toBeHidden();
  expect(state.writes).toEqual([{ comment: reason }]);
});

test("F18 changed group conditions require another explicit agreement", async ({page, baseURL}) => {
  const state = await setup(page, baseURL);
  await action(page, "Отменить заказ").click();
  await expect(action(page, "Отменить всю группу")).toBeEnabled();
  state.sibling.termsVersion = 1;
  await action(page, "Отменить всю группу").click();
  await expect(dialog(page).getByText(/Состав или условия группы изменились/)).toBeVisible();
  expect(state.writes).toHaveLength(1);
  await action(page, "Отменить всю группу").click();
  await expect(page.getByText("Группа заказов отменена", { exact: true }).first()).toBeVisible();
  expect(state.writes).toHaveLength(2);
});

test("F18 sibling status change before confirmation prevents the group POST", async ({page, baseURL}) => {
  const state = await setup(page, baseURL);
  await action(page, "Отменить заказ").click();
  await expect(action(page, "Отменить всю группу")).toBeEnabled();
  state.sibling.actualStatus = "COMPLETED";
  state.sibling.termsVersion = 1;
  await action(page, "Отменить всю группу").click();
  await expect(dialog(page).getByText(/Состав или условия группы изменились/)).toBeVisible();
  await expect(action(page, "Отменить всю группу")).toBeDisabled();
  expect(state.writes).toHaveLength(1);
});

test("F18 GROUP_CANNOT_CANCEL requires an explicit individual request", async ({page, baseURL}) => {
  const state = await setup(page, baseURL);
  state.result = "cannot";
  await action(page, "Отменить заказ").click();
  await action(page, "Отменить всю группу").click();
  await expect(action(page, "Запросить отмену текущего заказа")).toBeEnabled();
  expect(state.writes).toHaveLength(2);
  await action(page, "Запросить отмену текущего заказа").click();
  await expect(page.getByText("Запрос отмены отправлен", { exact: true }).first()).toBeVisible();
  expect(state.writes).toHaveLength(3);
});

test("F18 GROUP_CANNOT_CANCEL offers no individual request for a completed target", async ({page, baseURL}) => {
  const state = await setup(page, baseURL);
  state.result = "cannot";
  state.cannotTargetStatus = true;
  await action(page, "Отменить заказ").click();
  await action(page, "Отменить всю группу").click();
  await expect(page.getByRole("button", { name: "Запросить отмену текущего заказа", exact: true })).toHaveCount(0);
  await expect.poll(() => state.writes.length).toBe(2);
  expect(state.target.actualStatus).toBe("COMPLETED");
});

test("F18 incomplete group blocks consent; a nullable checkout cannot be guessed from the code", async ({page, baseURL}) => {
  const state = await setup(page, baseURL);
  state.target.promotion.checkoutId = null;
  await action(page, "Отменить заказ").click();
  await expect(action(page, "Отменить всю группу")).toBeDisabled();
  await expect(dialog(page).getByText(/Не удалось подтвердить состав группы/)).toBeVisible();
  expect(state.writes).toHaveLength(1);
});

test("F18 open-case rejection retains the group reservation and only permits reads", async ({page, baseURL}) => {
  const state = await setup(page, baseURL);
  state.result = "open";
  await action(page, "Отменить заказ").click();
  await action(page, "Отменить всю группу").click();
  await expect(dialog(page).getByText(/Его номер в ответе отсутствует/)).toBeVisible();
  await action(page, "Проверить результат").click();
  await expect(action(page, "Проверить результат")).toBeEnabled();
  expect(state.writes).toHaveLength(2);
});

test("F18 token refresh and reconnect cannot replay the group POST", async ({page, baseURL}) => {
  const session = createRefreshSession(page, baseURL!);
  const state = await setup(page, baseURL, "customer", 1280, session.prepare);
  state.result = "expired";
  await action(page, "Отменить заказ").click();
  await expect(action(page, "Отменить всю группу")).toBeEnabled();
  const before = await session.beforeRefresh();
  await action(page, "Отменить всю группу").click();
  await session.expectRefreshed(before);
  await session.reconnect();
  expect(state.writes).toEqual([{ comment: reason }, { comment: reason, cancelPromoGroup: true }]);
});

test("F18 noncancellable sibling blocks group and missing target snapshot prevents request", async ({page, baseURL}) => {
  const state = await setup(page, baseURL);
  state.sibling.actualStatus = "COMPLETED";
  await action(page, "Отменить заказ").click();
  await expect(action(page, "Отменить всю группу")).toBeDisabled();
  await expect(action(page, "Запросить отмену текущего заказа")).toBeEnabled();
  state.target.promotion.checkoutId = null;
  await action(page, "Запросить отмену текущего заказа").click();
  await expect(dialog(page).getByText(/Не удалось сверить группу/)).toBeVisible();
  await expect(action(page, "Запросить отмену текущего заказа")).toHaveCount(0);
  await expect(action(page, "Отменить всю группу")).toBeDisabled();
  expect(state.writes).toHaveLength(1);
});

test("F18 lost group response with partial cancellation retains reservation and reconciles every order", async ({page, baseURL}) => {
  const state = await setup(page, baseURL);
  state.result = "lost";
  state.partial = true;
  await action(page, "Отменить заказ").click();
  await action(page, "Отменить всю группу").click();
  await expect(action(page, "Проверить результат")).toBeEnabled();
  await expect(dialog(page).getByText(/Результат отмены не подтверждён/)).toBeVisible();
  await action(page, "Закрыть окно отмены заказа").click();
  await page.getByRole("button", { name: "Отменить", exact: true }).first().click();
  await expect(action(page, "Отменить заказ")).toBeDisabled();
  await dialog(page).locator("form").evaluate(form => (form as HTMLFormElement).requestSubmit());
  expect(state.writes).toHaveLength(2);
  await action(page, "Закрыть окно отмены заказа").click();
  const recovery = page.getByRole("button", { name: "Проверить результат отмены", exact: true }).first();
  await recovery.click();
  await expect(recovery).toBeEnabled();
  expect(state.writes).toHaveLength(2);
  recordCancellation(state.sibling);
  await recovery.click();
  await expect(page.getByText("Группа заказов отменена", { exact: true }).first()).toBeVisible();
  expect(state.writes).toHaveLength(2);
});

test("F18 failed control GET leaves both orders reserved until successful reconciliation", async ({page, baseURL}) => {
  const state = await setup(page, baseURL);
  state.failControl = true;
  await action(page, "Отменить заказ").click();
  await action(page, "Отменить всю группу").click();
  await expect(dialog(page).getByText(/Не удалось проверить результат отмены/)).toBeVisible();
  await expect(action(page, "Проверить результат")).toBeEnabled();
  expect(state.writes).toHaveLength(2);
  state.account.ordersStatus = 200;
  await action(page, "Проверить результат").click();
  await expect(dialog(page)).toBeHidden();
  expect(state.writes).toHaveLength(2);
});
