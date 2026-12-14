import { checkoutFixtureToken, checkoutPreviewResponse, expectCheckoutHeaders } from "./helpers/checkout";
import { expect, test, type Page, type Route } from "@playwright/test";
import { adminCaseFixture, adminOrderFixture, setupAdmin } from "./helpers/admin";
import { adminReviewFixture } from "./helpers/adminPaymentReview";
import { fulfillJson, png, setupMobileAccount } from "./helpers/mobileAccount";

type Reviewer = "seller" | "admin";
type Stage = "prepayment" | "full";
type EventRow = { id: number; actor_id: number; kind: string; payload: string };
const buyerId = 10, sellerId = 2, adminId = 1;
const address = "Тестовый ПВЗ 201";
const apiUrl = "http://127.0.0.1:41799";
const proof = { name: "receipt.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") };

async function marketplace(buyer: Page, seller: Page, admin: Page, baseURL: string, preorder: boolean,
  beforeDecision?: (role: Reviewer, version: number) => Promise<void>, beforeSubmit?: () => Promise<void>) {
  await setupMobileAccount(buyer, baseURL, apiUrl);
  await buyer.context().addCookies([{ name: "access_token", value: checkoutFixtureToken(buyerId), url: baseURL }]);
  const sellerState = await setupMobileAccount(seller, baseURL, apiUrl);
  const adminState = await setupAdmin(admin, baseURL, "ADMIN", apiUrl);
  const order = { ...adminOrderFixture(201, "BOOKED", preorder ? 1000 : 0), termsVersion: 0,
    deliveryCarrier: "YANDEX", deliveryAddress: address, canLeaveReview: false, reviewId: null };
  Object.assign(order.product, { count: 1, price: 4000, availability: preorder ? "PREORDER" : "PURCHASABLE",
    prepaymentAmount: preorder ? 1000 : 0 });
  const money = order.calculation!;
  Object.assign(money, { confirmedPaidAmount: "0.00", totalAmount: null, deliveryAmount: null, remainingAmount: null });
  const history: EventRow[] = [];
  adminState.orders = [];
  adminState.cases = [];
  adminState.reviewHistory[201] = history;
  let created = false, imageId = 77;
  const decisions: string[] = [];
  const reviewRequests: string[] = [];
  function event(kind: string, actor: number, payload: object) {
    history.push({ kind, actor_id: actor, id: history.length + 1, payload: JSON.stringify(payload) });
    order.termsVersion++;
  }
  async function on(page: Page, path: string, respond: (route: Route) => Promise<void>) {
    await page.route(apiUrl + path, route => route.request().method() === "OPTIONS"
      ? fulfillJson(route, null) : respond(route));
  }
  for (const [page, id] of [[buyer, buyerId], [seller, sellerId]] as const) {
    await on(page, "/auth/profile", route => fulfillJson(route, { id, login: "user" + id, role: "USER" }));
    await on(page, "/order/201/terms-history", route => fulfillJson(route, history));
  }
  await on(buyer, "/basket/find", route => fulfillJson(route, created ? [] : [
    { product: order.product, count: 1, availableCount: 1, enoughStock: true }]));
  await on(buyer, "/order/customer", route => fulfillJson(route, created
    ? [{ ...order, userInfo: { ...order.userInfo, id: sellerId } }] : []));
  await on(buyer, "/order?productId=*", route => fulfillJson(route, { addresses: [], sellerTransfers: [] }));
  await on(buyer, "/order/promo/preview", route => fulfillJson(route, checkoutPreviewResponse(route, [{ product: order.product }])));
  await on(buyer, "/order/BOOKED", async route => {
    expectCheckoutHeaders(route);
    expect(route.request().postDataJSON()).toEqual([{ productId: order.product.id, count: 1, deliveryCarrier: "YANDEX", deliveryAddress: address }]);
    expect(created).toBe(false);
    created = true;
    sellerState.sellerOrders = [order];
    adminState.orders = [order];
    await fulfillJson(route, [201]);
  });
  await on(buyer, "/accounts/participant/2", route => fulfillJson(route, [
    { id: 70, participantId: 2, username: "Фикстура", entityValue: "TEST", transferMoney: "BANK_CARD" }]));
  await on(buyer, "/images?tag=ORDER&entityId=201", route => fulfillJson(route, [++imageId]));
  await on(buyer, "/order/201/payments/*", async route => {
    const stage = route.request().url().split("/").at(-1);
    expect(["prepayment", "full"]).toContain(stage);
    const status = stage === "prepayment" ? "AWAITING_PREPAYMENT" : "AWAITING_PAYMENT";
    expect(order.actualStatus).toBe(status);
    const request = route.request().postDataJSON();
    await beforeSubmit?.();
    if (request.expectedVersion !== order.termsVersion) {
      await fulfillJson(route, { code: "ORDER_TERMS_STALE", message: "Версия изменилась" }, 409);
      return;
    }
    expect(request).toEqual({ expectedVersion: order.termsVersion, imageId });
    event("PAYMENT_SUBMITTED", buyerId, request);
    order.paymentProofImageId = imageId;
    order.actualStatus = status + "_APPROVAL";
    await fulfillJson(route, 201);
  });
  for (const [role, page, prefix, actor] of [
    ["seller", seller, "/order/201", sellerId], ["admin", admin, "/admin/actions/agents/2/orders/201", adminId],
  ] as const) {
    await on(page, "/images?ids=*", route => fulfillJson(route, [{ fileName: "receipt.png", contentType: "image/png", imageData: png }]));
    await on(page, prefix + "/payments/review/*", async route => {
      const approve = route.request().url().endsWith("/approve");
      reviewRequests.push(route.request().url());
      const request = route.request().postDataJSON();
      await beforeDecision?.(role, request.expectedVersion);
      if (request.expectedVersion !== order.termsVersion) {
        await fulfillJson(route, { code: "ORDER_TERMS_STALE", message: "Версия изменилась" }, 409);
        return;
      }
      expect(order.actualStatus).toMatch(/^AWAITING_(PREPAYMENT|PAYMENT)_APPROVAL$/);
      const partial = order.actualStatus === "AWAITING_PREPAYMENT_APPROVAL";
      expect(request).toEqual({ expectedVersion: order.termsVersion, ...(!approve && { reason: expect.any(String) }) });
      if (approve) Object.assign(money, partial ? { confirmedPaidAmount: "1000.00" } :
        { confirmedPaidAmount: "4500.00", remainingAmount: "0.00" });
      event(approve ? "PAYMENT_APPROVED" : "PAYMENT_RETURNED", actor,
        { request, imageId: order.paymentProofImageId, confirmedPaidAmount: money.confirmedPaidAmount });
      order.actualStatus = approve ? (partial ? "AWAITING_PAYMENT" : "ASSEMBLING") :
        (partial ? "AWAITING_PREPAYMENT" : "AWAITING_PAYMENT");
      decisions.push(role + (approve ? "/approve" : "/return"));
      await fulfillJson(route, 201);
    });
  }
  await on(seller, "/order/201/delivery", async route => {
    const request = route.request().postDataJSON();
    expect(request).toMatchObject({ expectedVersion: order.termsVersion, deliveryAmount: "500.00" });
    event("DELIVERY_CHANGED", sellerId, { before: { deliveryAmount: null }, after: request });
    Object.assign(money, { totalAmount: "4500.00", deliveryAmount: "500.00",
      remainingAmount: money.confirmedPaidAmount === "1000.00" ? "3500.00" : "4500.00" });
    await fulfillJson(route, 201);
  });
  await on(buyer, "/order/201/COMPLETED*", async route => {
    expect(order.actualStatus).toBe("ON_THE_WAY");
    order.actualStatus = "COMPLETED";
    order.canLeaveReview = true;
    await fulfillJson(route, 201);
  });
  return { order, history, money, decisions, reviewRequests };
}

async function book(buyer: Page) {
  await buyer.bringToFront();
  await buyer.goto("/checkout");
  await buyer.getByRole("radio", { name: "Служба доставки и новый адрес" }).check();
  await buyer.getByRole("combobox", { name: /Служба доставки/ }).click();
  await buyer.getByRole("option", { name: "Яндекс", exact: true }).click();
  await buyer.getByRole("textbox", { name: /Адрес доставки или ПВЗ/ }).fill(address);
  await buyer.getByRole("button", { name: "Оформить заказ", exact: true }).click();
  await expect(buyer.getByRole("heading", { name: /^Заказ оформлен!$|^Заказы оформлены!$/ })).toBeVisible();
}

async function adminAction(page: Page, action: "Подтвердить заказ" | "Отправить") {
  await page.bringToFront();
  await page.goto("/admin/orders?status=all");
  await page.getByRole("button", { name: "Открыть заказ #201" }).click();
  await page.getByRole("button", { name: action, exact: true }).click();
  const dialog = page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: action, exact: true }) });
  if (action === "Отправить") await dialog.getByLabel("Ссылка доставки").fill("https://example.test/track");
  await dialog.getByRole("button", { name: action, exact: true }).click();
}

async function submitProof(page: Page, stage: Stage, previousReason?: string) {
  await page.bringToFront();
  await page.goto("/dashboard/purchase");
  const action = stage === "full" ? "Подтвердить оплату" : "Подтвердить предоплату";
  await page.getByRole("button", { name: action, exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: stage === "full" ? "Подтверждение оплаты" : "Подтверждение предоплаты" });
  if (previousReason) await expect(dialog.getByText("Причина возврата чека: " + previousReason)).toBeVisible();
  await dialog.locator('input[type="file"]').setInputFiles(proof);
  await dialog.getByRole("button", { name: action, exact: true }).click();
}

async function openReview(page: Page, role: Reviewer, stage: Stage) {
  await page.bringToFront();
  await page.goto(role === "admin" ? "/admin/orders?status=all" : "/dashboard/sales");
  if (role === "admin") await page.getByRole("button", { name: "Открыть заказ #201" }).click();
  const opener = page.getByRole("button", { name: stage === "prepayment" ? "Подтвердить предоплату" : "Проверить оплату", exact: true }).last();
  try {
    await expect(opener, role + " can open the current receipt").toBeVisible();
  } catch (error) {
    await test.info().attach(role + "-order", { body: await page.locator("body").ariaSnapshot(), contentType: "text/plain" });
    throw error;
  }
  await opener.click();
  return page.getByRole("dialog", { name: "Проверка платежа по заказу №201" });
}

async function setDelivery(seller: Page) {
  await seller.bringToFront();
  await seller.goto("/dashboard/sales");
  await seller.getByRole("button", { name: "Подробнее о заказе №201" }).first().click();
  await seller.getByRole("button", { name: "Изменить условия доставки" }).click();
  const unknown = seller.getByLabel("Стоимость уточняется");
  if (await unknown.isChecked()) await unknown.uncheck();
  await seller.getByLabel("Стоимость доставки (RUB)").fill("500");
  await seller.getByLabel("Причина изменения").fill("Согласована доставка");
  await seller.getByRole("button", { name: "Сохранить условия" }).click();
}

for (const flow of ["ordinary", "seller-first", "admin-first"] as const) {
  test("one order from checkout to review eligibility: " + flow, async ({ browser, page: buyer, baseURL }) => {
    test.setTimeout(100_000);
    const seller = await browser.newPage({ baseURL });
    const admin = await browser.newPage({ baseURL });
    const pages = { seller, admin };
    try {
      const preorder = flow !== "ordinary";
      const { order, money, decisions, reviewRequests, history } = await marketplace(buyer, seller, admin, baseURL!, preorder);
      await book(buyer);
      await adminAction(admin, "Подтвердить заказ");
      const paidAtStart = money.confirmedPaidAmount;
      async function payment(stage: Stage, reviewer: Reviewer) {
        const returner = reviewer === "seller" ? "admin" : "seller";
        const original = money.confirmedPaidAmount;
        const reason = "Нужен новый чек " + stage;
        await submitProof(buyer, stage);
        await expect.poll(() => order.actualStatus).toMatch(/_APPROVAL$/);
        expect(money.confirmedPaidAmount).toBe(original);
        const oldProof = order.paymentProofImageId;
        const stale = await openReview(pages[reviewer], reviewer, stage);
        await stale.getByRole("checkbox").check();
        const first = await openReview(pages[returner], returner, stage);
        await first.getByLabel("Причина возврата").fill(reason);
        await first.getByRole("button", { name: "Вернуть на повторную оплату" }).click();
        await expect(first.getByText("Решение подтверждено историей заказа.")).toBeVisible();
        expect(money.confirmedPaidAmount).toBe(original);
        await submitProof(buyer, stage, reason);
        await expect.poll(() => order.paymentProofImageId).not.toBe(oldProof);
        const count = reviewRequests.length;
        await pages[reviewer].bringToFront();
        const confirm = stale.getByRole("button", { name: "Подтвердить оплату" });
        if (await confirm.isEnabled()) await confirm.click();
        await expect(stale.getByAltText("Текущий чек №" + order.paymentProofImageId)).toBeVisible();
        expect(reviewRequests).toHaveLength(count);
        await stale.getByRole("button", { name: "Проверить новые условия" }).click();
        await expect(stale.getByLabel("Причина возврата")).toHaveValue("");
        await expect(stale.getByRole("checkbox")).not.toBeChecked();
        await stale.getByRole("checkbox").check();
        await confirm.click();
        await expect(stale.getByText("Решение подтверждено историей заказа.")).toBeVisible();
      }
      if (preorder) await payment("prepayment", flow === "seller-first" ? "seller" : "admin");
      expect(money.confirmedPaidAmount).toBe(preorder ? "1000.00" : paidAtStart);
      await setDelivery(seller);
      await expect.poll(() => money.remainingAmount).toBe(preorder ? "3500.00" : "4500.00");
      expect(money.confirmedPaidAmount).toBe(preorder ? "1000.00" : "0.00");
      await payment("full", flow === "seller-first" ? "admin" : "seller");
      expect(money.confirmedPaidAmount).toBe(money.totalAmount);
      expect(money.remainingAmount).toBe("0.00");
      expect(decisions).toHaveLength(preorder ? 4 : 2);
      expect(history).toHaveLength(preorder ? 9 : 5);
      await adminAction(admin, "Отправить");
      await expect.poll(() => order.actualStatus).toBe("ON_THE_WAY");
      await buyer.goto("/dashboard/purchase");
      await buyer.getByRole("button", { name: "Подтвердить получение", exact: true }).first().click();
      await buyer.getByRole("dialog").getByRole("button", { name: "Подтвердить получение" }).click();
      await expect(buyer.getByRole("button", { name: "Оставить отзыв", exact: true }).first()).toBeVisible();
    } finally {
      await Promise.all([seller.context().close(), admin.context().close()]);
    }
  });
}

for (const otherAction of ["approve", "return"] as const) {
  test("independent reviewers submit version one concurrently: " + otherAction, async ({ browser, page: buyer, baseURL }) => {
    test.setTimeout(90_000);
    const seller = await browser.newPage({ baseURL });
    const admin = await browser.newPage({ baseURL });
    const arrivals: [Reviewer, number][] = [];
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    try {
      const { order, history, decisions, money } = await marketplace(buyer, seller, admin, baseURL!, true, async (role, version) => {
        arrivals.push([role, version]);
        await gate;
      });
      await book(buyer);
      await adminAction(admin, "Подтвердить заказ");
      await submitProof(buyer, "prepayment");
      await expect.poll(() => order.actualStatus).toBe("AWAITING_PREPAYMENT_APPROVAL");
      const [a, b] = await Promise.all([openReview(seller, "seller", "prepayment"), openReview(admin, "admin", "prepayment")]);
      await a.getByRole("checkbox").check();
      if (otherAction === "approve") await b.getByRole("checkbox").check();
      else await b.getByLabel("Причина возврата").fill("Проверьте чек");
      await Promise.all([a.getByRole("button", { name: "Подтвердить оплату" }).click(),
        b.getByRole("button", { name: otherAction === "approve" ? "Подтвердить оплату" : "Вернуть на повторную оплату" }).click()]);
      await expect.poll(() => arrivals.slice().sort()).toEqual([["admin", 1], ["seller", 1]]);
      release();
      await expect.poll(() => decisions.length).toBe(1);
      const winner = decisions[0].startsWith("admin") ? b : a;
      const loser = winner === a ? b : a;
      await expect(winner.getByText("Решение подтверждено историей заказа.")).toBeVisible();
      await expect(loser.getByText("Версия изменилась")).toBeVisible();
      expect(history).toHaveLength(2);
      expect(order.termsVersion).toBe(2);
      expect(money.confirmedPaidAmount).toBe(decisions[0].endsWith("approve") ? "1000.00" : "0.00");
      expect(arrivals).toHaveLength(2);
    } finally {
      release();
      await Promise.all([seller.context().close(), admin.context().close()]);
    }
  });
}

test("a resolved queue entry without an observed OPEN id does not release an admin reservation", async ({ page, baseURL }) => {
  const { state, dialog, check, reason, sendBack, posts } = await adminReviewFixture(page, baseURL);
  const resolved = adminCaseFixture();
  resolved.orderCase!.state = "RESOLVED";
  state.cases = [resolved];
  state.actionStatus = 409;
  state.reviewResponse = { code: "ORDER_CASE_ALREADY_OPEN", message: "Обращение было открыто" };
  await reason.fill("Чек");
  await sendBack.click();
  await expect(check).toBeVisible();
  await check.click();
  await expect(dialog.getByText(/Номер обращения неизвестен/)).toBeVisible();
  await expect(check).toBeVisible();
  await expect(sendBack).toBeDisabled();
  expect(state.reads.some(path => path.includes("order-cases?state=OPEN"))).toBe(true);
  expect(posts).toHaveLength(1);
  await page.reload();
  await page.getByRole("button", { name: "Открыть заказ #201" }).click();
  await page.getByRole("button", { name: "Проверить оплату" }).click();
  await dialog.getByLabel("Причина возврата").fill("Новое ручное решение");
  await expect(sendBack).toBeEnabled();
  expect(posts).toHaveLength(1);
});

test("a delivery change in another session conflicts with an in-flight proof submission", async ({ browser, page: buyer, baseURL }) => {
  test.setTimeout(60_000);
  const seller = await browser.newPage({ baseURL });
  const admin = await browser.newPage({ baseURL });
  let submissions = 0, release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  try {
    const { order, money, history } = await marketplace(buyer, seller, admin, baseURL!, true, undefined, async () => {
      submissions++;
      await gate;
    });
    await book(buyer);
    await adminAction(admin, "Подтвердить заказ");
    await submitProof(buyer, "prepayment");
    await expect.poll(() => submissions).toBe(1);
    await setDelivery(seller);
    await expect.poll(() => order.termsVersion).toBe(1);
    const rejected = buyer.waitForResponse(response => response.url().endsWith("/payments/prepayment") && response.status() === 409);
    release();
    await rejected;
    await buyer.bringToFront();
    await buyer.evaluate(() => window.dispatchEvent(new Event("online")));
    expect(history.map(event => event.kind)).toEqual(["DELIVERY_CHANGED"]);
    expect(money.confirmedPaidAmount).toBe("0.00");
    expect(order.actualStatus).toBe("AWAITING_PREPAYMENT");
    expect(submissions).toBe(1);
  } finally {
    release();
    await Promise.all([seller.context().close(), admin.context().close()]);
  }
});

test("an unresolved POST is not replayed when another tab opens or the page reloads", async ({ page, baseURL, context }) => {
  const { state, order, posts, reason, sendBack, check } = await adminReviewFixture(page, baseURL);
  state.actionAbort = true;
  await reason.fill("Проверить");
  await sendBack.click();
  await expect(check).toBeVisible();
  const other = await context.newPage();
  try {
    const second = await setupAdmin(other, baseURL);
    second.orders = [order];
    second.reviewHistory = state.reviewHistory;
    await other.goto("/admin/orders?status=all");
    await other.getByRole("button", { name: "Открыть заказ #201" }).click();
    await other.getByRole("button", { name: "Проверить оплату" }).click();
    await other.getByLabel("Причина возврата").fill("Ручное решение");
    await expect(other.getByRole("button", { name: "Вернуть на повторную оплату" })).toBeEnabled();
    expect(second.writes).toEqual([]);
    await page.bringToFront();
    await expect(check).toBeVisible();
    await page.reload();
    await page.getByRole("button", { name: "Открыть заказ #201" }).click();
    await page.getByRole("button", { name: "Проверить оплату" }).click();
    await reason.fill("Ручное решение");
    await expect(sendBack).toBeEnabled();
    expect(posts).toHaveLength(1);
  } finally {
    await other.close();
  }
});
