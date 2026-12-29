import { expect, test } from "@playwright/test";
import { buyerOrderFixture, expectNoOverflow, fulfillJson, orderFixture, setupMobileAccount } from "./helpers/mobileAccount";

const fill = (count: number) => Array.from({ length: count }, (_, index) => Object.assign(
  orderFixture(index + 1, index % 4 === 0 ? "COMPLETED" : "BOOKED", 1), {
    createdAt: new Date(Date.UTC(2026, 6, 1 + index)).toISOString(), reviewId: 1,
  }));

for (const role of ["purchase", "sales"] as const) test(`${role}: CR-03 compact desktop composition and unchanged mobile controls`, async ({ page, baseURL }) => {
  const state = await setupMobileAccount(page, baseURL);
  const customer = role === "purchase";
  const active = orderFixture(41, customer ? "ON_THE_WAY" : "ASSEMBLING", 1);
  Object.assign(active, { canCancel: false, hasConfirmedPayment: true });
  active.product.name = "Коллекционная фигурка дракона";
  const completed = Object.assign(orderFixture(42, "COMPLETED", 2), { reviewId: null, canLeaveReview: true });
  completed.product.name = "Миниатюра рыцаря";
  const warning = orderFixture(43, customer ? "ON_THE_WAY" : "BOOKED", 3);
  warning.product.name = "Заказ со сверкой данных";
  state[customer ? "customerOrders" : "sellerOrders"] = [active, completed, warning];
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/dashboard/${role}`);
  const card = page.getByRole("article", { name: "Заказ №41", exact: true });
  const other = page.getByRole("article", { name: "Заказ №42", exact: true });
  const primary = card.getByRole("button", { name: customer ? "Подтвердить получение" : "Отправить товар", exact: true });
  const details = card.getByRole("button", { name: "Подробнее о заказе №41", exact: true });
  await expect(primary).toBeVisible();
  await expect(details.locator("svg")).toBeVisible();
  const cardBox = (await card.boundingBox())!;
  const statusBox = (await card.getByText(customer ? "В пути" : "Собирается", { exact: true }).boundingBox())!;
  const dateBox = (await card.getByText(/№41 ·/).boundingBox())!;
  const nameBox = (await card.getByText(active.product.name, { exact: true }).boundingBox())!;
  const totalBox = (await card.getByText("4 500,00 ₽", { exact: true }).boundingBox())!;
  const primaryBox = (await primary.boundingBox())!;
  const detailsBox = (await details.boundingBox())!;
  expect(cardBox.height).toBeGreaterThanOrEqual(120);
  expect(cardBox.height).toBeLessThanOrEqual(150);
  expect(Math.abs(statusBox.y + statusBox.height / 2 - dateBox.y - dateBox.height / 2)).toBeLessThan(12);
  expect(dateBox.x + dateBox.width).toBeGreaterThan(cardBox.x + cardBox.width - 24);
  expect(nameBox.y).toBeGreaterThan(statusBox.y + statusBox.height);
  expect(totalBox.x).toBeGreaterThanOrEqual(nameBox.x);
  expect(totalBox.x + totalBox.width).toBeLessThan(primaryBox.x);
  expect(primaryBox.width).toBeLessThan(230);
  expect(primaryBox.height).toBeGreaterThanOrEqual(44);
  expect(Math.abs(primaryBox.x + primaryBox.width - detailsBox.x - detailsBox.width)).toBeLessThan(3);
  expect(detailsBox.height).toBeGreaterThanOrEqual(44);
  expect(await details.evaluate(element => getComputedStyle(element).borderTopColor)).toBe("rgba(0, 0, 0, 0)");
  expect(await card.evaluate(element => getComputedStyle(element).borderColor)).toBe(await other.evaluate(element => getComputedStyle(element).borderColor));
  const review = other.getByRole("button", { name: "Оставить отзыв", exact: true });
  if (customer) {
    await expect(review).toBeVisible();
    expect(await review.evaluate(element => getComputedStyle(element).backgroundColor)).toBe("rgba(0, 0, 0, 0)");
    await expect(page.getByRole("article", { name: "Заказ №43", exact: true }).getByText("Для отмены требуется сверка данных заказа.", { exact: true })).toBeVisible();
  }
  await details.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Детали заказа №41" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Закрыть детали заказа" }).click();
  await expect(details).toBeFocused();
  await page.setViewportSize({ width: 393, height: 727 });
  await expectNoOverflow(page);
  await expect(details.locator("svg")).toBeHidden();
  if (customer) expect(await review.evaluate(element => getComputedStyle(element).backgroundColor)).not.toBe("rgba(0, 0, 0, 0)");
});

for (const role of ["purchase", "sales"] as const) {
  test(`${role}: one responsive page, full counters, reset and clamp after update`, async ({ page, baseURL }) => {
    const state = await setupMobileAccount(page, baseURL);
    const key = role === "purchase" ? "customerOrders" : "sellerOrders";
    state[key] = fill(237);
    const historyReads: string[] = [];
    page.on("request", request => { if (request.method() === "GET" && /\/order\/\d+\/(cases|terms-history)$/.test(new URL(request.url()).pathname)) historyReads.push(request.url()); });
    await page.goto(`/dashboard/${role}`);
    const list = page.getByTestId("orders-list");
    const cards = list.getByTestId("order-card");
    const pagination = list.getByRole("navigation", { name: "Страницы заказов" });
    await expect(cards).toHaveCount(20);
    await expect(list.getByRole("button", { name: /Все 237/ })).toBeVisible();
    await expect(list.getByRole("button", { name: /Завершённые 60/ })).toBeVisible();
    await list.getByRole("combobox", { name: "Сортировка заказов" }).click();
    await page.getByRole("option", { name: "Сначала старые" }).click();
    await expect(cards.first()).toHaveAttribute("aria-label", "Заказ №1");
    await pagination.getByRole("button", { name: "Страница 2", exact: true }).click();
    await expect(cards.first()).toHaveAttribute("aria-label", "Заказ №21");
    await expect(cards.last()).toHaveAttribute("aria-label", "Заказ №40");
    await page.setViewportSize({ width: 393, height: 727 });
    await expect(list).toHaveCount(1);
    await expect(cards.first()).toHaveAttribute("aria-label", "Заказ №21");
    await expectNoOverflow(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await list.getByRole("button", { name: /Завершённые 60/ }).click();
    await expect(cards.first()).toHaveAttribute("aria-label", "Заказ №1");
    await expect(pagination.getByRole("button", { name: "Текущая страница 1" })).toBeVisible();
    await list.getByRole("button", { name: /Все 237/ }).click();
    await pagination.getByRole("button", { name: "Страница 12", exact: true }).click();
    await expect(cards).toHaveCount(17);
    expect(historyReads).toEqual([]);
    const button = cards.first().getByRole("button", { name: "Подробнее о заказе №221" });
    await button.focus(); await page.keyboard.press("Enter");
    const details = page.getByRole("dialog", { name: "Детали заказа №221" });
    await expect(details).toBeVisible();
    await details.getByRole("button", { name: "Закрыть детали заказа" }).click();
    await expect(button).toBeFocused();

    const update = async (count: number) => {
      state[key] = fill(count);
      await page.evaluate(async role => {
        type Fiber = { return?: Fiber; child?: Fiber; sibling?: Fiber; memoizedProps?: { client?: import("@tanstack/react-query").QueryClient } };
        const node = document.querySelector('[data-testid="orders-list"]')!;
        const key = Object.keys(node).find(property => property.startsWith("__reactFiber"))!;
        let root = (node as unknown as Record<string, Fiber>)[key];
        while (root.return) root = root.return;
        const stack = [root];
        while (stack.length) {
          const fiber = stack.pop()!;
          if (fiber.child) stack.push(fiber.child);
          if (fiber.sibling) stack.push(fiber.sibling);
          const client = fiber.memoizedProps?.client;
          if (!client?.getQueryCache) continue;
          const query = client.getQueryCache().getAll().find(entry => entry.queryKey[0] === "private" && entry.queryKey[2] === "orders" && entry.queryKey[3] === (role === "sales" ? "seller" : "customer"));
          if (!query) throw new Error("Scoped orders query not found");
          await client.refetchQueries({ queryKey: query.queryKey, exact: true });
          return;
        }
        throw new Error("QueryClient not found");
      }, role);
      await expect(list.locator(`[aria-label="Все ${count}"]`)).toBeVisible();
    };
    await update(237);
    await expect(pagination.getByRole("button", { name: "Текущая страница 12" })).toBeVisible();
    await button.click();
    await update(21);
    await expect(details).toBeVisible();
    await details.getByRole("button", { name: "Закрыть детали заказа" }).click();
    await expect(list).toBeFocused();
    await expect(cards).toHaveCount(1);
    await expect(pagination.getByRole("button", { name: "Текущая страница 2" })).toBeVisible();
    await update(20);
    await expect(cards).toHaveCount(20);
    await expect(pagination).toHaveCount(0);
    await update(1);
    await expect(cards).toHaveCount(1);
    state[key] = [];
    await page.reload();
    await expect(list.getByRole("heading", { name: role === "sales" ? "Продаж пока нет" : "У вас пока нет покупок" })).toBeVisible();
    await expect(cards).toHaveCount(0);
  });
}

test("known passive OPEN moves a status-action order to disputes without list history requests", async ({ page, baseURL }) => {
  const state = await setupMobileAccount(page, baseURL);
  state.customerOrders = [orderFixture(1, "AWAITING_PAYMENT", 1), orderFixture(2, "ON_THE_WAY", 2)];
  let caseReads = 0;
  await page.route("**/order/1/cases", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    caseReads++;
    return fulfillJson(route, [{ orderStatus: "AWAITING_PAYMENT", buyerId: 1, sellerId: 10,
      orderCase: { id: 901, orderId: 1, state: "OPEN", kind: "CANCELLATION_REQUEST", version: 0,
        openedBy: 1, createdAt: "2026-07-01T10:00:00Z", openingComment: "Ожидает решения администратора" } }]);
  });
  await page.goto("/dashboard/purchase");
  const list = page.getByTestId("orders-list");
  await expect(list.getByRole("button", { name: "Требуют действия 2" })).toBeVisible();
  expect(caseReads).toBe(0);
  await list.getByRole("button", { name: "Подробнее о заказе №1" }).click();
  const dialog = page.getByRole("dialog", { name: "Детали заказа №1" });
  await expect(dialog.getByText("Причина: Ожидает решения администратора", { exact: true }).first()).toBeVisible();
  await dialog.getByRole("button", { name: "Закрыть детали заказа" }).click();
  await expect(list.getByRole("button", { name: "Требуют действия 1" })).toBeVisible();
  await list.getByRole("button", { name: "Спорные 1" }).click();
  const card = list.getByRole("article", { name: "Заказ №1", exact: true });
  await expect(card).toBeVisible();
  await expect(card.getByRole("button", { name: "Запрос отмены открыт" })).toBeVisible();
  await expect(card.getByRole("button", { name: "Подтвердить оплату" })).toHaveCount(0);
  await expect(list.getByTestId("order-card")).toHaveCount(1);
  expect(caseReads).toBe(1);
});

test("page change while cancellation is pending retains one dialog, draft and recovery", async ({ page, baseURL }) => {
  const state = await setupMobileAccount(page, baseURL);
  state.customerOrders = Array.from({ length: 21 }, (_, index) => buyerOrderFixture(index + 1, "BOOKED", index + 1));
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const writes: unknown[] = [];
  await page.route("**/order/21/CANCELLED", async route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    writes.push(route.request().postDataJSON()); await gate; return route.abort("connectionfailed");
  });
  await page.goto("/dashboard/purchase");
  const list = page.getByTestId("orders-list");
  await list.getByRole("article", { name: "Заказ №21", exact: true }).getByRole("button", { name: "Отменить", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Причина отмены").fill("Причина для проверки");
  await dialog.getByRole("button", { name: "Отменить заказ", exact: true }).click();
  try {
    await expect.poll(() => writes.length).toBe(1);
    await list.getByRole("button", { name: "Страница 2", exact: true, includeHidden: true }).evaluate(button => (button as HTMLButtonElement).click());
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel("Причина отмены")).toHaveValue("Причина для проверки");
    await expect(list.getByTestId("order-card")).toHaveCount(1);
    await expect(dialog.getByRole("button", { name: "Отмена...", exact: true })).toBeDisabled();
  } finally { release(); }
  await expect(dialog.getByRole("button", { name: "Проверить результат", exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Закрыть окно отмены заказа" }).click();
  await expect(list.getByTestId("order-operation").getByRole("button", { name: "Проверить результат отмены" })).toBeVisible();
  expect(writes).toHaveLength(1);
  expect(writes).toEqual([{ comment: "Причина для проверки" }]);
});
