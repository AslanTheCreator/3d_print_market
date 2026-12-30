import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { adminOrderFixture, setupAdmin } from "./helpers/admin";
import { expectNoOverflow, fulfillJson, image, png } from "./helpers/mobileAccount";
import { orderCalculation } from "./helpers/orderCalculation";

const samples = [
  ["BOOKED", "Коллекционная фигурка дракона", "collector-alex", 5900],
  ["AWAITING_PREPAYMENT_APPROVAL", "Фигурка аниме «Рейна»", "animefan", 7800],
  ["ASSEMBLING", "Миниатюра рыцаря", "darkwind", 0],
  ["ON_THE_WAY", "Фигурка самурая «Такэо»", "kageyama", 4500],
  ["COMPLETED", "Фигурка «Лисичка Мико»", "miko_fox", 3200],
  ["CANCELLED", "Бюст охотника на чудовищ", "traveller", 4500],
  ["DISPUTED", "Фигурка певицы с коллекционной подставкой", "vocaloid", 6500],
  ["AWAITING_PAYMENT_APPROVAL", "Лесной дракон — коллекционное издание", "dragonlord", 8000],
] as const;

async function setupWorkspace(page: Page, baseURL: string | undefined) {
  const state = await setupAdmin(page, baseURL);
  state.orders = samples.map(([status, name, login, total], index) => {
    const sellerId = index % 2 ? 3 : 2;
    const sellerLogin = sellerId === 2 ? "figure-studio" : "bot-three";
    const order = adminOrderFixture(1048 - index, status, total === 0 ? 0 : 2000);
    const paid = status === "COMPLETED" ? total : 0;
    return {
      ...order, sellerId, sellerLogin, hasConfirmedPayment: paid > 0,
      createdAt: `30.12.2026 ${String(14 - Math.floor(index / 2)).padStart(2, "0")}:${index % 2 ? "15" : "27"}:00`,
      userInfo: { ...order.userInfo, login },
      product: { ...order.product, name, count: index % 3 + 1, imageId: 1001 + index, sellerId, sellerLogin },
      calculation: orderCalculation({ goodsAmount: `${total === 0 ? 0 : total - 500}.00`, deliveryAmount: `${total === 0 ? 0 : 500}.00`, totalAmount: `${total}.00`, confirmedPaidAmount: `${paid}.00`, remainingAmount: `${total - paid}.00` }),
      deliveryCarrier: "YANDEX", deliveryAddress: "Москва, ул. Тестовая, 7",
    };
  });
  Object.assign(state.orders[0], { prepaymentAmount: 2000.125 });
  Object.assign(state.orders[2], { promotion: { code: "FREE100", originalGoodsAmount: "2400.00", discountAmount: "2400.00", checkoutId: null } });
  const prepayment = state.orders[1];
  prepayment.paymentProofImageId = 77;
  prepayment.images = [77, 78];
  Object.assign(prepayment, { histories: [
    { status: "BOOKED", comment: "Заказ создан", changedAt: "30.12.2026 14:15:00" },
    { status: "AWAITING_PREPAYMENT_APPROVAL", comment: "Чек передан", changedAt: "30.12.2026 14:20:00" },
    { status: "AWAITING_PREPAYMENT_APPROVAL", comment: "Дополнение к событию", changedAt: "30.12.2026 14:20:00" },
  ] });
  Object.assign(state.orders[4], { reviewId: 17, paymentProofImageId: 77, images: [77] });
  const thumbnails = await Promise.all(state.orders.map(async (order, index) => {
    const bytes = await readFile(path.resolve(`tests/e2e/helpers/fixtures/admin-order-thumbnails/${index + 1}.jpg`));
    const url = `data:image/jpeg;base64,${bytes.toString("base64")}`;
    return { ...image, id: order.product.imageId, contentType: "image/jpeg", width: 96, height: 96, originalUrl: url, mediumUrl: url, thumbnailUrl: url };
  }));
  // Deliberately marked synthetic document, rendered only by the fixture.
  const receipt = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="286" height="360" viewBox="0 0 286 360">
    <rect width="286" height="360" fill="#d5d0c4"/><rect x="26" y="16" width="234" height="328" rx="5" fill="#fffdf5"/>
    <g fill="#343434" font-family="Arial,sans-serif" font-size="13"><text x="143" y="44" text-anchor="middle" font-size="19" font-weight="bold">TEST RECEIPT</text>
    <text x="42" y="69">Synthetic fixture / 30.12.2026</text><path d="M42 84 H244" stroke="#aaa" stroke-dasharray="3 3"/>
    <text x="42" y="110">Prepayment</text><text x="244" y="110" text-anchor="end">2 000,00 RUB</text>
    <text x="42" y="139">Order</text><text x="244" y="139" text-anchor="end">1047</text>
    <path d="M42 156 H244" stroke="#aaa" stroke-dasharray="3 3"/><text x="42" y="183" font-weight="bold">TOTAL</text><text x="244" y="183" text-anchor="end" font-weight="bold">2 000,00 RUB</text>
    <text x="42" y="217">Example transaction: QA-1047</text><text x="143" y="247" text-anchor="middle">DEMO — NOT A PAYMENT</text></g>
    <g fill="#565656">${Array.from({ length: 28 }, (_, i) => `<rect x="${56 + i * 6}" y="270" width="${i % 3 + 1}" height="38"/>`).join("")}</g>
    <text x="143" y="330" text-anchor="middle" font-family="Arial" font-size="12" fill="#666">FIGURZILLA QA</text></svg>`)).png().toBuffer();
  const metadataReads: string[] = [], fileReads: string[] = [];
  await page.route("**/images/metadata?**", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    expect(route.request().headers().authorization).toBe("Bearer admin-test-session");
    const ids = new URL(route.request().url()).searchParams.get("ids") ?? "";
    metadataReads.push(ids);
    return fulfillJson(route, thumbnails.filter(item => ids.split(",").includes(String(item.id))));
  });
  await page.route("**/images?**", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    expect(route.request().headers().authorization).toBe("Bearer admin-test-session");
    const ids = new URL(route.request().url()).searchParams.getAll("ids");
    fileReads.push(ids.join(","));
    return fulfillJson(route, ids.map(id => ({ fileName: `fixture-${id}.png`, contentType: "image/png", imageData: id === "77" ? receipt.toString("base64") : png })));
  });
  return { state, prepayment, metadataReads, fileReads };
}

const details = (page: Page) => page.getByRole("dialog", { name: "Детали заказа", exact: true });
const openOrder = (page: Page, id: number) => page.getByRole("button", { name: `Открыть заказ #${id}`, exact: true });
const close = (page: Page) => details(page).getByRole("button", { name: "Закрыть", exact: true });

async function screenshot(page: Page, testInfo: TestInfo, name: string) {
  await page.evaluate(() => document.fonts.ready);
  await page.mouse.move(0, 0);
  await page.screenshot({ animations: "disabled", path: testInfo.outputPath(`${name}.png`) });
}

async function assertGeometry(page: Page, width: number) {
  await expectNoOverflow(page);
  const drawer = details(page);
  await expect.poll(async () => Math.round((await drawer.boundingBox())!.width)).toBe(Math.min(1080, width));
  const scroll = page.getByTestId("admin-order-scroll");
  await expect.poll(() => scroll.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  const item = await drawer.getByRole("heading", { name: "Товар и участники" }).boundingBox();
  const finance = await drawer.getByRole("heading", { name: "Финансы" }).boundingBox();
  const actions = await drawer.getByRole("heading", { name: "Действия по заказу" }).boundingBox();
  const delivery = await drawer.getByRole("heading", { name: "Доставка", exact: true }).boundingBox();
  if (width >= 1024) {
    expect(finance!.x).toBeGreaterThan(item!.x);
    expect(Math.abs(finance!.y - item!.y)).toBeLessThan(3);
  } else {
    expect(finance!.x).toBeCloseTo(item!.x, 0);
    expect(item!.y).toBeLessThan(finance!.y);
    expect(finance!.y).toBeLessThan(actions!.y);
    expect(actions!.y).toBeLessThan(delivery!.y);
  }
  for (const control of [close(page), drawer.getByRole("button", { name: "Проверить предоплату", exact: true })]) {
    const bounds = await control.boundingBox();
    expect(bounds!.width).toBeGreaterThanOrEqual(44);
    expect(bounds!.height).toBeGreaterThanOrEqual(44);
  }
}

test("C07-B1 geometry, disclosures, network and desktop/mobile screenshots", async ({ page, baseURL }, testInfo) => {
  const { state, metadataReads, fileReads } = await setupWorkspace(page, baseURL);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/admin/orders");
  const opener = openOrder(page, 1047);
  await opener.click();
  const drawer = details(page);
  await expect(drawer.getByRole("heading", { name: "Заказ №1047" })).toBeVisible();
  await expect(drawer.getByRole("img", { name: "Подтверждение оплаты 1" })).toBeVisible();
  await expect.poll(() => drawer.getByRole("img", { name: "Подтверждение оплаты 1" }).evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  expect(fileReads).toEqual(["77", "78"]);
  expect(metadataReads).toHaveLength(1);
  expect(state.reads.some(read => read.includes("terms-history"))).toBe(false);
  expect(state.reads.filter(read => /\/admin\/actions\/(agent-orders|agents\/\d+\/orders)\?/.test(read))).toEqual(["/admin/actions/agent-orders?page=0&size=50"]);
  expect(state.reads.some(read => read.includes("/order-cases"))).toBe(false);
  await expect(drawer.getByRole("button", { name: "Контакты покупателя" })).toHaveAttribute("aria-expanded", "false");
  await expect(drawer.getByRole("button", { name: "История заказа" })).toHaveAttribute("aria-expanded", "false");
  await expect(drawer.getByRole("button", { name: /^Дополнительные вложения/ })).toHaveAttribute("aria-expanded", "false");
  await expect(drawer.getByRole("button", { name: "Изменить условия доставки" })).toHaveCount(0);
  await expect(drawer.getByRole("button", { name: "Проверить актуальные условия" })).toHaveCount(0);
  const reads = [...state.reads];
  await assertGeometry(page, 1440);
  await screenshot(page, testInfo, "prepayment-desktop-1440");
  await page.setViewportSize({ width: 1280, height: 900 });
  await assertGeometry(page, 1280);
  await screenshot(page, testInfo, "prepayment-desktop-1280");
  for (const width of [1024, 900, 320, 393]) {
    await page.setViewportSize({ width, height: 727 });
    await assertGeometry(page, width);
  }
  const header = drawer.getByRole("heading", { name: "Заказ №1047" });
  const headerTop = (await header.boundingBox())!.y;
  const primary = (await drawer.getByRole("button", { name: "Проверить предоплату", exact: true }).boundingBox())!;
  expect(primary.y + primary.height).toBeLessThanOrEqual(727);
  await screenshot(page, testInfo, "prepayment-mobile-top-393");
  const scroll = page.getByTestId("admin-order-scroll");
  await scroll.evaluate(element => { element.scrollTop = element.scrollHeight; });
  expect((await header.boundingBox())!.y).toBeCloseTo(headerTop, 0);
  await screenshot(page, testInfo, "prepayment-mobile-bottom-393");
  expect(state.reads).toEqual(reads);
  expect(fileReads).toEqual(["77", "78"]);
  expect(metadataReads).toHaveLength(1);
  const history = drawer.getByRole("button", { name: "История заказа" });
  await history.click();
  const comments = await drawer.getByText(/Чек передан|Дополнение к событию|Заказ создан/).allTextContents();
  expect(comments).toEqual(["Чек передан", "Дополнение к событию", "Заказ создан"]);
  await drawer.getByRole("button", { name: /^Дополнительные вложения/ }).click();
  await expect(drawer.getByRole("img", { name: "Файлы заказа 1" })).toBeVisible();
  const proofTrigger = drawer.getByRole("button", { name: "Открыть Подтверждение оплаты 1", exact: true });
  await proofTrigger.click();
  const proofViewer = page.getByRole("dialog", { name: "Полноэкранный просмотр — Подтверждение оплаты" });
  await expect(proofViewer).toBeVisible();
  await proofViewer.getByRole("button", { name: "Закрыть полноэкранную галерею" }).click();
  await expect(proofViewer).toBeHidden();
  await expect(proofTrigger).toBeFocused();
  const productTrigger = drawer.getByRole("button", { name: "Открыть фото товара: Фигурка аниме «Рейна»" });
  await productTrigger.click();
  const productViewer = page.getByRole("dialog", { name: "Полноэкранная галерея изображений товара" });
  await expect(productViewer).toBeVisible();
  await productViewer.getByRole("button", { name: "Закрыть полноэкранную галерею" }).click();
  await expect(productViewer).toBeHidden();
  await expect(productTrigger).toBeFocused();
  expect(fileReads).toEqual(["77", "78"]);
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await expect(opener).toBeFocused();
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole("button", { name: "Свернуть боковую панель" }).click();
  await expect.poll(async () => (await page.getByTestId("admin-sidebar").boundingBox())?.width).toBe(64);
  await opener.click();
  await assertGeometry(page, 1280);
  await screenshot(page, testInfo, "prepayment-desktop-1280-collapsed");
  await page.setViewportSize({ width: 1440, height: 900 });
  await assertGeometry(page, 1440);
  await close(page).click();
  await expect(drawer).toBeHidden();
  await expect(opener).toBeFocused();
  const number = page.getByRole("button", { name: "Заказ #1047", exact: true });
  await number.click();
  await close(page).click();
  await expect(drawer).toBeHidden();
  await expect(number).toBeFocused();
  expect(state.writes).toEqual([]);
});

test("C07-B1 CR booked, free, completed, payment review, delivery and recovery visuals", async ({ page, baseURL }, testInfo) => {
  const { state } = await setupWorkspace(page, baseURL);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/admin/orders");
  const drawer = details(page);
  await openOrder(page, 1048).click();
  await expect(drawer.getByRole("button", { name: "Подтвердить заказ", exact: true })).toBeEnabled();
  await expect(drawer.getByRole("button", { name: "Отменить заказ", exact: true })).toBeEnabled();
  await expect(drawer.getByRole("heading", { name: "Подтверждения оплаты" })).toHaveCount(0);
  await expect(drawer.getByText("2 000,125 ₽", { exact: true })).toBeVisible();
  await screenshot(page, testInfo, "booked-desktop");
  await drawer.getByRole("button", { name: "Изменить условия доставки" }).click();
  await expect(drawer.getByLabel("Адрес или ПВЗ")).toHaveValue("Москва, ул. Тестовая, 7");

  await drawer.getByLabel("Адрес или ПВЗ").fill("Черновик адреса при адаптации");
  await page.setViewportSize({ width: 393, height: 727 });
  await expect(drawer.getByLabel("Адрес или ПВЗ")).toHaveValue("Черновик адреса при адаптации");
  await expectNoOverflow(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(drawer.getByLabel("Адрес или ПВЗ")).toHaveValue("Черновик адреса при адаптации");
  await drawer.getByRole("button", { name: "Закрыть форму" }).click();
  await close(page).click();
  await openOrder(page, 1046).click();
  await expect(drawer.getByText("Оплата не требуется", { exact: true })).toBeVisible();
  await expect(drawer.getByTestId("order-promotion")).toContainText("FREE100");
  await expect(drawer.getByTestId("order-promotion")).toContainText(/2\s400,00/);
  await expect(drawer.getByRole("heading", { name: "Подтверждения оплаты" })).toHaveCount(0);
  await expect(drawer.getByText("Подтверждено оплачено:", { exact: true })).toHaveCount(0);
  await expect(drawer.getByRole("button", { name: "Отправить", exact: true })).toBeEnabled();
  await expect(drawer.getByRole("button", { name: "Отменить заказ", exact: true })).toHaveCount(0);
  await screenshot(page, testInfo, "free-assembling-desktop");
  await page.setViewportSize({ width: 393, height: 727 });
  await expect(drawer.getByText("Оплата не требуется")).toBeVisible();
  await expectNoOverflow(page);
  await screenshot(page, testInfo, "free-assembling-mobile");
  await page.setViewportSize({ width: 1440, height: 900 });
  await close(page).click();
  await openOrder(page, 1044).click();
  await expect(drawer.getByText("Полностью оплачено", { exact: true })).toBeVisible();
  await expect(drawer.getByText("Отзыв оставлен")).toBeVisible();
  await expect(drawer.getByRole("button", { name: "Проверить актуальные условия" })).toHaveCount(0);
  await expect(drawer.getByRole("img", { name: "Подтверждение оплаты 1" })).toBeVisible();
  await expect(drawer.getByRole("heading", { name: "Действия по заказу" })).toBeHidden();
  await expect(drawer.getByText(/Полная история подтверждений оплаты обычного заказа недоступна/)).toBeVisible();
  await screenshot(page, testInfo, "completed-desktop");
  await close(page).click();
  await openOrder(page, 1047).click();
  await drawer.getByRole("button", { name: "Проверить предоплату" }).click();
  const review = page.getByRole("dialog", { name: "Проверка платежа по заказу №1047" });
  await expect(review.getByAltText("Текущий чек №77")).toBeVisible();
  await expect(review.getByRole("button", { name: "Подтвердить оплату" })).toBeDisabled();
  await expect(review.getByText(/Предусмотренная предоплата по старым данным: 2\s000,00/)).toBeVisible();
  await expect(review.getByText(/Актуальная согласованная сумма предоплаты в расчёте недоступна/)).toBeVisible();
  await screenshot(page, testInfo, "payment-review-desktop");
  state.actionStatus = 503;
  await review.getByLabel("Причина возврата").fill("Тестовое замечание к чеку");
  await review.getByRole("button", { name: "Вернуть на повторную оплату" }).click();
  await expect(review.getByRole("button", { name: "Проверить результат" })).toBeVisible();
  await review.getByRole("button", { name: "Закрыть" }).click();
  await expect(drawer.getByRole("button", { name: "Проверить результат" })).toBeVisible();
  const actions = drawer.locator("section").filter({ has: page.getByRole("heading", { name: "Действия по заказу" }) });
  await expect(actions.getByRole("alert").filter({ hasText: /Результат проверки платежа неизвестен/ })).toBeVisible();
  await close(page).click();
  state.orders[1].actualStatus = "COMPLETED";
  await page.getByRole("button", { name: "Обновить", exact: true }).click();
  await openOrder(page, 1047).click();
  await expect(drawer.getByRole("heading", { name: "Действия по заказу" })).toBeVisible();
  await expect(drawer.getByRole("button", { name: "Проверить результат" })).toBeVisible();
  await expect(drawer.getByText(/Результат проверки платежа неизвестен/)).toBeVisible();
  await screenshot(page, testInfo, "payment-recovery-desktop");
  expect(state.writes).toHaveLength(1);
  expect(state.writes[0]).toMatchObject({ path: "/admin/actions/agents/3/orders/1047/payments/review/return", body: { expectedVersion: 0, reason: "Тестовое замечание к чеку" } });
});

test("C07-B1 CR preserves proof errors and unknown history", async ({ page, baseURL }) => {
  const { state } = await setupWorkspace(page, baseURL);
  const booked = state.orders[0];
  const free = state.orders[2];
  Object.assign(booked, { paymentProofImageId: 77, images: [77] });
  Object.assign(free, { hasConfirmedPayment: undefined });
  await page.route("**/images?**", route => route.request().method() === "OPTIONS" ? fulfillJson(route, null) : fulfillJson(route, { code: "FORBIDDEN", message: "Нет доступа к файлу" }, 403));
  await page.goto("/admin/orders");
  const drawer = details(page);
  await openOrder(page, 1048).click();
  await expect(drawer.getByRole("heading", { name: "Подтверждения оплаты" })).toBeVisible();
  await expect(drawer.getByRole("button", { name: "Повторить" })).toBeVisible();
  await expect(drawer.getByText(/Полная история подтверждений оплаты обычного заказа недоступна/)).toBeVisible();
  await close(page).click();
  await openOrder(page, 1046).click();
  await expect(drawer.getByRole("heading", { name: "Подтверждения оплаты" })).toBeVisible();
  await expect(drawer.getByText("Подтверждено оплачено:", { exact: true })).toBeVisible();
  await expect(drawer.getByText("Оплата не требуется", { exact: true })).toHaveCount(0);
  await close(page).click();
  Object.assign(free, { hasConfirmedPayment: false, actualStatus: "AWAITING_PREPAYMENT_APPROVAL", prepaymentAmount: null });
  await page.getByRole("button", { name: "Обновить", exact: true }).click();
  await openOrder(page, 1046).click();
  await expect(drawer.getByRole("heading", { name: "Подтверждения оплаты" })).toBeVisible();
  await expect(drawer.getByText("Подтверждённый файл чека недоступен.")).toBeVisible();
  await drawer.getByRole("button", { name: "Проверить предоплату" }).click();
  const review = page.getByRole("dialog", { name: "Проверка платежа по заказу №1046" });
  await expect(review.getByText(/Актуальная согласованная сумма предоплаты в расчёте недоступна/)).toBeVisible();
  await expect(review.getByText(/Предусмотренная предоплата по старым данным:/)).toHaveCount(0);
  expect(state.writes).toEqual([]);
});

test("C07-B1 unknown and inconsistent calculations remain explicit and long details fit", async ({ page, baseURL }) => {
  const state = await setupAdmin(page, baseURL);
  const legacy = adminOrderFixture(201);
  legacy.calculation = null;
  const unknown = adminOrderFixture(202, "AWAITING_PAYMENT");
  unknown.calculation = orderCalculation({ goodsAmount: "9007199254740993.01", deliveryAmount: null, totalAmount: null, confirmedPaidAmount: null, remainingAmount: null });
  Object.assign(unknown, { deliveryCarrier: "YANDEX", deliveryAddress: "Длинный адрес пункта выдачи ".repeat(12), termsVersion: undefined });
  unknown.product.name = "Коллекционная фигурка с очень длинным названием в расширенной комплектации";
  unknown.userInfo.login = "long-buyer-login-without-spaces-123456789";
  const inconsistent = adminOrderFixture(203);
  inconsistent.calculation = orderCalculation({ totalAmount: "5000.00", remainingAmount: "4000.00" });
  state.orders = [legacy, unknown, inconsistent];
  await page.setViewportSize({ width: 320, height: 727 });
  await page.goto("/admin/orders");
  const drawer = details(page);
  await openOrder(page, 201).click();
  await expect(drawer.getByRole("alert").filter({ hasText: "Актуальный расчёт не получен" })).toBeVisible();
  await expect(drawer.getByRole("button", { name: "Обновить заказ", exact: true })).toBeEnabled();
  await close(page).click();
  await openOrder(page, 202).click();
  const finances = drawer.locator("section").filter({ has: page.getByRole("heading", { name: "Финансы" }) });
  await expect(finances.getByText("9 007 199 254 740 993,01 ₽", { exact: true })).toBeVisible();
  await expect(finances.getByText("Пока неизвестно", { exact: true })).toBeVisible();
  await expect(finances.getByText("Остаток пока неизвестен", { exact: true })).toBeVisible();
  await expect(drawer.getByRole("alert").filter({ hasText: "Версия условий не получена" })).toBeVisible();
  await expect(drawer.getByRole("button", { name: "Изменить условия доставки" })).toBeDisabled();
  await expect(drawer.getByRole("button", { name: "Проверить актуальные условия" })).toBeEnabled();
  await expect.poll(() => page.getByTestId("admin-order-scroll").evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await expectNoOverflow(page);
  await close(page).click();
  await openOrder(page, 203).click();
  await expect(drawer.getByRole("alert").filter({ hasText: /Несогласованные суммы расчёта/ })).toBeVisible();
  await expect(drawer.getByRole("button", { name: "Обновить заказ", exact: true })).toBeEnabled();
  expect(state.writes).toEqual([]);
});

test("C07-B1 another account in the same document replaces the open review and its private receipt", async ({ page, context, baseURL }) => {
  const state = await setupAdmin(page, baseURL);
  const first = adminOrderFixture(201, "AWAITING_PAYMENT_APPROVAL");
  first.product.name = "Товар первого администратора";
  first.paymentProofImageId = 77;
  state.orders = [first];
  const nextToken = "admin-other-session";
  const reads: { id: string | null; authorization: string | undefined }[] = [];
  await page.route("**/auth/profile", route => {
    const second = route.request().headers().authorization === `Bearer ${nextToken}`;
    return fulfillJson(route, { id: second ? 42 : 1, role: "ADMIN", login: second ? "admin-b" : "admin-a", imageId: null, exp: 0, type: "access" });
  });
  await page.route("**/images?**", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    const id = new URL(route.request().url()).searchParams.get("ids");
    const authorization = route.request().headers().authorization;
    reads.push({ id, authorization });
    return fulfillJson(route, [{ fileName: `fixture-${id}.png`, contentType: "image/png", imageData: png }]);
  });
  await page.goto("/admin/orders");
  await openOrder(page, 201).click();
  await details(page).getByRole("button", { name: "Проверить оплату" }).click();
  const review = page.getByRole("dialog", { name: "Проверка платежа по заказу №201" });
  await expect(review.getByAltText("Текущий чек №77")).toBeVisible();
  await review.getByLabel("Причина возврата").fill("Приватный черновик первого ADMIN");
  const documentTime = await page.evaluate(() => performance.timeOrigin);
  const neighbor = await context.newPage();
  try {
    await neighbor.route("**/api/config", route => fulfillJson(route, { apiUrl: "http://127.0.0.1:9" }));
    await neighbor.goto(`${baseURL}/api/config`);
    const second = adminOrderFixture(201, "AWAITING_PAYMENT_APPROVAL");
    second.product.name = "Товар второго администратора";
    second.paymentProofImageId = 78;
    state.orders = [second];
    await context.addCookies([{ name: "access_token", value: nextToken, url: baseURL! }]);
    await neighbor.evaluate(() => localStorage.setItem("figurzilla:auth-generation", "c07-b1-other-account"));
    await expect(review).toHaveCount(0);
    await expect(details(page)).toHaveCount(0);
    await expect(page.getByText("Товар первого администратора", { exact: true })).toHaveCount(0);
    await expect(openOrder(page, 201)).toBeEnabled();
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentTime);
    await openOrder(page, 201).click();
    await expect(details(page).getByText("Товар второго администратора", { exact: true })).toBeVisible();
    await details(page).getByRole("button", { name: "Проверить оплату" }).click();
    await expect(review.getByAltText("Текущий чек №78")).toBeVisible();
    await expect(review.getByAltText("Текущий чек №77")).toHaveCount(0);
    await expect(review.getByLabel("Причина возврата")).toHaveValue("");
    expect(reads.some(read => read.id === "77" && read.authorization === "Bearer admin-test-session")).toBe(true);
    expect(reads.some(read => read.id === "78" && read.authorization === `Bearer ${nextToken}`)).toBe(true);
    expect(reads.some(read => read.id === "77" && read.authorization === `Bearer ${nextToken}`)).toBe(false);
    expect(state.writes).toEqual([]);
  } finally { await neighbor.close(); }
});
