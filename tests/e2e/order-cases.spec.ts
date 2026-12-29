import { expect, test, type Page } from "@playwright/test";
import type { OrderCaseDetail, OrderStatus } from "@/entities/order";
import { fulfillJson, buyerOrderFixture, openPurchasesAfterLogin, orderFixture, setupMobileAccount, expectNoOverflow } from "./helpers/mobileAccount";
import { orderCaseDetailFixture } from "./helpers/backendContracts";

const detail = (orderId = 1, orderStatus: OrderStatus = "AWAITING_PAYMENT", comment = "Прошу отменить заказ"): OrderCaseDetail => orderCaseDetailFixture({
  orderStatus, buyerId: 1, sellerId: 10, currency: "RUB", orderImages: [], caseImages: [],
}, { id: orderId * 10, orderId, kind: "CANCELLATION_REQUEST", state: "OPEN", openedBy: 10, openingComment: comment, createdAt: "2026-10-01T10:00:00Z" });
const open = async (page: Page, id = 1) => page.getByRole("button", { name: `Подробнее о заказе №${id}`, exact: true }).first().click();
const dialog = (page: Page) => page.getByRole("dialog").filter({ has: page.getByText(/Детали заказа №/) });
const close = async (page: Page) => { await dialog(page).getByRole("button", { name: "Закрыть детали заказа", exact: true }).click(); await expect(dialog(page)).toBeHidden(); };

test("CR-C01-02 buyer cancellation view rejects contradictory parties and permits a corrected read", async ({ page, baseURL }) => {
  const state = await setupMobileAccount(page, baseURL);
  state.customerOrders = [buyerOrderFixture(41, "BOOKED", 1)];
  let rows: OrderCaseDetail[] = [{ ...detail(41, "BOOKED", "Чужая причина"), buyerId: 7, caseImages: [987] }];
  const writes: string[] = [], images: string[] = [];
  await page.route("**/order/41/cases", route => fulfillJson(route, rows));
  page.on("request", r => {
    if (r.method() === "POST" && r.url().includes("/order/41/")) writes.push(r.url());
    if (r.method() === "GET" && new URL(r.url()).pathname === "/images") images.push(r.url());
  });
  await page.goto("/dashboard/purchase");
  await page.getByRole("button", { name: "Отменить", exact: true }).first().click();
  const view = page.getByRole("dialog");
  await expect(view.getByText("Участники или номер заказа в обращении требуют сверки.", { exact: true }).first()).toBeVisible();
  await expect(view.getByText(/Чужая причина/)).toHaveCount(0);
  await expect(view.getByLabel("Причина отмены")).toHaveCount(0);
  rows = [detail(41, "BOOKED", "Подтверждённое обращение")];
  await view.getByRole("button", { name: "Обновить обращение", exact: true }).click();
  await expect(view.getByText("Причина: Подтверждённое обращение")).toBeVisible();
  await expect(view.getByRole("button", { name: "Отменить заказ" })).toHaveCount(0);
  expect(writes).toEqual([]);
  expect(images.some(url => url.includes("987"))).toBe(false);
});

for (const role of ["purchase", "sales"] as const) test(`CR-C01-02 ${role} known OPEN is retained when a new read contradicts participants`, async ({ page, baseURL }) => {
  const state = await setupMobileAccount(page, baseURL);
  const order = orderFixture(41, "ASSEMBLING", 1);
  if (role === "sales") order.product.sellerId = 1;
  state[role === "sales" ? "sellerOrders" : "customerOrders"] = [order];
  const valid = { ...detail(41, "ASSEMBLING", "Подтверждено"), buyerId: role === "sales" ? 10 : 1, sellerId: role === "sales" ? 1 : 10 };
  let rows: OrderCaseDetail[] = [valid];
  await page.route("**/order/41/cases", route => fulfillJson(route, rows));
  await page.goto(`/dashboard/${role}`);
  await open(page, 41);
  await expect(dialog(page).getByText("Причина: Подтверждено")).toBeVisible();
  await close(page);
  rows = [{ ...valid, sellerId: role === "purchase" ? 999 : valid.sellerId,
    orderCase: { ...valid.orderCase, orderId: role === "sales" ? 42 : 41, openingComment: "Чужое содержание" } }];
  await page.getByRole("button", { name: "Запрос отмены открыт" }).first().click();
  const view = page.getByRole("dialog");
  await expect(view.getByText("Участники или номер заказа в обращении требуют сверки.", { exact: true }).first()).toBeVisible();
  await expect(view.getByText(/Чужое содержание/)).toHaveCount(0);
  await expect(view.getByTestId("order-case-card")).toHaveCount(0);
  rows = [{ ...valid, orderCase: { ...valid.orderCase, state: "RESOLVED", outcome: "REJECTED", version: 1, resolvedAt: "2026-10-02T10:00:00Z" } }];
  await view.getByRole("button", { name: "Обновить обращение" }).click();
  await expect(view.getByText("Решение: Запрос отклонён")).toBeVisible();
});

test("CR-C01-04 details retain known proof but do not classify conflicting image IDs", async ({ page, baseURL }) => {
  const state = await setupMobileAccount(page, baseURL);
  state.customerOrders = [{ ...orderFixture(41, "AWAITING_PAYMENT_APPROVAL", 1), images: [55, 66, 77, 88], paymentProofImageId: 77 } as ReturnType<typeof orderFixture>];
  const events = [66, 88].map(imageId => ({ id: 1, actor_id: 1, kind: "PAYMENT_SUBMITTED", payload: JSON.stringify({ expectedVersion: 0, imageId }) }));
  await page.route("**/order/41/terms-history", route => fulfillJson(route, events));
  await page.goto("/dashboard/purchase"); await open(page, 41);
  const view = dialog(page);
  await expect(view.getByText(/История условий неполна/)).toBeVisible();
  await expect(view.getByTestId("payment-proof")).toHaveCount(1);
  await expect(view.locator("#order-41-payment-proof-77")).toBeVisible();
  await expect(view.locator("#order-41-payment-proof-66")).toHaveCount(0);
  await expect(view.locator("#order-41-payment-proof-88")).toHaveCount(0);
  await expect(view.getByText(/Файл #|Чек отправлен/)).toHaveCount(0);
});

for (const width of [1280, 393]) test(`C01-A seller shipment control and information view at ${width}px`, async ({ page, baseURL }) => {
  await page.setViewportSize({ width, height: 900 });
  const state = await setupMobileAccount(page, baseURL);
  const order = orderFixture(41, "ASSEMBLING", 1);
  order.product.sellerId = 1;
  state.sellerOrders = [order, { ...order, orderId: 42, actualStatus: "BOOKED" }];
  const item = detail(41, "ASSEMBLING");
  Object.assign(item, { sellerId: 1, buyerId: 10 });
  let cases = [item], reads = 0, terms = 0, posts = 0;
  await page.route("**/order/*/cases", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    reads++;
    expect(new URL(route.request().url()).pathname).toBe("/order/41/cases");
    return fulfillJson(route, cases);
  });
  await page.route("**/order/*/terms-history", route => { if (route.request().method() !== "OPTIONS") terms++; return fulfillJson(route, []); });
  await page.route("**/order/41/ON_THE_WAY?*", route => { if (route.request().method() === "POST") posts++; return fulfillJson(route, 41); });
  await page.goto("/dashboard/sales");
  await expect(page.getByRole("button", { name: "Подробнее о заказе №41", exact: true }).first()).toBeVisible();
  expect([reads, terms]).toEqual([0, 0]);
  const view = page.getByTestId("orders-list");
  await view.getByRole("button", { name: "Отправить товар", exact: true }).first().click();
  const shipping = page.getByRole("dialog");
  await shipping.getByLabel("Ссылка для отслеживания").fill("https://example.test/track/41");
  await shipping.getByRole("button", { name: "Отправить товар", exact: true }).click();
  await expect.poll(() => reads).toBe(1);
  await expect(shipping.getByText(/Не удалось отправить|Ошибка отправки|открыто обращение/).first()).toBeVisible();
  expect(posts).toBe(0);
  await shipping.getByRole("button", { name: "Закрыть окно отправки товара" }).click();
  await view.getByRole("button", { name: "Запрос отмены открыт" }).first().click();
  const caseView = page.getByRole("dialog");
  await expect(caseView.getByText("Обращение открыто", { exact: true })).toBeVisible();
  await expect(caseView.getByLabel("Причина отмены")).toHaveCount(0);
  await expect(caseView.getByRole("button", { name: "Отменить заказ" })).toHaveCount(0);
  cases = [{ ...item, orderCase: { ...item.orderCase, state: "RESOLVED", outcome: "REJECTED", resolutionComment: "Отклонено", resolvedAt: "2026-10-02T10:00:00Z", version: 1 } }];
  await caseView.getByRole("button", { name: "Обновить обращение" }).click();
  await expect(caseView.getByText("Комментарий решения: Отклонено")).toBeVisible();
  expect(posts).toBe(0);
  expect(terms).toBe(0);
});

for (const width of [1280, 393]) test(`C01-A buyer return history and open case at ${width}px`, async ({ page, baseURL }) => {
  await page.setViewportSize({ width, height: 900 });
  const state = await setupMobileAccount(page, baseURL);
  const order = { ...orderFixture(41, "AWAITING_PAYMENT", 1), termsVersion: 2, images: [55, 66], paymentProofImageId: null };
  state.customerOrders = [order, orderFixture(42, "BOOKED", 2)];
  const events = [
    { id: 1, actor_id: 1, kind: "PAYMENT_SUBMITTED", payload: '{"expectedVersion":0,"imageId":66}' },
    { id: 2, actor_id: 10, kind: "PAYMENT_RETURNED", payload: '{"request":{"expectedVersion":1,"reason":"Нечёткий чек"},"imageId":66,"confirmedPaidAmount":"1000.00"}' },
  ];
  let caseRows: OrderCaseDetail[] = [], termsReads = 0, caseReads = 0, posts = 0;
  const imageReads: string[] = [];
  await page.route("**/order/*/cases", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    caseReads++;
    expect(new URL(route.request().url()).pathname).toBe("/order/41/cases");
    return fulfillJson(route, caseRows);
  });
  await page.route("**/order/*/terms-history", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    termsReads++;
    expect(new URL(route.request().url()).pathname).toBe("/order/41/terms-history");
    return fulfillJson(route, events);
  });
  page.on("request", request => {
    const url = new URL(request.url());
    if (request.method() === "POST" && url.pathname.startsWith("/order/")) posts++;
    if (request.method() === "GET" && url.pathname === "/images") imageReads.push(url.searchParams.getAll("ids").join(","));
  });
  await page.goto("/dashboard/purchase");
  await expect(page.getByRole("button", { name: "Подробнее о заказе №41", exact: true }).first()).toBeVisible();
  expect([termsReads, caseReads]).toEqual([0, 0]);
  await open(page, 41);
  const details = dialog(page);
  await expect(details.getByTestId("payment-return-notice").getByText("Причина возврата чека: Нечёткий чек")).toBeVisible();
  await expect(details.getByText("Если вы уже перевели деньги, повторно оплачивать заказ не нужно. Загрузите корректное подтверждение оплаты")).toBeVisible();
  await expect(details.getByRole("button", { name: "Загрузить новый чек" })).toBeEnabled();
  await expect(details.getByTestId("payment-proof")).toHaveCount(1);
  await expect.poll(() => imageReads).toEqual(expect.arrayContaining(["55", "66"]));
  expect(imageReads).not.toContain("55,66");
  expect([termsReads, caseReads]).toEqual([1, 1]);
  await close(page);
  const view = page.getByTestId("orders-list");
  await expect(view.getByRole("button", { name: "Загрузить новый чек" }).first()).toBeVisible();
  events.push({ id: 3, actor_id: 1, kind: "PAYMENT_SUBMITTED", payload: '{"expectedVersion":2,"imageId":77}' },
    { id: 4, actor_id: 10, kind: "PAYMENT_APPROVED", payload: '{"request":{"expectedVersion":3},"imageId":77,"confirmedPaidAmount":"4500.00"}' });
  Object.assign(order, { termsVersion: 4, actualStatus: "ASSEMBLING", paymentProofImageId: 77, images: [55, 66, 77] });
  caseRows = [detail(41, "ASSEMBLING")];
  await page.reload();
  await open(page, 41);
  await expect(details.getByTestId("order-case-card").getByText("Обращение открыто", { exact: true })).toBeVisible();
  await details.getByRole("button", { name: /^Подтверждения оплаты/ }).click();
  await details.getByRole("button", { name: "История чеков (1)" }).click();
  await expect(details.locator("#order-41-payment-proof-66").locator("..").getByText("Чек возвращён", { exact: true })).toBeVisible();
  await expect(details.locator("#order-41-payment-proof-77").locator("..").getByText("Чек принят", { exact: true })).toBeVisible();
  await expect(details.getByTestId("payment-proof")).toHaveCount(2);
  await expect(details.getByTestId("payment-return-notice")).toHaveCount(0);
  await close(page);
  await view.getByRole("button", { name: "Запрос отмены открыт" }).first().click();
  const info = page.getByRole("dialog");
  await expect(info.getByTestId("order-case-card")).toBeVisible();
  await expect(info.getByLabel("Причина отмены")).toHaveCount(0);
  await expect(info.getByRole("button", { name: "Отправить запрос на отмену" })).toHaveCount(0);
  expect(posts).toBe(0);
});

for (const conflict of [false, true]) test(`C01-A shipment ${conflict ? "server conflict after preflight" : "failed necessary GET"}`, async ({ page, baseURL }) => {
  const state = await setupMobileAccount(page, baseURL);
  const order = orderFixture(41, "ASSEMBLING", 1);
  order.product.sellerId = 1;
  state.sellerOrders = [order];
  const item = detail(41, "ASSEMBLING");
  Object.assign(item, { sellerId: 1, buyerId: 10 });
  let reads = 0, posts = 0;
  await page.route("**/order/41/cases", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    reads++;
    return conflict ? fulfillJson(route, posts ? [item] : []) : fulfillJson(route, {}, 503);
  });
  await page.route("**/order/41/ON_THE_WAY?*", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    posts++;
    return fulfillJson(route, { code: "ORDER_CASE_ALREADY_OPEN", message: "Открыто обращение" }, 409);
  });
  await page.goto("/dashboard/sales");
  await page.getByRole("button", { name: "Отправить товар", exact: true }).first().click();
  const shipping = page.getByRole("dialog");
  await shipping.getByLabel("Ссылка для отслеживания").fill("https://example.test/track/41");
  await shipping.getByRole("button", { name: "Отправить товар", exact: true }).click();
  await expect(shipping.getByText(/Не удалось отправить данные о доставке/)).toBeVisible();
  await expect.poll(() => reads).toBe(conflict ? 2 : 1);
  expect(posts).toBe(conflict ? 1 : 0);
  if (conflict) {
    await expect(shipping.getByRole("button", { name: "Отправить товар", exact: true })).toBeDisabled();
    await shipping.getByRole("button", { name: "Закрыть окно отправки товара" }).click();
    await expect(page.getByRole("button", { name: "Запрос отмены открыт" }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Отправить товар", exact: true })).toHaveCount(0);
  }
});

test("C01-A unavailable terms history preserves known proof and reclassifies after retry", async ({ page, baseURL }) => {
  const state = await setupMobileAccount(page, baseURL);
  state.customerOrders = [{ ...orderFixture(41, "AWAITING_PAYMENT_APPROVAL", 1), termsVersion: 3,
    images: [55, 66, 77], paymentProofImageId: 77 } as ReturnType<typeof orderFixture>];
  const events = [
    { id: 1, actor_id: 1, kind: "PAYMENT_SUBMITTED", payload: '{"expectedVersion":0,"imageId":66}' },
    { id: 2, actor_id: 10, kind: "PAYMENT_RETURNED", payload: '{"request":{"expectedVersion":1,"reason":"Нечёткий чек"},"imageId":66,"confirmedPaidAmount":"1000.00"}' },
    { id: 3, actor_id: 1, kind: "PAYMENT_SUBMITTED", payload: '{"expectedVersion":2,"imageId":77}' },
  ];
  let reads = 0;
  await page.route("**/order/41/terms-history", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    return ++reads === 1 ? fulfillJson(route, {}, 503) : fulfillJson(route, events);
  });
  await page.goto("/dashboard/purchase");
  await open(page, 41);
  const details = dialog(page);
  await expect(details.getByTestId("payment-proof")).toHaveCount(1);
  await expect(details.getByText("На проверке (окончательная оплата)")).toBeVisible();
  await expect(details.getByText("Чек возвращён", { exact: true })).toHaveCount(0);
  await details.getByTestId("order-terms-feedback").getByRole("button", { name: "Повторить", exact: true }).click();
  await expect(details.getByTestId("payment-proof")).toHaveCount(2);
  await details.getByRole("button", { name: "История чеков (1)" }).click();
  await expect(details.locator("#order-41-payment-proof-66").locator("..").getByText("Чек возвращён", { exact: true })).toBeVisible();
  await expect(details.getByText("Причина возврата: Нечёткий чек", { exact: true })).toBeVisible();
  await expect(details.getByTestId("payment-return-notice")).toHaveCount(0);
  expect(reads).toBe(2);
});

for (const role of ["purchase", "sales"] as const) test(`${role}: cases load only in details, OPEN ignores status, resolved/LEGACY/unknown kind and Telegram are safe`, async ({ page, baseURL }) => {
  await page.setViewportSize({ width: role === "purchase" ? 393 : 1280, height: 900 });
  const state = await setupMobileAccount(page, baseURL);
  state[role === "purchase" ? "customerOrders" : "sellerOrders"] = Array.from({ length: 10 }, (_, index) => orderFixture(index + 1, "AWAITING_PAYMENT", index + 1));
  if (role === "sales") state.sellerOrders.forEach(order => {
    order.product.sellerId = 1;
    order.userInfo.login = "buyer";
  });
  let reads = 0;
  await page.route("**/order/*/cases", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    reads++; expect(route.request().headers().authorization).toMatch(/^Bearer /);
    const previousCase = detail();
    if (role === "sales") Object.assign(previousCase, { buyerId: 10, sellerId: 1, orderCase: { ...previousCase.orderCase, openedBy: 1 } });
    return fulfillJson(route, [
      { ...previousCase, orderCase: { ...previousCase.orderCase, id: 11, createdAt: "2026-10-03T10:00:00Z" } },
      { ...previousCase, orderCase: { ...previousCase.orderCase, state: "RESOLVED", outcome: "REJECTED", resolutionComment: "Отмена отклонена", resolvedAt: "2026-10-02T10:00:00Z", telegramUrl: "https://t.me/order_discussion" } },
      { ...previousCase, orderCase: { id: 12, state: "RESOLVED", kind: "NEW_KIND", openedBy: 777, outcome: "LEGACY", telegramUrl: "https://t.me.evil.invalid/fake" } },
    ]);
  });
  await page.goto(`/dashboard/${role}`);
  await expect(page.getByRole("button", { name: "Подробнее о заказе №10", exact: true }).first()).toBeVisible(); expect(reads).toBe(0);
  await open(page);
  const cases = page.getByTestId("order-cases");
  await expect(cases.getByTestId("order-case-card")).toHaveCount(3);
  await expect(cases.getByText("Обращение открыто", { exact: true })).toBeVisible();
  await expect(cases.getByText("Ссылка на обсуждение пока не указана")).toHaveCount(0);
  await cases.getByRole("button", { name: "Закрытые обращения (2)" }).click();
  await expect(cases.getByText("Автор: seller", { exact: true })).toHaveCount(2);
  await expect(cases.getByText("Автор: Участник", { exact: true })).toBeVisible();
  await expect(cases.getByText("Решение: Решение по историческому спору", { exact: true })).toBeVisible();
  await expect(cases.getByText(/Обращение неизвестного типа/)).toBeVisible();
  await expect(cases.getByText("Комментарий решения: Отмена отклонена", { exact: true })).toBeVisible();
  await expect(cases.getByRole("link", { name: "Обсуждение в Telegram" })).toHaveAttribute("href", "https://t.me/order_discussion");
  await expect(cases.getByRole("link")).toHaveCount(1); expect(reads).toBe(1);
  await close(page); await open(page); await expect(cases.getByTestId("order-case-card")).toHaveCount(3); expect(reads).toBe(2);
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" }); window.dispatchEvent(new Event("visibilitychange"));
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" }); window.dispatchEvent(new Event("visibilitychange"));
  });
  await expect.poll(() => reads).toBe(3);
  await expectNoOverflow(page);
});

for (const status of [403, 500]) test(`cases ${status} stays an error, preserves details/images, and recovers through retry and reopen`, async ({ page, baseURL }) => {
  const state = await setupMobileAccount(page, baseURL);
  state.customerOrders = [{ ...orderFixture(1, "AWAITING_PAYMENT", 1), images: [55] }];
  let responseStatus = status;
  let cases: OrderCaseDetail[] = [];
  await page.route("**/order/1/cases", route => fulfillJson(route, responseStatus === 200 ? cases : { message: "История недоступна" }, responseStatus));
  await page.goto("/dashboard/purchase"); await open(page);
  const section = page.getByTestId("order-cases");
  await expect(dialog(page).getByText(status === 403 ? "Доступ запрещён" : "Ошибка сервера", { exact: true })).toBeVisible();
  await expect(section.getByText("Обращений пока нет.", { exact: true })).toHaveCount(0);
  await dialog(page).getByRole("button", { name: /^Дополнительные вложения/ }).click();
  await expect(page.getByTestId("order-images").getByRole("img").first()).toBeVisible();
  await expect(dialog(page).getByText("Контакты продавца", { exact: true })).toBeVisible();
  await expect(dialog(page).getByText(/Подтверждение оплаты не приложено/)).toHaveCount(0);
  responseStatus = 200; await dialog(page).getByRole("button", { name: "Повторить", exact: true }).click();
  await dialog(page).getByRole("button", { name: /^Обращения Нет открытых/ }).click();
  await expect(section.getByText("Обращений пока нет.", { exact: true })).toBeVisible();
  await close(page); cases = [detail()]; await open(page);
  await expect(section.getByText("Обращение открыто", { exact: true })).toBeVisible();
});

test("closing a pending history, selecting another order and reopening cannot display its late response", async ({ page, baseURL }) => {
  const state = await setupMobileAccount(page, baseURL); state.customerOrders = [orderFixture(1, "AWAITING_PAYMENT", 1), orderFixture(2, "AWAITING_PAYMENT", 2)];
  let release!: () => void, started = false, finished = false, first = true;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/order/*/cases", async route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    const id = Number(new URL(route.request().url()).pathname.split("/")[2]);
    if (id === 1 && first) { first = false; started = true; await gate; await fulfillJson(route, [detail(1, "AWAITING_PAYMENT", "Поздний секрет заказа 1")]).catch(() => {}); finished = true; }
    else await fulfillJson(route, [detail(id, "AWAITING_PAYMENT", id === 2 ? "Обращение заказа 2" : "Свежая история заказа 1")]);
  });
  await page.goto("/dashboard/purchase"); await open(page);
  await expect.poll(() => started).toBe(true); await expect(page.getByTestId("order-cases").getByRole("progressbar")).toBeVisible();
  await page.keyboard.press("Escape"); await expect(dialog(page)).toBeHidden(); await open(page, 2);
  await expect(dialog(page).getByText("Причина: Обращение заказа 2", { exact: true })).toBeVisible();
  release(); await expect.poll(() => finished).toBe(true);
  await expect(dialog(page).getByText(/Поздний секрет/)).toHaveCount(0);
  await close(page); await open(page);
  await expect(dialog(page).getByText("Причина: Свежая история заказа 1", { exact: true })).toBeVisible();
});

for (const inside of [true, false]) test(`known payment proof is selected by ID, inside orderImages=${inside}, and remains associated with a case`, async ({ page, baseURL }) => {
  const state = await setupMobileAccount(page, baseURL);
  state.customerOrders = [{ ...orderFixture(1, "AWAITING_PAYMENT", 1), images: inside ? [55, 66, 66, 77] : [55, 77], paymentProofImageId: 66 } as ReturnType<typeof orderFixture>];
  const item = { ...detail(), paymentProofImageId: 66, orderImages: inside ? [88, 55, 66, 77] : [88, 55, 77], caseImages: [99, 99, 66] };
  await page.route("**/order/1/cases", route => fulfillJson(route, [item]));
  const reads: string[] = [];
  const imageData = (id: number) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"><text>${id}</text></svg>`).toString("base64");
  await page.route("**/images?ids=*", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    const ids = new URL(route.request().url()).searchParams.getAll("ids").join(","); reads.push(ids);
    return fulfillJson(route, ids.split(",").reverse().map(id => ({ fileName: "arbitrary.png", contentType: "image/svg+xml", imageData: imageData(Number(id)) })));
  });
  await page.goto("/dashboard/purchase"); await open(page);
  await expect(page.getByTestId("order-case-card")).toHaveCount(1);
  await expect(page.getByTestId("order-images")).toHaveCount(1);
  const proofLink = page.getByTestId("order-case-card").getByRole("link", { name: "Посмотреть подтверждение оплаты", exact: true });
  await expect(proofLink).toHaveAttribute("href", "#order-1-payment-proof-66");
  expect((await proofLink.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await proofLink.click();
  await expect(page.getByTestId("payment-proof").getByRole("img").first()).toHaveAttribute("src", `data:image/svg+xml;base64,${imageData(66)}`);
  await expect(page.getByTestId("case-images").getByRole("img").first()).toBeVisible();
  expect(reads).toContain("55,77,88"); expect(reads).toContain("66"); expect(reads).toContain("99");
});

for (const proof of [undefined, null, 0]) test(`proof=${proof} and empty history never imply missing payment; neutral files remain available`, async ({ page, baseURL }) => {
  const state = await setupMobileAccount(page, baseURL);
  state.customerOrders = [{ ...orderFixture(1, "AWAITING_PAYMENT", 1), images: [55], paymentProofImageId: proof } as ReturnType<typeof orderFixture>];
  await page.route("**/order/1/cases", route => fulfillJson(route, []));
  await page.goto("/dashboard/purchase"); await open(page);
  await dialog(page).getByRole("button", { name: /^Обращения Нет открытых/ }).click();
  await dialog(page).getByRole("button", { name: /^Дополнительные вложения/ }).click();
  await expect(page.getByTestId("order-cases").getByText("Обращений пока нет.", { exact: true })).toBeVisible();
  await expect(page.getByTestId("order-images").getByRole("img").first()).toBeVisible();
  await expect(page.getByTestId("payment-proof")).toHaveCount(0);
  await expect(dialog(page).getByText(/Подтверждение оплаты не приложено/)).toHaveCount(0);
});

for (const historyStatus of [200, 500]) test(`registered proof before first-case history works independently of cases status ${historyStatus}`, async ({ page, baseURL }) => {
  const state = await setupMobileAccount(page, baseURL);
  state.customerOrders = [{ ...orderFixture(1, "AWAITING_PAYMENT", 1), images: [55, 66], paymentProofImageId: 66 } as ReturnType<typeof orderFixture>];
  const groups: string[] = [];
  page.on("request", request => {
    const url = new URL(request.url());
    if (request.method() === "GET" && url.pathname === "/images") groups.push(url.searchParams.getAll("ids").join(","));
  });
  await page.route("**/order/1/cases", route => fulfillJson(route, historyStatus === 200 ? [] : { message: "Unavailable" }, historyStatus));
  await page.goto("/dashboard/purchase"); await open(page);
  if (historyStatus === 200) await dialog(page).getByRole("button", { name: /^Обращения Нет открытых/ }).click();
  await dialog(page).getByRole("button", { name: /^Подтверждения оплаты/ }).click();
  await dialog(page).getByRole("button", { name: /^Дополнительные вложения/ }).click();
  await expect(dialog(page).getByText(historyStatus === 200 ? "Обращений пока нет." : "Ошибка сервера", { exact: true })).toBeVisible();
  await expect(page.getByTestId("payment-proof").getByRole("img").first()).toBeVisible();
  await expect(page.getByTestId("order-images").getByRole("img").first()).toBeVisible();
  expect(groups).toContain("55"); expect(groups).toContain("66"); expect(groups).not.toContain("55,66");
  await expect(dialog(page).getByText(/Подтверждение оплаты не приложено/)).toHaveCount(0);
});

test("appeal evidence remains case images when the order has no registered proof", async ({ page, baseURL }) => {
  const state = await setupMobileAccount(page, baseURL); state.customerOrders = [orderFixture(1, "CANCELLED", 1)];
  const item = detail(1, "CANCELLED"); item.orderCase = { ...item.orderCase, kind: "PAYMENT_APPEAL", state: "RESOLVED", outcome: "BUYER" }; item.paymentProofImageId = null; item.caseImages = [99];
  await page.route("**/order/1/cases", route => fulfillJson(route, [item]));
  await page.goto("/dashboard/purchase"); await open(page);
  await dialog(page).getByRole("button", { name: /^Обращения Нет открытых/ }).click();
  await expect(page.getByTestId("case-images").getByRole("img").first()).toBeVisible();
  await expect(page.getByTestId("payment-proof")).toHaveCount(0);
});

for (const failure of [false, true]) test(`fresh case status refreshes the existing list and guards stale actions through close, list failure=${failure}`, async ({ page, baseURL }) => {
  const state = await setupMobileAccount(page, baseURL); state.customerOrders = [buyerOrderFixture(1, "BOOKED", 1)];
  let listReads = 0;
  page.on("request", request => { if (request.method() === "GET" && new URL(request.url()).pathname === "/order/customer") listReads++; });
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/order/1/cases", route => {
    state.customerOrders[0].actualStatus = "DISPUTED"; state.ordersGate = gate;
    if (failure) state.ordersStatus = 500;
    return fulfillJson(route, [detail(1, "DISPUTED")]);
  });
  await page.goto("/dashboard/purchase"); await open(page);
  await expect(page.getByTestId("order-cases").getByText("Обращение открыто", { exact: true })).toBeVisible();
  await expect.poll(() => listReads).toBe(2);
  await close(page);
  await expect(page.getByRole("button", { name: "Отменить", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Запрос отмены открыт", exact: true }).first()).toBeEnabled();
  release();
  if (failure) {
    await expect(page.getByText("Не удалось обновить заказы. Действия недоступны до успешной загрузки.", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Отменить", exact: true })).toHaveCount(0);
    state.ordersStatus = 200;
    await page.getByRole("button", { name: "Обновить заказ", exact: true }).click();
  }
  await expect(page.getByRole("button", { name: "Отменить", exact: true })).toHaveCount(0);
  await expect(page.getByText("Действия недоступны до сверки статуса заказа с обращениями.", { exact: true })).toHaveCount(0);
});

test("a foreign order in cases is rejected without rendering its comments or image IDs", async ({ page, baseURL }) => {
  const state = await setupMobileAccount(page, baseURL); state.customerOrders = [buyerOrderFixture(1, "BOOKED", 1)];
  await page.route("**/order/1/cases", route => fulfillJson(route, [{ ...detail(2, "BOOKED", "Чужое обращение"), caseImages: [888] }]));
  await page.goto("/dashboard/purchase"); await open(page);
  await expect(dialog(page).getByText("Некорректный ответ истории обращений заказа", { exact: true })).toBeVisible();
  await expect(dialog(page).getByText(/Чужое обращение/)).toHaveCount(0);
  await expect(page.getByTestId("case-images")).toHaveCount(0);
});

test("a successful but inconsistent list read keeps actions locked without an automatic GET loop and recovers on reopen", async ({ page, baseURL }) => {
  const state = await setupMobileAccount(page, baseURL); state.customerOrders = [buyerOrderFixture(1, "BOOKED", 1)];
  let caseStatus: OrderStatus = "DISPUTED", listReads = 0, omitStatus = false;
  page.on("request", request => { if (request.method() === "GET" && new URL(request.url()).pathname === "/order/customer") listReads++; });
  await page.route("**/order/1/cases", route => fulfillJson(route, [{ ...detail(1, caseStatus), orderStatus: omitStatus ? undefined : caseStatus }]));
  await page.goto("/dashboard/purchase"); await open(page);
  await expect(dialog(page).getByText("Статусы заказа и обращений расходятся. Повторите обновление или откройте детали заново.", { exact: true })).toBeVisible();
  expect(listReads).toBe(2);
  await close(page);
  await expect(page.getByRole("button", { name: "Отменить", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Запрос отмены открыт", exact: true }).first()).toBeEnabled();
  expect(listReads).toBe(2);
  // Optional-поле старого ответа не подтверждает исчезновение уже замеченного расхождения.
  omitStatus = true; await open(page);
  await expect(page.getByTestId("order-cases").getByText("Обращение открыто", { exact: true })).toBeVisible();
  await close(page);
  await expect(page.getByRole("button", { name: "Отменить", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Запрос отмены открыт", exact: true }).first()).toBeEnabled();
  expect(listReads).toBe(2);
  omitStatus = false; caseStatus = "BOOKED"; await open(page);
  await expect(page.getByTestId("order-cases").getByText("Обращение открыто", { exact: true })).toBeVisible();
  await close(page);
  await expect(page.getByRole("button", { name: "Запрос отмены открыт", exact: true }).first()).toBeEnabled();
  await expect(page.getByRole("button", { name: "Отменить", exact: true })).toHaveCount(0);
  expect(listReads).toBe(2);
});

test("logout/login while cases are pending cannot disclose the previous account history", async ({ page, baseURL }) => {
  const state = await setupMobileAccount(page, baseURL); state.customerOrders = [buyerOrderFixture(1, "BOOKED", 1)];
  let owner = 1, started = false, completed = false, release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/order/1/cases", async route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    if (owner === 1) { started = true; await gate; await fulfillJson(route, [detail(1, "BOOKED", "Секрет аккаунта A")]).catch(() => {}); completed = true; }
    else await fulfillJson(route, [detail(1, "BOOKED", "История аккаунта B")]);
  });
  await page.route("**/auth/login", route => {
    if (route.request().method() !== "OPTIONS") owner = 2;
    return fulfillJson(route, { access_token: "account-B", refresh_token: "refresh-B" });
  });
  await page.goto("/dashboard/purchase"); await open(page); await expect.poll(() => started).toBe(true);
  await page.getByRole("button", { name: "Выход", exact: true, includeHidden: true }).evaluate(button => (button as HTMLButtonElement).click());
  await expect(page).toHaveURL(/\/auth\/login/);
  await page.getByLabel(/^Email/).fill("b@example.test"); await page.getByLabel(/^Пароль/).fill("password");
  await page.getByRole("button", { name: "Войти", exact: true }).click();
  await openPurchasesAfterLogin(page);
  await open(page);
  await expect(dialog(page).getByText("Причина: История аккаунта B", { exact: true })).toBeVisible();
  release(); await expect.poll(() => completed).toBe(true);
  await expect(dialog(page).getByText(/Секрет аккаунта A/)).toHaveCount(0);
});
