import { expect, test } from "@playwright/test";
import { expectNoOverflow, fulfillJson, png, longProductName, orderFixture, setupMobileAccount } from "./helpers/mobileAccount";

test.setTimeout(90_000);
const widths = [320, 393, 599, 600, 768, 899, 900];

for (const role of ["purchase", "sales"] as const) {
  test(`${role}: full payment review stays visible and requires an eligible seller`, async ({ page, baseURL }) => {
    const state = await setupMobileAccount(page, baseURL);
    const order = orderFixture(4, "AWAITING_PAYMENT_APPROVAL", 4);
    order.histories.push({ status: order.actualStatus, comment: null, changedAt: order.createdAt });
    state[role === "purchase" ? "customerOrders" : "sellerOrders"] = [
      order, orderFixture(5, "COMPLETED", 5, {}),
    ];
    await page.setViewportSize({ width: 320, height: 727 });
    await page.goto(`/dashboard/${role}`);

    const card = page.getByRole("article", { name: "Заказ №4", exact: true });
    const status = "Ожидает подтверждения полной оплаты";
    await expect(page.getByRole("article", { name: "Заказ №5", exact: true })).toContainText("Актуальный расчёт не получен");
    await expect(card).toContainText("4 500,00 ₽");
    await expect(card.getByText(status, { exact: true })).toBeVisible();
    await expect(card.getByRole("button")).toHaveCount(role === "sales" ? 2 : 1);
    if (role === "sales") await expect(card.getByRole("button", { name: "Проверить оплату" })).toBeDisabled();
    await expectNoOverflow(page);
    await page.getByRole("button", { name: "Фильтры и сортировка" }).click();
    await page.getByRole("radio", { name: role === "purchase" ? /Активные/ : /На проверке оплаты/ }).check();
    await page.getByRole("button", { name: "Применить", exact: true }).click();
    await expect(page.getByRole("article")).toHaveCount(1);
    await card.getByRole("button", { name: "Подробнее о заказе №4" }).click();
    const details = page.getByRole("dialog", { name: "Детали заказа №4" });
    await expect(details.getByText("Товары: 4 000,00 ₽")).toBeVisible();
    await expect(details.getByText("Осталось оплатить: 3 500,00 ₽")).toBeVisible();
    await expect(details.getByText(status, { exact: true })).toHaveCount(2);
    await expect(details.getByText("История заказа", { exact: true })).toBeVisible();
  });
}

for (const role of ["purchase", "sales"] as const) test(`${role}: cancelled filter and dispute outcomes stay distinct with no ordinary actions`, async ({ page, baseURL }) => {
  const state = await setupMobileAccount(page, baseURL);
  state[role === "purchase" ? "customerOrders" : "sellerOrders"] = [orderFixture(1, "CANCELLED", 1), orderFixture(2, "FAILED", 2), orderFixture(3, "DISPUTED", 3)];
  await page.goto(`/dashboard/${role}`);
  for (const [id, label] of [[1, "Отменён"], [2, "Спор решён в пользу покупателя"], [3, "На рассмотрении"]] as const) {
    const card = page.getByRole("article", { name: `Заказ №${id}`, exact: true });
    await expect(card.getByText(label, { exact: true }).first()).toBeVisible();
    await expect(card.getByRole("button")).toHaveCount(1);
  }
  await page.setViewportSize({ width: 320, height: 727 });
  await expectNoOverflow(page);
  await page.getByRole("button", { name: "Фильтры и сортировка" }).click();
  await page.getByRole("radio", { name: /Отменённые/ }).check();
  await page.getByRole("button", { name: "Применить", exact: true }).click();
  await expect(page.getByRole("article")).toHaveCount(1);
  await expect(page.getByRole("article", { name: "Заказ №1", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Фильтры и сортировка" }).click();
  await page.getByRole("radio", { name: /Спорные/ }).check();
  await page.getByRole("button", { name: "Применить", exact: true }).click();
  await expect(page.getByRole("article")).toHaveCount(2);
  await expectNoOverflow(page);
});

test("purchases keep one prioritised list, fit the first action and preserve details across breakpoints", async ({ page, baseURL }) => {
  const state = await setupMobileAccount(page, baseURL);
  state.customerOrders = [Object.assign(orderFixture(1, "COMPLETED", 25), { reviewId: 1 }), orderFixture(2, "BOOKED", 20), orderFixture(3, "ON_THE_WAY", 15)];
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewportSize({ width: 393, height: 727 });
  await page.goto("/dashboard/purchase");
  await expect(page.getByRole("article")).toHaveCount(3);
  expect(await page.getByRole("article").evaluateAll((elements) => elements.map((element) => element.getAttribute("aria-label")))).toEqual(["Заказ №3", "Заказ №2", "Заказ №1"]);
  await expect(page.getByRole("heading", { name: "Покупки", exact: true })).toHaveCount(1);
  await expect(page.getByTestId("orders-list")).toHaveCount(1);
  await expect(page.getByRole("navigation", { name: "Основная навигация" }).getByRole("link", { name: "Профиль" })).toHaveAttribute("aria-current", "page");
  const first = page.getByRole("article").first();
  const bottom = await page.getByRole("navigation", { name: "Основная навигация" }).boundingBox();
  const action = await first.getByRole("button", { name: "Подтвердить получение" }).boundingBox();
  expect(action!.y).toBeGreaterThan(0);
  expect(action!.y + action!.height).toBeLessThanOrEqual(bottom!.y);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  for (const button of await first.getByRole("button").all()) {
    const bounds = await button.boundingBox();
    expect(bounds!.width).toBeGreaterThanOrEqual(44);
    expect(bounds!.height).toBeGreaterThanOrEqual(44);
  }
  for (const width of widths) {
    await page.setViewportSize({ width, height: 727 });
    await expectNoOverflow(page);
    await expect(page.getByTestId("orders-list")).toBeVisible();
    await expect(page.getByTestId("orders-list")).toHaveCount(1);
  }
  await page.setViewportSize({ width: 393, height: 727 });
  const details = first.getByRole("button", { name: /Подробнее/ });
  await details.focus();
  await expect(details).toBeFocused();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText(longProductName, { exact: true })).toBeVisible();
  await expect(dialog.getByText("История заказа", { exact: true })).toBeVisible();
  for (const width of [599, 600, 899, 900, 320]) {
    await page.setViewportSize({ width, height: 727 });
    await expect(dialog).toBeVisible();
    const bounds = await dialog.boundingBox();
    if (width < 900) expect(bounds!.width).toBe(width);
    await expectNoOverflow(page);
  }
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  expect(errors).toEqual([]);
});

for (const role of ["purchase", "sales"] as const) test(`${role}: CR-03 compact filters and first action at 393×727`, async ({ page, baseURL }, testInfo) => {
  const state = await setupMobileAccount(page, baseURL);
  const customer = role === "purchase";
  const active = Object.assign(orderFixture(41, customer ? "ON_THE_WAY" : "ASSEMBLING", 1), { canCancel: false, hasConfirmedPayment: true });
  active.product.name = "Коллекционная фигурка дракона";
  const completed = Object.assign(orderFixture(42, "COMPLETED", 2), { reviewId: null, canLeaveReview: true });
  completed.product.name = "Миниатюра рыцаря";
  state[customer ? "customerOrders" : "sellerOrders"] = [active, completed];
  await page.setViewportSize({ width: 393, height: 727 });
  await page.goto(`/dashboard/${role}`);
  const card = page.getByRole("article", { name: "Заказ №41", exact: true });
  const primary = card.getByRole("button", { name: customer ? "Подтвердить получение" : "Отправить товар" });
  const filters = page.getByRole("button", { name: "Фильтры и сортировка" });
  const bottom = page.getByRole("navigation", { name: "Основная навигация" });
  await expect(primary).toBeVisible();
  await expect(filters).toBeInViewport({ ratio: 1 });
  await expectNoOverflow(page);
  const actionBounds = (await primary.boundingBox())!;
  expect(actionBounds.y + actionBounds.height).toBeLessThanOrEqual((await bottom.boundingBox())!.y);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await page.screenshot({ path: testInfo.outputPath(`${role}-mobile.png`) });
  const last = page.getByRole("button", { name: "Спорные 0" });
  await last.focus();
  await expect(last).toBeFocused();
  await expect(last).toBeInViewport({ ratio: 1 });
  for (const control of [last, filters, primary, page.getByRole("combobox", { name: "Сортировка заказов" })]) {
    const box = (await control.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height, await control.getAttribute("aria-label") ?? await control.textContent() ?? "control").toBeGreaterThanOrEqual(44);
  }
  await last.press("Enter");
  await expect(page.getByRole("heading", { name: "Заказы не найдены" })).toBeVisible();
  await filters.click();
  await expect(page.getByRole("radio", { name: /Все \(2\)/ })).toBeVisible();
  await page.getByRole("radio", { name: /Все \(2\)/ }).check();
  await page.getByRole("button", { name: "Применить" }).click();
  await expect(card).toBeVisible();
});

test("CR-03 manual page changes scroll to the list and details restore mobile scroll and focus", async ({ page, baseURL }) => {
  const state = await setupMobileAccount(page, baseURL);
  state.customerOrders = Array.from({ length: 21 }, (_, index) => Object.assign(orderFixture(index + 1, "COMPLETED", index + 1), { reviewId: 1 }));
  await page.setViewportSize({ width: 393, height: 727 });
  await page.goto("/dashboard/purchase");
  const list = page.getByTestId("orders-list");
  const cards = list.getByTestId("order-card");
  const pagination = list.getByRole("navigation", { name: "Страницы заказов" });
  const second = pagination.getByRole("button", { name: "Страница 2", exact: true });
  await second.scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(727);
  await second.tap();
  await expect(cards.first()).toHaveAttribute("aria-label", "Заказ №1");
  await expect(list).toBeFocused();
  await expect.poll(async () => (await cards.first().boundingBox())!.y).toBeLessThan(300);
  await pagination.getByRole("button", { name: "Страница 1", exact: true }).tap();
  await expect(cards).toHaveCount(20);
  const details = cards.nth(6).getByRole("button", { name: /Подробнее/ });
  await details.scrollIntoViewIfNeeded();
  const scroll = await page.evaluate(() => window.scrollY);
  expect(scroll).toBeGreaterThan(727);
  await details.tap();
  const dialog = page.getByRole("dialog", { name: /Детали заказа/ });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Закрыть детали заказа" }).tap();
  await expect(dialog).toBeHidden();
  await expect(details).toBeFocused();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(scroll);
});

test("filters apply explicitly, cancel drafts, reset and show empty results", async ({ page, baseURL }) => {
  const state = await setupMobileAccount(page, baseURL);
  state.customerOrders = [orderFixture(1, "COMPLETED", 25), orderFixture(2, "BOOKED", 20), orderFixture(3, "ON_THE_WAY", 15)];
  await page.goto("/dashboard/purchase");
  const trigger = page.getByRole("button", { name: "Фильтры и сортировка", exact: true });
  await page.getByRole("button", { name: /Активные 2/ }).click();
  await expect(page.getByRole("article")).toHaveCount(2);
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(page.getByTestId("orders-list")).toBeVisible();
  await page.setViewportSize({ width: 393, height: 873 });
  await expect(page.getByRole("article")).toHaveCount(2);
  await trigger.click();
  await page.getByRole("radio", { name: /Заверш/ }).check();
  await page.getByRole("button", { name: "Закрыть", exact: true }).click();
  await expect(page.getByRole("article")).toHaveCount(2);
  await trigger.click();
  await page.getByRole("radio", { name: /Заверш/ }).check();
  await page.getByRole("button", { name: "Применить" }).click();
  await expect(page.getByRole("article", { name: "Заказ №1", exact: true })).toBeVisible();
  await expect(page.getByRole("article")).toHaveCount(1);
  await trigger.click();
  await page.getByRole("radio", { name: /К оплате/ }).check();
  await page.getByRole("button", { name: "Применить" }).click();
  await expect(page.getByRole("heading", { name: "Заказы не найдены" })).toBeVisible();
  await trigger.click();
  await page.getByRole("button", { name: "Сбросить", exact: true }).click();
  await page.getByRole("button", { name: "Применить" }).click();
  await expect(page.getByRole("article")).toHaveCount(3);
});

test("sales quick filters select confirmations and shipments without duplicate cards", async ({ page, baseURL }) => {
  const state = await setupMobileAccount(page, baseURL);
  state.sellerOrders = [orderFixture(1, "BOOKED", 15), orderFixture(2, "AWAITING_PREPAYMENT_APPROVAL", 20), orderFixture(3, "ASSEMBLING", 25)];
  await page.goto("/dashboard/sales");
  await expect(page.getByRole("heading", { name: "Продажи", exact: true })).toBeVisible();
  await expect(page.getByRole("article")).toHaveCount(3);
  await page.getByRole("button", { name: "Фильтры и сортировка" }).click();
  await page.getByRole("radio", { name: /Нужно подтвердить \(2\)/ }).check();
  await page.getByRole("button", { name: "Применить" }).click();
  await expect(page.getByRole("article")).toHaveCount(2);
  await page.getByRole("button", { name: "Фильтры и сортировка" }).click();
  await page.getByRole("radio", { name: /Собрать \(1\)/ }).check();
  await page.getByRole("button", { name: "Применить" }).click();
  await expect(page.getByRole("article", { name: "Заказ №3", exact: true })).toBeVisible();
  await expect(page.getByRole("article")).toHaveCount(1);
  for (const width of widths) {
    await page.setViewportSize({ width, height: 727 });
    await expectNoOverflow(page);
  }
});

test("orders loading, retry and empty states keep mobile shell and useful links", async ({ page, baseURL }) => {
  const state = await setupMobileAccount(page, baseURL);
  let release!: () => void;
  state.ordersGate = new Promise<void>((resolve) => { release = resolve; });
  state.ordersStatus = 500;
  await page.goto("/dashboard/purchase");
  await expect(page.getByRole("status", { name: "Загрузка раздела «Покупки»" })).toBeVisible();
  release();
  await expect(page.getByRole("button", { name: "Повторить", exact: true })).toBeVisible({ timeout: 20_000 });
  state.ordersStatus = 200;
  await page.getByRole("button", { name: "Повторить", exact: true }).click();
  await expect(page.getByRole("link", { name: "Перейти в каталог", exact: true })).toHaveAttribute("href", "/catalog/search");
  await page.goto("/dashboard/sales");
  await expect(page.getByRole("heading", { name: "Продаж пока нет" })).toBeVisible();
  await expect(page.locator("main").getByRole("link", { name: "Мои товары", exact: true })).toHaveAttribute("href", "/dashboard/products");
  await expect(page.locator("main").getByRole("link", { name: "Создать товар", exact: true })).toHaveAttribute("href", "/dashboard/products/new");
});

test("mobile preserves the decimal part of a large JPY total", async ({ page, baseURL }) => {
  const state = await setupMobileAccount(page, baseURL);
  const order = orderFixture(17, "BOOKED", 1);
  Object.assign(order.calculation!, { currency: "JPY", goodsAmount: "9007199254740993.01",
    deliveryAmount: "0.00", totalAmount: "9007199254740993.01", confirmedPaidAmount: null, remainingAmount: null });
  state.customerOrders = [order];
  await page.goto("/dashboard/purchase");
  const card = page.getByRole("article", { name: "Заказ №17", exact: true });
  await expect(card.getByText("9 007 199 254 740 993,01 ¥", { exact: true })).toBeVisible();
  await card.getByRole("button", { name: "Подробнее о заказе №17" }).click();
  await expect(page.getByRole("dialog").getByText("Осталось оплатить: Остаток пока неизвестен")).toBeVisible();
});

for (const stage of ["prepayment", "full"] as const) test("мобильное предъявление чека: " + stage, async ({ page, baseURL }) => {
  const state = await setupMobileAccount(page, baseURL);
  const prepayment = stage === "prepayment";
  const order = orderFixture(76, prepayment ? "AWAITING_PREPAYMENT" : "AWAITING_PAYMENT", 1);
  state.customerOrders = [order];
  let accounts = 0;
  await page.route("**/accounts/participant/10", route => {
    if (route.request().method() === "GET") accounts++;
    return fulfillJson(route, [{ id: 1, participantId: 10, username: "Получатель", entityValue: "TEST", transferMoney: "BANK_CARD" }]);
  });
  const posts: string[] = [];
  page.on("request", request => {
    if (request.method() === "POST" && /\/(images|order)[?/]/.test(request.url())) posts.push(new URL(request.url()).pathname);
  });
  await page.route("**/order/76/payments/" + stage, route => {
    if (route.request().method() === "POST") {
      expect(route.request().postDataJSON()).toEqual({ imageId: 77, expectedVersion: 0 });
      Object.assign(order, { actualStatus: prepayment ? "AWAITING_PREPAYMENT_APPROVAL" : "AWAITING_PAYMENT_APPROVAL", termsVersion: 1 });
    }
    return fulfillJson(route, 76);
  });
  await page.goto("/dashboard/purchase");
  const name = prepayment ? "Подтвердить предоплату" : "Подтвердить оплату";
  await page.getByRole("button", { name, exact: true }).tap();
  const dialog = page.getByRole("dialog");
  await dialog.locator('input[type="file"]').setInputFiles({ name: "proof.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
  await expectNoOverflow(page);
  await dialog.getByRole("button", { name, exact: true }).tap();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);
  await expect(page.getByRole("alert").filter({ hasText: "Чек передан на проверку" }).first()).toBeVisible();
  expect(accounts).toBe(prepayment ? 0 : 1);
  expect(posts).toEqual(["/images", "/order/76/payments/" + stage]);
});
