import { expect, test, type Page } from "@playwright/test";
import { buyerOrderFixture, expectNoOverflow, fulfillJson, openPurchasesAfterLogin, orderFixture, recordCancellation, setupMobileAccount } from "./helpers/mobileAccount";
import { orderCalculation } from "./helpers/orderCalculation";

const fill = (count: number) => Array.from({ length: count }, (_, index) => Object.assign(
  orderFixture(index + 1, index % 4 === 0 ? "COMPLETED" : "BOOKED", 1), {
    createdAt: new Date(Date.UTC(2026, 6, 1 + index)).toISOString(), reviewId: 1,
  }));

async function refetchScopedOrders(page: Page, role: "purchase" | "sales") {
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
}

for (const role of ["purchase", "sales"] as const) test(`${role}: CR-01 latest details snapshot survives a missing order and recovers`, async ({ page, baseURL }) => {
  const state = await setupMobileAccount(page, baseURL);
  const key = role === "purchase" ? "customerOrders" : "sellerOrders";
  const order = Object.assign(orderFixture(43, "BOOKED", 1), { deliveryCarrier: "YANDEX", deliveryAddress: "Первый адрес" });
  state[key] = [order];
  const writes: string[] = [];
  page.on("request", request => { if (["PUT", "POST", "DELETE"].includes(request.method()) && new URL(request.url()).pathname.includes("/order/43/")) writes.push(request.url()); });
  await page.goto(`/dashboard/${role}`);
  await page.getByRole("button", { name: "Подробнее о заказе №43" }).click();
  const dialog = page.getByRole("dialog", { name: "Детали заказа №43" });
  const breakdown = dialog.getByTestId("order-payment-breakdown");
  await expect(dialog.getByText("Версия условий: 0", { exact: true })).toBeVisible();
  await expect(breakdown).toContainText("4 500,00 ₽");
  if (role === "sales") {
    await dialog.getByRole("button", { name: "Изменить условия доставки" }).click();
    await dialog.getByLabel("Причина изменения").fill("Сохранить черновик");
  }
  const updated = { ...order, actualStatus: "AWAITING_PAYMENT", termsVersion: 1,
    calculation: orderCalculation({ deliveryAmount: "800.00", totalAmount: "4800.00", remainingAmount: "3800.00" }) };
  state[key] = [updated];
  await refetchScopedOrders(page, role);
  await expect(dialog.getByText("Версия условий: 1", { exact: true })).toBeVisible();
  await expect(dialog.getByText("Ожидает оплату", { exact: true }).first()).toBeVisible();
  await expect(breakdown).toContainText("4 800,00 ₽");
  await expect(breakdown).toContainText("3 800,00 ₽");
  state[key] = [];
  await refetchScopedOrders(page, role);
  const warning = dialog.getByRole("alert").filter({ hasText: "Заказ отсутствует в актуальном списке" });
  await expect(warning).toBeVisible();
  await expect(dialog.getByText("Версия условий: 1", { exact: true })).toBeVisible();
  await expect(dialog.getByText("Ожидает оплату", { exact: true }).first()).toBeVisible();
  await expect(breakdown).toContainText("4 800,00 ₽");
  await expect(breakdown).toContainText("3 800,00 ₽");
  await expect(breakdown).not.toContainText("4 500,00 ₽");
  if (role === "sales") {
    await expect(dialog.getByLabel("Причина изменения")).toHaveValue("Сохранить черновик");
    await expect(dialog.getByRole("button", { name: "Сохранить условия" })).toBeDisabled();
    await expect(dialog.getByRole("button", { name: "Начать с актуальных условий" })).toBeDisabled();
  }
  const reads = state.ordersReads;
  await warning.getByRole("button", { name: "Повторить загрузку" }).click();
  await expect.poll(() => state.ordersReads).toBeGreaterThan(reads);
  await expect(warning).toBeVisible();
  state[key] = [{ ...updated, termsVersion: 2 }];
  await warning.getByRole("button", { name: "Повторить загрузку" }).click();
  await expect(warning).toHaveCount(0);
  await expect(dialog.getByText("Версия условий: 2", { exact: true })).toBeVisible();
  if (role === "sales") {
    await expect(dialog.getByLabel("Причина изменения")).toHaveValue("Сохранить черновик");
    await expect(dialog.getByRole("button", { name: "Начать с актуальных условий" })).toBeEnabled();
  }
  expect(writes).toEqual([]);
});

test("CR-02 eligible reviews stay behind status actions and review recovery gains priority", async ({ page, baseURL }) => {
  const state = await setupMobileAccount(page, baseURL);
  state.customerOrders = [orderFixture(1, "ON_THE_WAY", 1), orderFixture(2, "AWAITING_PAYMENT", 2),
    Object.assign(orderFixture(3, "COMPLETED", 3), { reviewId: null, canLeaveReview: true })];
  let writes = 0;
  await page.route("**/reviews", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    writes++;
    return fulfillJson(route, { code: "REVIEW_ALREADY_EXIST", message: "Отзыв отклонён", status: 400 }, 400);
  });
  await page.goto("/dashboard/purchase");
  const list = page.getByTestId("orders-list");
  const cards = list.getByTestId("order-card");
  const review = list.getByRole("button", { name: "Оставить отзыв", exact: true });
  await expect(cards.first()).toHaveAttribute("aria-label", "Заказ №2");
  await expect(cards.last()).toHaveAttribute("aria-label", "Заказ №3");
  await expect(review).toBeVisible();
  await list.getByRole("button", { name: "Требуют действия 2" }).click();
  await expect(cards).toHaveCount(2);
  await expect(review).toHaveCount(0);
  await list.getByRole("button", { name: "Все 3" }).click();
  await review.click();
  const dialog = page.getByRole("dialog");
  await dialog.locator('input[value="5"]').focus();
  await dialog.locator('input[value="5"]').press("Space");
  await dialog.getByRole("button", { name: "Отправить отзыв", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(list.getByRole("button", { name: "Требуют действия 3" })).toBeVisible();
  await expect(cards.first()).toHaveAttribute("aria-label", "Заказ №3");
  await list.getByRole("button", { name: "Требуют действия 3" }).click();
  await expect(cards).toHaveCount(3);
  await expect(list.getByRole("button", { name: "Проверить состояние отзыва", exact: true })).toBeVisible();
  expect(writes).toBe(1);
});

test("CR-01 missing details snapshot and control reads stay in the current private scope", async ({ page, baseURL }) => {
  const state = await setupMobileAccount(page, baseURL);
  const prior = orderFixture(43, "AWAITING_PAYMENT", 1);
  prior.product.name = "Снимок заказа аккаунта A";
  state.customerOrders = [prior];
  await page.route("**/auth/profile", route => {
    const isB = route.request().headers().authorization === "Bearer snapshot-account-b";
    return fulfillJson(route, { id: isB ? 2 : 1, login: isB ? "snapshot-b" : "snapshot-a", role: "USER", imageId: null });
  });
  await page.route("**/auth/login", route => fulfillJson(route, { access_token: "snapshot-account-b", refresh_token: "snapshot-refresh-b" }));
  await page.goto("/dashboard/purchase");
  await page.getByRole("button", { name: "Подробнее о заказе №43" }).click();
  const dialog = page.getByRole("dialog", { name: "Детали заказа №43" });
  await expect(dialog.getByText(prior.product.name, { exact: true })).toBeVisible();
  state.customerOrders = [];
  await refetchScopedOrders(page, "purchase");
  await expect(dialog.getByRole("alert").filter({ hasText: "Заказ отсутствует в актуальном списке" })).toBeVisible();
  await page.getByRole("button", { name: "Выход", exact: true, includeHidden: true }).evaluate(button => (button as HTMLButtonElement).click());
  await expect(page).toHaveURL(/\/auth\/login/);
  const next = orderFixture(43, "BOOKED", 2);
  next.product.name = "Заказ аккаунта B";
  state.customerOrders = [next];
  await page.getByLabel(/^Email/).fill("snapshot-b@example.test");
  await page.getByLabel(/^Пароль/).fill("password");
  await page.getByRole("button", { name: "Войти", exact: true }).click();
  await openPurchasesAfterLogin(page);
  await expect(dialog).toHaveCount(0);
  await page.getByRole("button", { name: "Подробнее о заказе №43" }).click();
  await expect(dialog.getByText(next.product.name, { exact: true })).toBeVisible();
  await expect(page.getByText(prior.product.name, { exact: true })).toHaveCount(0);
  await expect(dialog.getByRole("alert").filter({ hasText: "Заказ отсутствует в актуальном списке" })).toHaveCount(0);
});

for (const role of ["purchase", "sales"] as const) test(`${role}: CR-03 compact desktop composition and responsive controls`, async ({ page, baseURL }, testInfo) => {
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
  await page.screenshot({ path: testInfo.outputPath(`${role}-desktop.png`) });
  await details.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Детали заказа №41" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Закрыть детали заказа" }).click();
  await expect(details).toBeFocused();
  await page.setViewportSize({ width: 393, height: 727 });
  await expectNoOverflow(page);
  await expect(details.locator("svg")).toBeHidden();
  if (customer) await expect.poll(() => review.evaluate(element => getComputedStyle(element).backgroundColor)).not.toBe("rgba(0, 0, 0, 0)");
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
    await expect.poll(async () => (await cards.first().boundingBox())!.y).toBeLessThan(400);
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
      await refetchScopedOrders(page, role);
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

test("page change and missing order while cancellation is pending retain one dialog, draft and recovery", async ({ page, baseURL }) => {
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
    state.customerOrders = state.customerOrders.filter(row => row.orderId !== 21);
    await refetchScopedOrders(page, "purchase");
    await expect(dialog.getByRole("alert").filter({ hasText: "Заказ отсутствует в актуальном списке" })).toBeVisible();
    await expect(dialog.getByLabel("Причина отмены")).toHaveValue("Причина для проверки");
    await expect(dialog.getByRole("button", { name: "Отмена...", exact: true })).toBeDisabled();
  } finally { release(); }
  const check = dialog.getByRole("button", { name: "Проверить результат", exact: true });
  await expect(check).toBeVisible();
  const reads = state.ordersReads;
  await check.click();
  await expect.poll(() => state.ordersReads).toBeGreaterThan(reads);
  await expect(check).toBeEnabled();
  await expect(dialog.getByText("Не удалось проверить результат отмены. Проверьте результат позже.", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Отменить заказ", exact: true })).toBeDisabled();
  await expect(dialog.getByLabel("Причина отмены")).toHaveValue("Причина для проверки");
  await dialog.getByRole("button", { name: "Закрыть окно отмены заказа" }).click();
  const recovery = list.getByTestId("order-operation").getByRole("button", { name: "Проверить результат отмены" });
  await expect(recovery).toBeVisible();
  const restored = buyerOrderFixture(21, "BOOKED", 21);
  recordCancellation(restored);
  state.customerOrders.push(restored);
  await recovery.click();
  await expect(recovery).toHaveCount(0);
  expect(writes).toHaveLength(1);
  expect(writes).toEqual([{ comment: "Причина для проверки" }]);
});
