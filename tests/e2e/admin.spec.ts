import { test, expect } from "@playwright/test";
import { adminOrderFixture, adminProductFixture, setupAdmin } from "./helpers/admin";
import { expectNoOverflow } from "./helpers/mobileAccount";
import { fillConversion, setupGiveawayConversion } from "./helpers/adminGiveawayConversion";

for (const width of [393, 1280]) {
  test(`admin sees saved delivery at ${width}px`, async ({ page, baseURL }) => {
    await page.setViewportSize({ width, height: 900 });
    const state = await setupAdmin(page, baseURL);
    const order = state.orders[0];
    Object.assign(order, {
      deliveryCarrier: "RUSSIAN_POST", deliveryAddress: "Индекс и адрес отделения",
      transfer: { ...order.transfer, imageId: null, address: "Старый адрес" },
      calculation: { ...order.calculation!, deliveryAmount: null, totalAmount: null, remainingAmount: null },
    });
    await page.goto("/admin/orders");
    await expect(page.getByText("Служба доставки: Почта России", { exact: true }).filter({ visible: true })).toBeVisible();
    await expect(page.getByText("Индекс и адрес отделения", { exact: true }).filter({ visible: true })).toBeVisible();
    await page.getByRole("button", { name: "Открыть заказ #201" }).click();
    const details = page.getByRole("dialog");
    await expect(details.getByText("Служба доставки: Почта России", { exact: true })).toBeVisible();
    await expect(details.getByText("Индекс и адрес отделения", { exact: true })).toBeVisible();
    await expect(details).toContainText("Стоимость доставки уточнит продавец");
    await expect(details).not.toContainText("Старый адрес");
  });
}

test("bot conversion uses exact existing PUT, preserves source fields and relations, reopens without public product GET", async ({ page, baseURL }) => {
  const state = await setupGiveawayConversion(page, baseURL);
  const source = structuredClone(state.product);
  const returnTo = "/admin/products?agent=2&status=&q=101&page=0";
  await page.goto(`/admin/products/101?returnTo=${encodeURIComponent(returnTo)}`);
  await expect(page.getByRole("button", { name: "Сохранить изменения", exact: true })).toBeEnabled(); await fillConversion(page);
  await page.getByRole("button", { name: "Сохранить изменения", exact: true }).click();
  await expect(page.getByText("Изменения сохранены", { exact: true })).toBeVisible();
  expect(state.writes).toEqual([{ path: "/admin/actions/agents/2/products/101", body: {
    name: source.name, description: source.description, price: source.price,
    currency: source.currency, originality: source.originality, externalUrl: source.externalUrl, used: true,
    availability: "GIVEAWAY", categoryIds: [1, 2], imageIds: [77, 78], giveaway: {
      enabled: true, telegramUrl: "https://t.me/bot_prize", startAt: "2027-06-02T12:00:00.000Z", endAt: "2027-06-03T12:00:00.000Z", winnersCount: 2, rules: "Правила бота", homeText: "Новый приз бота",
    },
  } }]);
  expect(state.writes[0].body).not.toHaveProperty("prepaymentAmount"); expect(state.writes[0].body).not.toHaveProperty("count");
  await expect(page.getByRole("button", { name: "Восстановить", exact: true })).toHaveCount(0);
  const count = state.reads.filter(path => path === "/product/101").length;
  await page.reload(); await expect(page.getByRole("textbox", { name: "Правила участия", exact: true })).toHaveValue("Правила бота");
  await expect(page.getByRole("link", { name: "К списку товаров", exact: true })).toHaveAttribute("href", returnTo);
  expect(state.reads.filter(path => path === "/product/101")).toHaveLength(count);
  await page.getByRole("link", { name: "Настройки розыгрыша", exact: true }).click();
  await expect(page.getByRole("link", { name: "← К списку товаров", exact: true })).toHaveAttribute("href", returnTo);
  await page.goto("/giveaways/101"); await expect(page.getByRole("heading", { name: source.name, exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Розыгрыш в Telegram", exact: true })).toHaveAttribute("href", "https://t.me/bot_prize");
  expect(state.writes).toHaveLength(1);
});

test("bot list shows scheduled giveaway preview and settings with safe returnTo, without regular status actions", async ({ page, baseURL }) => {
  const state = await setupGiveawayConversion(page, baseURL);
  Object.assign(state.product, { availability: "GIVEAWAY", status: "AWAITING_GIVEAWAY", count: null, giveawayEnabled: true });
  await page.goto("/admin/products?agent=2&status=AWAITING_GIVEAWAY&q=101&page=0");
  await expect(page.getByText("Запланирован розыгрыш", { exact: true })).toBeVisible();
  const link = page.getByRole("link", { name: "Настройки розыгрыша", exact: true }); await expect(link).toBeVisible();
  await expect(link).toHaveAttribute("href", /\/admin\/giveaways\/101\?returnTo=/);
  await expect(page.getByRole("button", { name: /Продлить|Восстановить|Заблокировать/ })).toHaveCount(0);
  expect(state.reads).toContain("/admin/actions/giveaways/101"); expect(state.reads).not.toContain("/product/101");
});

test("guest redirects and buyer never starts admin requests", async ({ page, baseURL }) => {
  await page.goto("/admin/orders");
  await expect(page).toHaveURL(/auth\/login\?redirect=/);
  const state = await setupAdmin(page, baseURL, "USER");
  await page.goto("/admin/orders");
  await expect(page.getByText("Доступ разрешён только администратору.")).toBeVisible();
  expect(state.reads.filter((path) => path.startsWith("/admin/"))).toEqual([]);
});

test("admin shell, no analytics, noindex and session exit", async ({ page, baseURL }) => {
  const state = await setupAdmin(page, baseURL);
  const analytics: string[] = [];
  page.on("request", (request) => { if (request.url().includes("mc.yandex")) analytics.push(request.url()); });
  await page.goto("/admin");
  await expect(page.getByRole("heading", { name: "Заказы", exact: true })).toBeVisible();
  await expect(page.locator('[data-testid="app-chrome"]')).toHaveCount(0);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  expect(analytics).toEqual([]);
  await page.getByRole("button", { name: "Выйти", exact: true }).click();
  await expect(page).toHaveURL(/auth\/login/);
  state.role = "USER";
  await page.context().addCookies([{ name: "access_token", value: "buyer-new-session", url: baseURL! }]);
  state.reads.length = 0;
  await page.goto("/admin/orders");
  await expect(page.getByText("Доступ разрешён только администратору.")).toBeVisible();
  expect(state.reads.filter((path) => path.startsWith("/admin/"))).toEqual([]);
});

test("product fanout limited to four and partial failure remains visible", async ({ page, baseURL }) => {
  const state = await setupAdmin(page, baseURL);
  state.agents = Array.from({ length: 7 }, (_, index) => ({ id: index + 2, login: `bot-${index + 2}`, status: "ACTIVE" }));
  state.listDelay = 150; state.failedAgent = 3;
  await page.goto("/admin/products");
  await expect(page.getByText(/Неполная выдача/)).toBeVisible();
  await expect(page.getByText("Фигурка дракона 101")).toBeVisible();
  expect(state.maxLists).toBeLessThanOrEqual(4);
  state.failedAgent = 0;
  await page.getByRole("button", { name: "Повторить", exact: true }).click();
  await expect(page.getByText(/Неполная выдача/)).toHaveCount(0);
});

test("product saves exact relationships, null and zero without public seller PUT", async ({ page, baseURL }) => {
  const state = await setupAdmin(page, baseURL);
  await page.goto("/admin/products/101");
  await page.getByLabel("Название", { exact: true }).fill("Обновлённая фигурка");
  await page.getByRole("button", { name: "Сохранить изменения", exact: true }).click();
  await expect(page.getByText("Изменения сохранены", { exact: true })).toBeVisible();
  expect(state.writes[0]).toMatchObject({ method: "PUT", path: "/admin/actions/agents/2/products/101", body: { count: 0, categoryIds: [1], imageIds: [77], availability: "EXTERNAL_PRODUCT", externalUrl: "https://t.me/example/123" } });
  await page.getByLabel("Без ограничения количества").check();
  await page.getByRole("button", { name: "Сохранить изменения", exact: true }).click();
  await expect.poll(() => state.writes.length).toBe(2);
  expect(state.writes[1].body?.count).toBeNull();
});

test("incomplete product relations block save but preserve status actions", async ({ page, baseURL }) => {
  const state = await setupAdmin(page, baseURL); state.relationsStatus = 403;
  await page.goto("/admin/products/101");
  await expect(page.getByText(/Сохранение заблокировано/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Сохранить изменения", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Заблокировать", exact: true })).toBeEnabled();
  expect(state.writes).toHaveLength(0);
});

test("save and restore retries only status after partial success", async ({ page, baseURL }) => {
  const state = await setupAdmin(page, baseURL); state.products[0].status = "BLOCKED"; state.restoreStatus = 400;
  await page.goto("/admin/products/101");
  await page.getByRole("button", { name: "Сохранить и восстановить", exact: true }).click();
  await expect(page.getByText("Изменения сохранены, но восстановление не завершено.")).toBeVisible();
  state.restoreStatus = 200;
  await page.getByRole("button", { name: "Повторить восстановление" }).click();
  await expect(page.getByText("Товар восстановлен", { exact: true })).toBeVisible();
  expect(state.writes.map((write) => write.path)).toEqual(["/admin/actions/agents/2/products/101", "/admin/actions/product/101", "/admin/actions/product/101"]);
});

test("settings account 404 and read failure after create never duplicate POST", async ({ page, baseURL }) => {
  const state = await setupAdmin(page, baseURL); state.failAccountsReadAfterWrite = true;
  await page.goto("/admin/agents/2?tab=settings");
  const section = page.locator(".MuiPaper-root").filter({ has: page.getByRole("heading", { name: "Реквизиты", exact: true }) });
  await expect(section.getByText(/Добавьте их до первой продажи/)).toBeVisible();
  await section.getByRole("button", { name: "Добавить запись" }).click();
  await section.getByLabel("Получатель", { exact: true }).fill("Получатель теста");
  await section.getByLabel("Реквизиты для оплаты", { exact: true }).fill("Тестовые реквизиты");
  await section.getByRole("button", { name: "Сохранить запись" }).click();
  await expect(section.getByText(/Не удалось перечитать список/)).toBeVisible();
  state.accountsStatus = 200;
  await section.getByRole("button", { name: "Повторить", exact: true }).click();
  await expect(section.getByText(/Получатель теста/)).toBeVisible();
  expect(state.writes.filter((write) => write.method === "POST")).toHaveLength(1);
});

for (const prepayment of [0, 2000]) test(`order confirms with root amounts and sellerId: ${prepayment}`, async ({ page, baseURL }) => {
  const state = await setupAdmin(page, baseURL); state.orders = [adminOrderFixture(201, "BOOKED", prepayment)];
  await page.goto("/admin/orders?status=BOOKED");
  await page.getByRole("button", { name: "Открыть заказ #201" }).click();
  await expect(page.getByText("Товары: 4 000,00 ₽", { exact: true })).toBeVisible();
  await expect(page.getByText("Осталось оплатить: 3 500,00 ₽", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Подтвердить заказ", exact: true }).click();
  const dialog = page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: "Подтвердить заказ", exact: true }) });
  await expect(dialog.getByText(/У бота нет реквизитов/)).toBeVisible();
  await dialog.getByLabel("Комментарий", { exact: true }).fill("Проверено администратором");
  await dialog.getByRole("button", { name: "Подтвердить заказ", exact: true }).click();
  await expect(page.getByText(/заказ больше не входит/)).toBeVisible();
  expect(state.writes).toHaveLength(1);
  expect(state.writes[0].path).toBe("/admin/actions/agents/2/orders/201/CONFIRM");
  expect(new URLSearchParams(state.writes[0].search).get("comment")).toBe("Проверено администратором");
});

test("F19 ADMIN confirmation of an expired booking is blocked after fresh GET", async ({ page, baseURL }) => {
  const state = await setupAdmin(page, baseURL);
  const order = adminOrderFixture(201, "BOOKED");
  state.orders = [order];
  await page.goto("/admin/orders?status=BOOKED");
  await page.getByRole("button", { name: "Открыть заказ #201" }).click();
  await page.getByRole("button", { name: "Подтвердить заказ", exact: true }).click();
  const dialog = page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: "Подтвердить заказ", exact: true }) });
  order.actualStatus = "CANCELLED";
  await dialog.getByRole("button", { name: "Подтвердить заказ", exact: true }).click();
  await expect(page.getByText(/заказ больше не входит/)).toBeVisible();
  expect(state.writes).toEqual([]);
});

test("SHIP validates URL and preserves input after refusal", async ({ page, baseURL }) => {
  const state = await setupAdmin(page, baseURL); state.orders = [adminOrderFixture(201, "ASSEMBLING")]; state.actionStatus = 409;
  await page.goto("/admin/orders?status=ASSEMBLING");
  await page.getByRole("button", { name: "Открыть заказ #201" }).click();
  await page.getByRole("button", { name: "Отправить", exact: true }).click();
  const dialog = page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: "Отправить", exact: true }) });
  await dialog.getByLabel("Ссылка доставки", { exact: true }).fill("javascript:alert(1)");
  await dialog.getByRole("button", { name: "Отправить", exact: true }).click();
  await expect(dialog.getByText("Укажите полную HTTP/HTTPS-ссылку")).toBeVisible(); expect(state.writes).toHaveLength(0);
  await dialog.getByLabel("Ссылка доставки", { exact: true }).fill("https://example.com/track/123");
  await dialog.getByRole("button", { name: "Отправить", exact: true }).click();
  await expect(dialog.getByText("Действие отклонено")).toBeVisible();
  await expect(dialog.getByLabel("Ссылка доставки", { exact: true })).toHaveValue("https://example.com/track/123");
  expect(new URLSearchParams(state.writes[0].search).get("deliveryUrl")).toBe("https://example.com/track/123");
});

test("unknown order outcome is reconciled without repeating action", async ({ page, baseURL }) => {
  const state = await setupAdmin(page, baseURL); state.actionAbort = true; state.applyBeforeAbort = true;
  await page.goto("/admin/orders?status=BOOKED");
  await page.getByRole("button", { name: "Открыть заказ #201" }).click();
  await page.getByRole("button", { name: "Подтвердить заказ", exact: true }).click();
  await page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: "Подтвердить заказ", exact: true }) }).getByRole("button", { name: "Подтвердить заказ", exact: true }).click();
  await expect(page.getByText(/заказ больше не входит/)).toBeVisible();
  expect(state.writes).toHaveLength(1);
  expect(state.reads.some((path) => path === "/admin/actions/agents/2/orders?page=0&size=50")).toBeTruthy();
});

test("order attachment uses authorization and has retry after forbidden response", async ({ page, baseURL }) => {
  const state = await setupAdmin(page, baseURL); state.orders[0].images = [77]; state.proofStatus = 403;
  const imageHeaders: (string | undefined)[] = [];
  page.on("request", (request) => { if (request.method() === "GET" && request.url().includes("/images?")) imageHeaders.push(request.headers().authorization); });
  await page.goto("/admin/orders"); await page.getByRole("button", { name: "Открыть заказ #201" }).click();
  const detail = page.getByRole("dialog", { name: "Детали заказа" });
  await expect(detail.getByRole("button", { name: /^Дополнительные вложения/ })).toHaveAttribute("aria-expanded", "true");
  await expect(detail.getByText("Нет доступа к файлу")).toBeVisible();
  state.proofStatus = 200;
  await detail.getByRole("button", { name: "Повторить", exact: true }).click();
  const attachment = detail.getByRole("img", { name: "Файлы заказа 1", exact: true });
  await expect(attachment).toBeVisible();
  await expect.poll(() => attachment.evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await expect(detail.getByRole("img", { name: /Подтверждение оплаты/ })).toHaveCount(0);
  expect(imageHeaders).toEqual(["Bearer admin-test-session", "Bearer admin-test-session"]);
});

test("desktop and mobile layouts fit and use accessible navigation", async ({ page, baseURL }) => {
  await setupAdmin(page, baseURL);
  for (const width of [320, 393, 599, 600, 768, 899, 900, 1376]) {
    await page.setViewportSize({ width, height: 900 }); await page.goto("/admin/orders");
    await expect(page.getByRole("button", { name: "Открыть заказ #201" })).toBeVisible();
    await expectNoOverflow(page);
    if (width < 900) await expect(page.getByRole("button", { name: "Открыть меню админки" })).toBeVisible();
    else await expect(page.getByRole("table", { name: "Заказы ботов" })).toBeVisible();
  }
  await page.setViewportSize({ width: 393, height: 727 }); await page.goto("/admin/products");
  await expect(page.getByText("Фигурка дракона 101")).toBeVisible(); await expectNoOverflow(page);
  await page.goto("/admin/agents"); await expect(page.getByRole("heading", { name: "Боты", exact: true })).toBeVisible(); await expectNoOverflow(page);
});

test("non-bot product has no write controls", async ({ page, baseURL }) => {
  const state = await setupAdmin(page, baseURL); state.products = [adminProductFixture(101, 99)];
  await page.goto("/admin/products/101");
  await expect(page.getByText(/Владелец не входит в список ботов/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Сохранить изменения", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Заблокировать", exact: true })).toHaveCount(0);
});

test("agent prepayment review displays updated terms before another submit", async ({ page, baseURL }) => {
  const state = await setupAdmin(page, baseURL);
  const order = adminOrderFixture(202, "AWAITING_PREPAYMENT_APPROVAL", 1000);
  order.paymentProofImageId = 77;
  state.orders = [order];
  await page.goto("/admin/orders?status=AWAITING_PREPAYMENT_APPROVAL");
  await page.getByRole("button", { name: "Открыть заказ #202" }).click();
  await page.getByRole("button", { name: "Проверить предоплату" }).click();
  const form = page.getByRole("dialog", { name: "Проверка платежа по заказу №202" });
  await expect(form.getByText("Итого с доставкой: 4 500,00 ₽")).toBeVisible();
  await form.getByRole("checkbox").check();
  order.termsVersion = 1;
  state.reviewHistory[202] = [{ id: 8, actor_id: 10, kind: "PAYMENT_SUBMITTED", payload: '{"expectedVersion":0,"imageId":77}' }];
  Object.assign(order.calculation!, { deliveryAmount: "800.00", totalAmount: "4800.00", remainingAmount: "3800.00" });
  const approve = form.getByRole("button", { name: "Подтвердить оплату" });
  await approve.click();
  await expect(form.getByText("Итого с доставкой: 4 800,00 ₽")).toBeVisible();
  expect(state.writes).toHaveLength(0);
  await form.getByRole("button", { name: "Проверить новые условия" }).click();
  await form.getByRole("checkbox").check();
  await approve.click();
  await expect.poll(() => state.writes).toEqual([{ path: "/admin/actions/agents/2/orders/202/payments/review/approve",
    method: "POST", body: { expectedVersion: 1 }, search: "" }]);
});

test("agent order detail follows its filtered list when delivery changes", async ({ page, baseURL }) => {
  const state = await setupAdmin(page, baseURL);
  const order = adminOrderFixture(203, "BOOKED");
  state.orders = [order];
  await page.goto("/admin/agents/2?tab=orders");
  await page.getByRole("button", { name: "Открыть заказ #203" }).click();
  const drawer = page.getByRole("dialog", { name: "Детали заказа" });
  await expect(drawer.getByText("Осталось оплатить: 3 500,00 ₽")).toBeVisible();
  order.termsVersion = 1;
  Object.assign(order.calculation!, { deliveryAmount: "0.00", totalAmount: "4000.00", remainingAmount: "3000.00" });
  await page.clock.setFixedTime(new Date(await page.evaluate(() => Date.now()) + 180_000));
  await page.evaluate(() => { window.dispatchEvent(new Event("offline")); window.dispatchEvent(new Event("online")); });
  await expect(drawer.getByText("Доставка: Бесплатно")).toBeVisible();
  await expect(drawer.getByText("Осталось оплатить: 3 000,00 ₽")).toBeVisible();
  expect(state.writes).toHaveLength(0);
});

test("admin return reason is cleared on a new payment cycle, order or agent", async ({ page, baseURL }) => {
  const state = await setupAdmin(page, baseURL);
  const order = adminOrderFixture(201, "AWAITING_PREPAYMENT_APPROVAL");
  const next = { ...adminOrderFixture(202, "AWAITING_PREPAYMENT_APPROVAL"), sellerId: 3, sellerLogin: "bot-three" };
  order.paymentProofImageId = next.paymentProofImageId = 77;
  state.orders = [order, next];
  await page.goto("/admin/orders?status=all");
  await page.getByRole("button", { name: "Открыть заказ #201" }).click();
  const drawer = page.getByRole("dialog", { name: "Детали заказа", exact: true });
  const label = "Проверить предоплату";
  await drawer.getByRole("button", { name: label }).click();
  const form = page.getByRole("dialog", { name: /Проверка платежа по заказу/ });
  await form.getByLabel("Причина возврата").fill("Черновик по заказу 201");
  order.actualStatus = "AWAITING_PAYMENT";
  order.termsVersion = 1;
  Object.assign(order.calculation!, { deliveryAmount: "800.00", totalAmount: "4800.00", remainingAmount: "3800.00" });
  await page.clock.setFixedTime(new Date(await page.evaluate(() => Date.now()) + 180_000));
  await page.evaluate(() => { window.dispatchEvent(new Event("offline")); window.dispatchEvent(new Event("online")); });
  await expect(form.getByText("Статус заказа изменился.")).toBeVisible();
  await expect(form.getByLabel("Причина возврата")).toHaveCount(0);
  await expect(form.getByRole("button", { name: "Подтвердить оплату" })).toHaveCount(0);
  await form.getByRole("button", { name: "Закрыть" }).click();
  await drawer.getByRole("button", { name: "Закрыть", exact: true }).click();
  await page.getByRole("combobox", { name: "Бот" }).click();
  await page.getByRole("option", { name: "bot-three" }).click();
  await page.getByRole("button", { name: "Открыть заказ #202" }).click();
  await drawer.getByRole("button", { name: label }).click();
  await expect(form.getByLabel("Причина возврата")).toHaveValue("");
  await expect(form.getByRole("button", { name: "Вернуть на повторную оплату" })).toBeDisabled();
  await form.getByLabel("Причина возврата").fill("Черновик бота 3");
  await page.evaluate(() => window.history.pushState(null, "", "/admin/orders?status=all&agent=2"));
  await expect(drawer).toBeHidden();
  order.actualStatus = "AWAITING_PREPAYMENT_APPROVAL";
  await page.getByRole("button", { name: "Обновить", exact: true }).click();
  await page.getByRole("button", { name: "Открыть заказ #201" }).click();
  await drawer.getByRole("button", { name: label }).click();
  await expect(form.getByLabel("Причина возврата")).toHaveValue("");
  expect(state.writes).toEqual([]);
});
