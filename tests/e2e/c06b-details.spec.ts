import { expect, test, type Page } from "@playwright/test";
import { adminOrderFixture, setupAdmin } from "./helpers/admin";
import { orderCaseDetailFixture } from "./helpers/backendContracts";
import { buyerOrderFixture, expectNoOverflow, fulfillJson, openPurchasesAfterLogin, orderFixture, recordCancellation, setupMobileAccount } from "./helpers/mobileAccount";
import { orderCalculation } from "./helpers/orderCalculation";
import { deliveryFixture, openSeller } from "./helpers/deliveryTerms";

function file(id: number) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="420" viewBox="0 0 320 420"><rect width="320" height="420" fill="#e9eef0"/><rect x="22" y="18" width="276" height="384" rx="8" fill="white"/><text x="38" y="55" font-family="Arial" font-weight="bold" font-size="20" fill="#243841">${id === 93 ? "Заказ и доставка" : "Документ заказа"}</text><path d="M38 81H282 M38 161H282 M38 241H282" stroke="#b6c4ca"/><text x="38" y="110" font-family="Arial" font-size="13" fill="#455a64">Файл №${id} · 12.12.2026</text><text x="38" y="200" font-family="Arial" font-size="25" font-weight="bold" fill="#243841">4 500,00 ₽</text><text x="38" y="271" font-family="Arial" font-size="13" fill="#455a64">Получатель: тестовый продавец</text><text x="38" y="297" font-family="Arial" font-size="13" fill="#455a64">Назначение: заказ фигурки</text><rect x="38" y="337" width="244" height="36" rx="4" fill="#e5f4e7"/><text x="50" y="359" font-family="Arial" font-size="13" fill="#286a35">Синтетический документ</text></svg>`;
  return { fileName: `fixture-${id}.svg`, contentType: "image/svg+xml", imageData: Buffer.from(svg).toString("base64") };
}

async function mockFiles(page: Page) {
  const reads: string[] = [];
  await page.route("**/images?ids=*", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    const ids = new URL(route.request().url()).searchParams.getAll("ids").flatMap(value => value.split(",")).map(Number);
    reads.push(ids.join(","));
    return fulfillJson(route, ids.map(file));
  });
  return reads;
}

async function mockProductImage(page: Page) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256"><defs><linearGradient id="b" x2="1" y2="1"><stop stop-color="#e4ebe9"/><stop offset="1" stop-color="#a9b9b8"/></linearGradient><linearGradient id="d" x2="0.8" y2="1"><stop stop-color="#557e72"/><stop offset="1" stop-color="#163e39"/></linearGradient></defs><rect width="256" height="256" fill="url(#b)"/><ellipse cx="128" cy="221" rx="85" ry="13" fill="#435956" opacity=".28"/><path d="M56 202h144l-10 21H66z" fill="#292f32"/><ellipse cx="128" cy="201" rx="73" ry="19" fill="#485052"/><path d="M110 188c-37-22-47-58-20-83l-35-42 45 14-9-45 43 48 23-26 7 28 35 14-7 12-36 12c-10 10-13 25-2 37 25 25 43 12 55-4-1 35-30 52-63 42z" fill="url(#d)" stroke="#294b47" stroke-width="3"/><path d="M101 155 32 102l26 73 41-15M139 144l72-87-22 104-38-9" fill="#36655d" stroke="#294b47" stroke-width="3"/><path d="M132 89l-16-18 25 10 18-21-6 28" fill="#a18c60"/><circle cx="164" cy="96" r="4" fill="#f2cf66"/><path d="M119 126l-12 9 10 7-5 10 13 8-7 11 15 8" fill="none" stroke="#8ba89b" stroke-width="3"/><path d="M111 185l-22 18m48-14 17 12" stroke="#163e39" stroke-width="8" stroke-linecap="round"/></svg>`;
  const source = `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
  await page.route("**/images/metadata?ids=*", route => fulfillJson(route, [{ id: 777, thumbnailUrl: source, mediumUrl: source, originalUrl: source, width: 256, height: 256, contentType: "image/svg+xml" }]));
}

for (const role of ["purchase", "sales"] as const) for (const width of [1280, 393]) {
  test(`C06-B ${role} ${width}: compact detail, private reads, attachments and restored focus`, async ({ page, baseURL }, testInfo) => {
    const state = await setupMobileAccount(page, baseURL);
    const buyer = role === "purchase";
    await page.setViewportSize({ width, height: width === 393 ? 727 : 900 });
    const order = Object.assign(orderFixture(41, buyer ? "ON_THE_WAY" : "BOOKED", 12), {
      deliveryCarrier: "YANDEX", deliveryAddress: "Москва, Ленинградский проспект, дом 66, корпус 2, пункт выдачи заказов у входа со двора",
      termsVersion: 1, images: [91, 92], deliveryUrl: buyer ? "https://example.test/track/41" : "",
      canCancel: !buyer, hasConfirmedPayment: buyer, paymentProofImageId: buyer ? 93 : null,
      calculation: buyer ? orderCalculation({ confirmedPaidAmount: "4500.00", remainingAmount: "0.00" }) : orderCalculation({ confirmedPaidAmount: "0.00", remainingAmount: "4500.00" }),
    });
    order.product.name = "Коллекционная фигурка дракона «Страж северных гор» — лимитированное издание";
    order.product.imageId = 777;
    order.userInfo.login = buyer ? "miniature-workshop" : "collector-alex";
    state[buyer ? "customerOrders" : "sellerOrders"] = [order, ...Array.from({ length: 20 }, (_, i) => orderFixture(100 + i, "COMPLETED", i + 1))];
    const reads = await mockFiles(page);
    await mockProductImage(page);
    const historyReads: string[] = [];
    page.on("request", request => { if (request.method() === "GET" && /\/order\/\d+\/(cases|terms-history)$/.test(new URL(request.url()).pathname)) historyReads.push(new URL(request.url()).pathname); });
    await page.goto(`/dashboard/${role}`);
    const trigger = page.getByRole("button", { name: "Подробнее о заказе №41", exact: true });
    await expect(trigger).toBeVisible();
    expect(historyReads).toEqual([]);
    const started = Date.now();
    await trigger.click();
    const dialog = page.getByRole("dialog", { name: "Детали заказа №41" });
    await expect(dialog.getByTestId("order-payment-breakdown")).toContainText("4 500,00 ₽");
    const attachments = dialog.getByTestId("order-images");
    await expect(attachments.locator("img")).toHaveCount(2);
    await expect.poll(() => historyReads.sort()).toEqual(["/order/41/cases", "/order/41/terms-history"]);
    console.log(`C06-B control ${role} ${width}: ${Date.now() - started} ms to details, histories and images; ${historyReads.join(", ")}`);
    await expectNoOverflow(page);
    await expect.poll(() => dialog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    expect((await dialog.getByRole("button", { name: "Закрыть детали заказа" }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await expect(dialog.getByRole("button", { name: `Открыть фото товара: ${order.product.name}` })).toBeVisible();
    await expect(dialog.getByRole("button", { name: buyer ? "Подтвердить получение" : "Подтвердить заказ", exact: true })).toBeEnabled();
    if (buyer) {
      await expect(dialog.getByRole("button", { name: "Запросить отмену", exact: true })).toBeEnabled();
      await expect(dialog.getByRole("button", { name: "Открыть спор", exact: true })).toBeEnabled();
      await expect(dialog.getByText("Полностью оплачено", { exact: true })).toBeVisible();
    }
    await expect(dialog.getByRole("button", { name: /^Дополнительные вложения/ })).toHaveAttribute("aria-expanded", "false");
    await page.screenshot({ path: testInfo.outputPath(`${role}-${width}.png`) });
    if (buyer && width === 1280) {
      await dialog.getByRole("button", { name: "Запросить отмену", exact: true }).click();
      const request = page.getByRole("dialog").filter({ has: page.getByLabel("Причина отмены") });
      await expect(request).toHaveCount(1);
      await expect(request.getByRole("button", { name: "Отправить запрос на отмену" })).toBeVisible();
      await request.getByRole("button", { name: "Закрыть окно отмены заказа" }).click();
      await expect(dialog).toBeVisible();
    }
    if (buyer && width === 393) {
      await dialog.getByRole("button", { name: "История заказа", exact: true }).scrollIntoViewIfNeeded();
      await page.screenshot({ path: testInfo.outputPath("purchase-393-lower.png") });
    }
    if (!buyer && width === 1280) {
      await dialog.getByRole("button", { name: "Изменить условия доставки" }).click();
      await dialog.getByLabel("Причина изменения").fill("Уточнён адрес пункта выдачи заказа");
      await dialog.getByRole("button", { name: "История условий доставки" }).click();
      await expect(dialog.getByText("Изменений доставки пока нет")).toBeVisible();
      await dialog.getByRole("button", { name: "История условий доставки" }).click();
      await expect(dialog.getByLabel("Причина изменения")).toHaveValue("Уточнён адрес пункта выдачи заказа");
      await dialog.getByLabel("Причина изменения").scrollIntoViewIfNeeded();
      await page.screenshot({ path: testInfo.outputPath("delivery-editor.png") });
    }
    await dialog.getByRole("button", { name: /^Дополнительные вложения/ }).click();
    const tile = attachments.getByRole("button").first();
    const bounds = (await tile.boundingBox())!;
    expect(bounds.width).toBeGreaterThanOrEqual(80);
    expect(bounds.width).toBeLessThanOrEqual(120);
    await tile.focus(); await page.keyboard.press("Enter");
    const viewer = page.getByRole("dialog", { name: "Полноэкранный просмотр — Дополнительные вложения" });
    await expect(viewer).toBeVisible();
    expect((await viewer.getByRole("button", { name: "Закрыть полноэкранную галерею" }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await expect(viewer.getByText("1 / 2", { exact: true })).toBeVisible();
    await page.keyboard.press("ArrowRight");
    await expect(viewer.getByText("2 / 2", { exact: true })).toBeVisible();
    if (buyer && width === 1280) await page.screenshot({ path: testInfo.outputPath("attachment-viewer.png") });
    await page.keyboard.press("Escape");
    await expect(viewer).toBeHidden();
    await expect(tile).toBeFocused();
    if (!buyer && width === 1280) await expect(dialog.getByLabel("Причина изменения")).toHaveValue("Уточнён адрес пункта выдачи заказа");
    expect(reads.sort()).toEqual(buyer ? ["91,92", "93"] : ["91,92"]);
    await dialog.getByRole("button", { name: "Закрыть детали заказа" }).click();
    await expect(trigger).toBeFocused();
    expect(historyReads.sort()).toEqual(buyer && width === 1280
      ? ["/order/41/cases", "/order/41/cases", "/order/41/terms-history"]
      : ["/order/41/cases", "/order/41/terms-history"]);
  });
}

test("C06-B payment history link reopens historical proof and leaves returned reason visible", async ({ page, baseURL }, testInfo) => {
  const state = await setupMobileAccount(page, baseURL);
  await page.setViewportSize({ width: 1280, height: 1200 });
  const order = { ...orderFixture(41, "AWAITING_PAYMENT", 12), termsVersion: 4, images: [66, 77, 93], paymentProofImageId: null };
  order.product.name = "Коллекционная фигурка «Лесной дракон», 26 см";
  order.product.imageId = 777;
  state.customerOrders = [order];
  const events = [
    { id: 1, actor_id: 1, kind: "PAYMENT_SUBMITTED", payload: '{"expectedVersion":0,"imageId":66}' },
    { id: 2, actor_id: 10, kind: "PAYMENT_RETURNED", payload: '{"request":{"expectedVersion":1,"reason":"Не виден номер операции"},"imageId":66,"confirmedPaidAmount":"1000.00"}' },
    { id: 3, actor_id: 1, kind: "PAYMENT_SUBMITTED", payload: '{"expectedVersion":2,"imageId":77}' },
    { id: 4, actor_id: 10, kind: "PAYMENT_RETURNED", payload: '{"request":{"expectedVersion":3,"reason":"Номер перевода обрезан; приложите полный чек с датой и суммой"},"imageId":77,"confirmedPaidAmount":"1000.00"}' },
  ];
  events.forEach((event, index) => Object.assign(event, { created_at: `2026-07-12T1${index}:00:00Z` }));
  await page.route("**/order/41/terms-history", route => fulfillJson(route, events));
  let caseRows = [] as ReturnType<typeof orderCaseDetailFixture>[];
  await page.route("**/order/41/cases", route => fulfillJson(route, caseRows));
  const reads = await mockFiles(page);
  await mockProductImage(page);
  await page.goto("/dashboard/purchase");
  const trigger = page.getByRole("button", { name: "Подробнее о заказе №41" });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Детали заказа №41" });
  await expect(dialog.getByTestId("payment-proof")).toHaveCount(2);
  await expect(dialog.locator("#order-41-payment-proof-77").locator("..").getByText("Чек возвращён", { exact: true })).toBeVisible();
  await expect(dialog.getByText(/Файл #|версия 3/i)).toHaveCount(0);
  await expect(dialog.getByTestId("payment-return-notice")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Загрузить новый чек" })).toBeEnabled();
  await expect(dialog.getByText(/повторно оплачивать заказ не нужно/)).toBeVisible();
  await dialog.getByRole("button", { name: "Загрузить новый чек" }).click();
  const replacement = page.getByRole("dialog", { name: /Подтверждение оплаты/ });
  await expect(replacement).toHaveCount(1);
  await expect(replacement.getByTestId("payment-return-notice")).toContainText("Номер перевода обрезан");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "История чеков (1)" }).click();
  await dialog.getByRole("button", { name: "История чеков (1)" }).scrollIntoViewIfNeeded();
  await page.screenshot({ animations: "disabled", path: testInfo.outputPath("returned-proof-history.png") });
  await dialog.getByRole("button", { name: "Закрыть детали заказа" }).click();
  caseRows = [orderCaseDetailFixture({ orderStatus: "AWAITING_PAYMENT", buyerId: 1, sellerId: 10, orderImages: [], caseImages: [66, 93], paymentProofImageId: 66 }, {
    id: 410, orderId: 41, kind: "DISPUTE", state: "OPEN", openedBy: 1, openingComment: "Не удаётся согласовать условия оплаты и доставки; приложил документы заказа", createdAt: "2026-12-12T10:00:00Z",
  })];
  await page.reload(); await trigger.click();
  const history = dialog.getByRole("button", { name: "История чеков (1)" });
  await expect(history).toBeVisible();
  await expect(history).toHaveAttribute("aria-expanded", "false");
  await expect(dialog.locator("#order-41-payment-proof-66")).toBeHidden();
  await expect(dialog.locator("#order-41-payment-proof-77")).toBeVisible();
  const caseCard = dialog.getByTestId("order-case-card");
  await expect(caseCard.getByText("Обращение открыто")).toBeVisible();
  await expect(caseCard.getByText("Ссылка на обсуждение пока не указана")).toHaveCount(0);
  await expect(dialog.getByTestId("order-cases")).toContainText("1 открытое обращение");
  await caseCard.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("open-case.png") });
  await caseCard.getByRole("link", { name: "Посмотреть подтверждение оплаты" }).click();
  await expect(history).toHaveAttribute("aria-expanded", "true");
  await expect(dialog.locator("#order-41-payment-proof-66")).toBeFocused();
  expect(reads).toContain("66");
  expect(reads).toContain("77");
  expect(reads).not.toContain("66,77");
});

for (const width of [1280, 393]) test(`C06-B UX seller stable and free order with chronological history at ${width}px`, async ({ page, baseURL }, testInfo) => {
  const state = await setupMobileAccount(page, baseURL);
  await page.setViewportSize({ width, height: width === 393 ? 727 : 900 });
  const normal = Object.assign(orderFixture(17, "ON_THE_WAY", 12), {
    deliveryCarrier: "YANDEX", deliveryAddress: "Москва, Ленинградский проспект, дом 66, корпус 2, пункт выдачи заказов",
    termsVersion: 4, hasConfirmedPayment: true, canCancel: false,
    calculation: orderCalculation({ confirmedPaidAmount: "4500.00", remainingAmount: "0.00" }),
  });
  Object.assign(normal, { histories: [
    { status: "BOOKED", comment: "Заказ создан", changedAt: "2026-07-10T10:00:00Z" },
    { status: "ASSEMBLING", comment: "ORDER-17-2026", changedAt: "2026-07-11T12:00:00Z" },
    { status: "ON_THE_WAY", comment: "Событие с тем же временем", changedAt: "2026-07-11T12:00:00Z" },
    { status: "ON_THE_WAY", comment: "Отправлено. Получатель может забрать посылку в ПВЗ.", changedAt: "2026-07-12T10:00:00Z" },
  ] });
  const free = Object.assign(orderFixture(18, "ASSEMBLING", 13), {
    deliveryCarrier: "YANDEX", deliveryAddress: "Москва, улица Тестовая, дом 7", hasConfirmedPayment: false, canCancel: false,
    promotion: { code: "FIGURE-FREE", originalGoodsAmount: "4000.00", discountAmount: "4000.00", checkoutId: null },
    calculation: orderCalculation({ goodsAmount: "0.00", deliveryAmount: "0.00", totalAmount: "0.00", confirmedPaidAmount: "0.00", remainingAmount: "0.00" }),
  });
  for (const order of [normal, free]) {
    order.product.sellerId = 1;
    order.product.name = "Коллекционная фигурка дракона «Страж северных гор»";
    order.product.imageId = 777;
    order.userInfo.login = "collector-alex";
  }
  state.sellerOrders = [normal, free];
  await mockProductImage(page);
  await page.goto("/dashboard/sales");
  await page.getByRole("button", { name: "Подробнее о заказе №17" }).click();
  const details = page.getByRole("dialog", { name: "Детали заказа №17", exact: true });
  const delivery = details.getByTestId("order-delivery");
  await expect(delivery.getByText("Яндекс", { exact: true })).toBeVisible();
  await expect(delivery.getByText(/Версия условий:|Стоимость доставки:/)).toHaveCount(0);
  await expect(delivery.getByRole("button", { name: /Изменить условия доставки|Обновить данные|Проверить актуальные условия|Проверить результат изменения/ })).toHaveCount(0);
  await expect(details.getByTestId("order-payment-breakdown")).toContainText("500,00 ₽");
  const name = details.getByText(normal.product.name, { exact: true });
  const quantity = details.getByTestId("order-quantity-17");
  const peer = details.getByText("Покупатель: collector-alex", { exact: true });
  expect((await name.boundingBox())!.y).toBeLessThan((await quantity.boundingBox())!.y);
  expect((await quantity.boundingBox())!.y).toBeLessThan((await peer.boundingBox())!.y);
  await expectNoOverflow(page);
  await expect.poll(() => details.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await expect(details.locator("..")).toHaveCSS("opacity", "1");
  await page.screenshot({ animations: "disabled", path: testInfo.outputPath(`stable-delivery-${width}.png`) });
  await details.getByRole("button", { name: "История заказа", exact: true }).click();
  const history = details.getByTestId("order-history");
  const labels = ["Отправлено. Получатель может забрать посылку в ПВЗ.", "ORDER-17-2026", "Событие с тем же временем", "Заказ создан"];
  const positions = [];
  for (const label of labels) {
    const comment = history.getByText(label, { exact: true });
    await expect(comment).toBeVisible();
    positions.push((await comment.boundingBox())!.y);
  }
  expect(positions).toEqual([...positions].sort((a, b) => a - b));
  await history.scrollIntoViewIfNeeded();
  await page.screenshot({ animations: "disabled", path: testInfo.outputPath(`order-history-${width}.png`) });
  await details.getByRole("button", { name: "Закрыть детали заказа" }).click();
  await page.getByRole("button", { name: "Подробнее о заказе №18" }).click();
  const freeDetail = page.getByRole("dialog", { name: "Детали заказа №18", exact: true });
  await expect(freeDetail.getByTestId("order-payment-breakdown")).toContainText("FIGURE-FREE");
  await expect(freeDetail.getByText("Оплата не требуется", { exact: true })).toBeVisible();
  await expect(freeDetail.getByTestId("order-payment-breakdown").getByText(/Осталось оплатить|Подтверждено оплачено/)).toHaveCount(0);
  await expect(freeDetail.getByRole("button", { name: "Отправить товар" })).toBeEnabled();
  await expect(freeDetail.getByRole("button", { name: "Отменить заказ", exact: true })).toBeEnabled();
  await expect(freeDetail.getByRole("button", { name: "Запросить отмену", exact: true })).toHaveCount(0);
  await expect(freeDetail.getByRole("button", { name: "Открыть спор", exact: true })).toBeEnabled();
  await expect(freeDetail.locator("..")).toHaveCSS("opacity", "1");
  await page.screenshot({ animations: "disabled", path: testInfo.outputPath(`free-seller-${width}.png`) });
  if (width === 393) {
    await freeDetail.getByTestId("order-problem").scrollIntoViewIfNeeded();
    await page.screenshot({ animations: "disabled", path: testInfo.outputPath("free-seller-393-problem.png") });
  }
});

test("C06-B UX a decoding failure reveals collapsed proof and retry preserves valid blank image", async ({ page, baseURL }, testInfo) => {
  const state = await setupMobileAccount(page, baseURL);
  await page.setViewportSize({ width: 393, height: 727 });
  const order = { ...orderFixture(41, "COMPLETED", 12), paymentProofImageId: 77, images: [77], termsVersion: 2 };
  state.customerOrders = [order];
  let reads = 0;
  await page.route("**/images?ids=77", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    const corrupt = ++reads === 1;
    return fulfillJson(route, [{ fileName: "proof.svg", contentType: "image/svg+xml", imageData: Buffer.from(corrupt ? "not an image" : '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" fill="white"/></svg>').toString("base64") }]);
  });
  await page.goto("/dashboard/purchase");
  await page.getByRole("button", { name: "Подробнее о заказе №41" }).click();
  const details = page.getByRole("dialog", { name: "Детали заказа №41" });
  const proof = details.getByTestId("payment-proof");
  await expect(proof.getByText("Не удалось открыть изображение.")).toBeVisible();
  await proof.scrollIntoViewIfNeeded();
  await expect(details.locator("..")).toHaveCSS("opacity", "1");
  await page.screenshot({ animations: "disabled", path: testInfo.outputPath("proof-decode-error-393.png") });
  await proof.getByRole("button", { name: "Повторить", exact: true }).click();
  await expect.poll(() => proof.getByRole("img").evaluate((element: HTMLImageElement) => [element.complete, element.naturalWidth])).toEqual([true, 96]);
  await expect(proof.getByRole("alert")).toHaveCount(0);
  await expect(proof.getByRole("img")).toBeVisible();
  expect(reads).toBe(2);
});

test("C06-B UX free buyer with no direct right uses the existing cancellation request once", async ({ page, baseURL }) => {
  const state = await setupMobileAccount(page, baseURL);
  state.customerOrders = [{ ...orderFixture(17, "ASSEMBLING", 12, { termsVersion: 1, canCancel: false, hasConfirmedPayment: false,
    calculation: orderCalculation({ goodsAmount: "0.00", deliveryAmount: "0.00", totalAmount: "0.00", confirmedPaidAmount: "0.00", remainingAmount: "0.00" }) }), paymentProofImageId: null } as ReturnType<typeof orderFixture>];
  const cases: ReturnType<typeof orderCaseDetailFixture>[] = [];
  let writes = 0;
  await page.route("**/order/17/cases", route => fulfillJson(route, cases));
  await page.route("**/order/17/cancellation-request?*", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    expect(route.request().method()).toBe("POST");
    const comment = new URL(route.request().url()).searchParams.get("comment");
    expect(comment).toContain("Прошу отменить бесплатный заказ");
    writes++;
    cases.push(orderCaseDetailFixture({ orderStatus: "ASSEMBLING", buyerId: 1, sellerId: 10, orderImages: [], caseImages: [] }, {
      id: 170, orderId: 17, kind: "CANCELLATION_REQUEST", state: "OPEN", openedBy: 1, openingComment: comment, createdAt: "2026-07-12T10:00:00Z",
    }));
    return fulfillJson(route, 170);
  });
  await page.goto("/dashboard/purchase");
  await page.getByRole("button", { name: "Подробнее о заказе №17" }).click();
  const details = page.getByRole("dialog", { name: "Детали заказа №17", exact: true });
  const request = details.getByRole("button", { name: "Запросить отмену", exact: true });
  await expect(request).toHaveCount(1);
  await expect(details.getByRole("button", { name: "Отменить заказ", exact: true })).toHaveCount(0);
  await request.click();
  const operation = page.getByRole("dialog").filter({ has: page.getByLabel("Причина отмены") });
  await operation.getByLabel("Причина отмены").fill("Прошу отменить бесплатный заказ");
  await operation.getByRole("button", { name: "Отправить запрос на отмену" }).click();
  await expect(details.getByTestId("order-case-card").getByText("Обращение открыто")).toBeVisible();
  await expect(request).toHaveCount(0);
  expect(writes).toBe(1);
});

test("C06-B free order and exact large amounts remain authoritative at narrow width", async ({ page, baseURL }, testInfo) => {
  const state = await setupMobileAccount(page, baseURL);
  await page.setViewportSize({ width: 320, height: 727 });
  const free = { ...orderFixture(81, "ASSEMBLING", 1), calculation: orderCalculation({ goodsAmount: "0.00", deliveryAmount: "0.00", totalAmount: "0.00", confirmedPaidAmount: "0.00", remainingAmount: "0.00" }) };
  const large = { ...orderFixture(82, "AWAITING_PAYMENT", 2), calculation: orderCalculation({ currency: "EUR", goodsAmount: "9007199254740993.01", deliveryAmount: "0.00", totalAmount: "9007199254740993.01", confirmedPaidAmount: null, remainingAmount: null }) };
  state.customerOrders = [free, large];
  await page.goto("/dashboard/purchase");
  await page.getByRole("button", { name: "Подробнее о заказе №81" }).click();
  const detail = page.getByRole("dialog", { name: "Детали заказа №81" });
  await expect(detail.getByTestId("order-payment-breakdown").getByText("Оплата не требуется", { exact: true })).toBeVisible();
  await expect(detail.getByTestId("order-payment-breakdown")).toContainText("Итого с доставкой: 0,00 ₽");
  await expect(detail.getByTestId("order-payment-breakdown").getByText(/Осталось оплатить:/)).toHaveCount(0);
  await expect(detail.locator("..")).toHaveCSS("opacity", "1");
  await page.screenshot({ animations: "disabled", path: testInfo.outputPath("free-order-320.png") });
  await expect(detail.getByRole("button", { name: "Подтвердить оплату", exact: true })).toHaveCount(0);
  await detail.getByRole("button", { name: "Закрыть детали заказа" }).click();
  await page.getByRole("button", { name: "Подробнее о заказе №82" }).click();
  const summary = page.getByTestId("order-payment-breakdown");
  await expect(summary).toContainText("9 007 199 254 740 993,01 €");
  await expect(summary).toContainText("Остаток пока неизвестен");
  await expect.poll(() => summary.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
});

test("C06-B ADMIN uses registered proof ID and neutral attachments without reading ordinary history", async ({ page, baseURL }, testInfo) => {
  const state = await setupAdmin(page, baseURL);
  state.orders = [{ ...adminOrderFixture(201, "COMPLETED"), paymentProofImageId: 77, images: [77, 91, 92],
    calculation: orderCalculation({ remainingAmount: "0.00", confirmedPaidAmount: "4500.00" }) }];
  state.orders[0].product.imageId = 777;
  const reads = await mockFiles(page);
  await mockProductImage(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/admin/orders?status=all");
  await page.getByRole("button", { name: "Открыть заказ #201" }).click();
  const dialog = page.getByRole("dialog", { name: "Детали заказа", exact: true });
  await expect(dialog.getByText("Файл #77", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("img", { name: /Подтверждение оплаты/ })).toBeVisible();
  await expect(dialog.getByText(/Полная история подтверждений оплаты обычного заказа недоступна/)).toBeVisible();
  await expect(dialog.getByRole("button", { name: /^Дополнительные вложения/ })).toHaveAttribute("aria-expanded", "false");
  await expect.poll(() => reads.sort()).toEqual(["77", "91,92"]);
  expect(state.reads.some(path => path.includes("terms-history"))).toBe(false);
  await page.screenshot({ path: testInfo.outputPath("admin.png") });
  await expectNoOverflow(page);
});

for (const role of ["purchase", "admin"] as const) test(`C06-B ${role}: ambiguous single proof response cannot label either file as the receipt`, async ({ page, baseURL }) => {
  if (role === "admin") {
    const state = await setupAdmin(page, baseURL);
    state.orders = [{ ...adminOrderFixture(201, "COMPLETED"), paymentProofImageId: 77, images: [77] }];
  } else {
    const state = await setupMobileAccount(page, baseURL);
    state.customerOrders = [{ ...orderFixture(201, "AWAITING_PAYMENT_APPROVAL", 4), paymentProofImageId: 77, images: [77] } as ReturnType<typeof orderFixture>];
  }
  let reads = 0;
  await page.route("**/images?ids=77", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    return fulfillJson(route, ++reads === 1 ? [file(77), file(78)] : [file(77)]);
  });
  await page.goto(role === "admin" ? "/admin/orders?status=all" : "/dashboard/purchase");
  await page.getByRole("button", { name: role === "admin" ? "Открыть заказ #201" : "Подробнее о заказе №201" }).click();
  const detail = page.getByRole("dialog", { name: /Детали заказа/ });
  const warning = detail.getByRole("alert").filter({ hasText: "Не удалось однозначно определить файл подтверждения оплаты." });
  await expect(warning).toBeVisible();
  await expect(detail.getByRole("img", { name: /Подтверждение оплаты/ })).toHaveCount(0);
  await warning.getByRole("button", { name: /Повторить/ }).click();
  await expect(detail.getByRole("img", { name: /Подтверждение оплаты/ })).toHaveCount(1);
  expect(reads).toBe(2);
});

test("C06-B an open attachment viewer is removed on account change and the same order ID reads new files", async ({ page, baseURL }) => {
  const state = await setupMobileAccount(page, baseURL);
  state.customerOrders = [{ ...orderFixture(41, "COMPLETED", 12), images: [91] }];
  const reads = await mockFiles(page);
  await page.route("**/auth/login", route => fulfillJson(route, { access_token: "details-account-b", refresh_token: "details-refresh-b" }));
  await page.route("**/auth/profile", route => fulfillJson(route, { id: route.request().headers().authorization === "Bearer details-account-b" ? 2 : 1,
    login: "fixture-account", role: "USER", imageId: null }));
  await page.goto("/dashboard/purchase");
  await page.getByRole("button", { name: "Подробнее о заказе №41" }).click();
  const images = page.getByTestId("order-images");
  await page.getByRole("button", { name: /^Дополнительные вложения/ }).click();
  const oldSource = await images.getByRole("img").getAttribute("src");
  await images.getByRole("button").click();
  const viewer = page.getByRole("dialog", { name: "Полноэкранный просмотр — Дополнительные вложения" });
  await expect(viewer).toBeVisible();
  await page.getByRole("button", { name: "Выход", exact: true, includeHidden: true }).evaluate(button => (button as HTMLButtonElement).click());
  await expect(page).toHaveURL(/\/auth\/login/);
  await expect(viewer).toHaveCount(0);
  state.customerOrders = [{ ...orderFixture(41, "COMPLETED", 12), images: [92] }];
  await page.getByLabel(/^Email/).fill("details-b@example.test");
  await page.getByLabel(/^Пароль/).fill("password");
  await page.getByRole("button", { name: "Войти", exact: true }).click();
  await openPurchasesAfterLogin(page);
  await page.getByRole("button", { name: "Подробнее о заказе №41" }).click();
  await page.getByRole("button", { name: /^Дополнительные вложения/ }).click();
  await expect(images.getByRole("img")).toHaveAttribute("src", `data:image/svg+xml;base64,${file(92).imageData}`);
  await expect(images.getByRole("img")).not.toHaveAttribute("src", oldSource!);
  expect(reads).toEqual(["91", "92"]);
});

test("C06-B collapsing delivery history during pending PUT preserves draft and sends exactly one write", async ({ page, baseURL }) => {
  const order = deliveryFixture();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const writes: unknown[] = [];
  await openSeller(page, baseURL, order, async () => {
    await page.route("**/order/43/delivery", async route => {
      if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
      writes.push(route.request().postDataJSON());
      await gate;
      order.termsVersion = 1;
      Object.assign(order.calculation!, { deliveryAmount: "600.00", totalAmount: "4600.00", remainingAmount: "3600.00" });
      return fulfillJson(route, order.orderId);
    });
  });
  const history = page.getByRole("button", { name: "История условий доставки" });
  await history.click();
  await expect(page.getByText("Изменений доставки пока нет")).toBeVisible();
  await page.getByLabel("Стоимость доставки (RUB)").fill("600.00");
  await page.getByLabel("Причина изменения").fill("Подтверждена стоимость доставки");
  const submit = page.getByRole("button", { name: "Сохранить условия" });
  await submit.click();
  try {
    await expect.poll(() => writes.length).toBe(1);
    await history.click();
    await expect(history).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByLabel("Стоимость доставки (RUB)")).toHaveValue("600.00");
    await expect(page.getByLabel("Причина изменения")).toHaveValue("Подтверждена стоимость доставки");
    await expect(submit).toBeDisabled();
  } finally { release(); }
  await expect(page.getByText("Условия доставки обновлены", { exact: true })).toBeVisible();
  await expect(page.getByTestId("order-payment-breakdown")).toContainText("4 600,00 ₽");
  expect(writes).toEqual([{ expectedVersion: 0, carrier: "YANDEX", address: "Первый адрес", deliveryAmount: "600.00", reason: "Подтверждена стоимость доставки" }]);
});

for (const width of [1280, 393]) test(`C06-B buyer payment, review and cancelled appeal at ${width}px`, async ({ page, baseURL }, testInfo) => {
  const state = await setupMobileAccount(page, baseURL);
  await page.setViewportSize({ width, height: width === 393 ? 727 : 900 });
  const paid = orderCalculation({ confirmedPaidAmount: "4500.00", remainingAmount: "0.00" });
  const orders = [
    { ...orderFixture(41, "AWAITING_PAYMENT", 12), hasConfirmedPayment: false, canCancel: true },
    { ...orderFixture(42, "AWAITING_PREPAYMENT", 13), hasConfirmedPayment: false, canCancel: true, prepaymentAmount: 1000, calculation: orderCalculation({ confirmedPaidAmount: "0.00", remainingAmount: "4500.00" }) },
    { ...orderFixture(43, "COMPLETED", 14), calculation: paid, hasConfirmedPayment: true, canCancel: false, canLeaveReview: true, reviewId: null },
    { ...orderFixture(44, "CANCELLED", 15), hasConfirmedPayment: false, canCancel: false },
  ];
  for (const order of orders) {
    order.product.name = "Коллекционная фигурка дракона";
    order.product.imageId = 777;
    order.product.prepaymentAmount = order.prepaymentAmount;
    order.userInfo.login = "miniature-workshop";
    order.transfer.address = "Москва, Ленинградский проспект, 66";
  }
  state.customerOrders = orders;
  await mockProductImage(page);
  await page.goto("/dashboard/purchase");
  for (const [index, label, title, screen] of [
    [0, "Подтвердить оплату", /Подтверждение оплаты/, "buyer-awaiting-payment"],
    [1, "Подтвердить предоплату", /Подтверждение предоплаты/, "buyer-prepayment"],
    [2, "Оставить отзыв", /Оставить отзыв/, "buyer-completed"],
    [3, "Сообщить об оплате после отмены", null, "buyer-cancelled"],
  ] as const) {
    const id = orders[index].orderId;
    await page.getByRole("button", { name: `Подробнее о заказе №${id}`, exact: true }).click();
    const details = page.getByRole("dialog", { name: `Детали заказа №${id}` });
    const action = details.getByRole("button", { name: label, exact: true });
    await expect(action).toBeEnabled();
    await expect(action).toHaveCount(1);
    await page.screenshot({ path: testInfo.outputPath(`${screen}-${width}.png`) });
    if (width === 393 && index === 3) {
      await action.scrollIntoViewIfNeeded();
      await page.screenshot({ path: testInfo.outputPath("buyer-cancelled-393-appeal.png") });
    }
    await action.click();
    if (title) {
      const operation = page.getByRole("dialog", { name: title });
      await expect(operation).toBeVisible();
      await expect(operation).toHaveCount(1);
      await page.keyboard.press("Escape");
      await expect(operation).toBeHidden();
    } else await expect(details.getByLabel("Комментарий обращения")).toBeVisible();
    await details.getByRole("button", { name: "Закрыть детали заказа" }).click();
    await expect(details).toBeHidden();
  }
});

test("C06-B seller preorder, review and shipping use the existing action dialogs", async ({ page, baseURL }, testInfo) => {
  const state = await setupMobileAccount(page, baseURL);
  await page.setViewportSize({ width: 1280, height: 900 });
  const rows = [
    { ...orderFixture(41, "BOOKED", 12), prepaymentAmount: 1000 },
    { ...orderFixture(42, "AWAITING_PREPAYMENT_APPROVAL", 13), prepaymentAmount: 1000, paymentProofImageId: 77, images: [77] },
    { ...orderFixture(43, "AWAITING_PAYMENT_APPROVAL", 14), paymentProofImageId: 78, images: [78] },
    { ...orderFixture(44, "ASSEMBLING", 15), calculation: orderCalculation({ confirmedPaidAmount: "4500.00", remainingAmount: "0.00" }) },
  ];
  for (const order of rows) {
    order.product.sellerId = 1;
    order.product.name = "Коллекционная фигурка дракона";
    order.product.imageId = 777;
    order.product.prepaymentAmount = order.prepaymentAmount;
    order.userInfo.login = "collector-alex";
  }
  rows[0].product.availability = "PREORDER";
  state.sellerOrders = rows;
  await mockFiles(page);
  await mockProductImage(page);
  await page.goto("/dashboard/sales");
  for (const [index, label, title] of [
    [0, "Подтвердить предзаказ", /Подтвердить предзаказ/],
    [1, "Подтвердить предоплату", /Проверка платежа/],
    [2, "Проверить оплату", /Проверка платежа/],
    [3, "Отправить товар", /Отправка товара/],
  ] as const) {
    const id = rows[index].orderId;
    await page.getByRole("button", { name: `Подробнее о заказе №${id}`, exact: true }).click();
    const details = page.getByRole("dialog", { name: `Детали заказа №${id}` });
    const action = details.getByRole("button", { name: label, exact: true });
    await expect(action).toBeEnabled();
    if (index === 3) await page.screenshot({ path: testInfo.outputPath("seller-shipping-1280.png") });
    await action.click();
    const operation = page.getByRole("dialog", { name: title });
    await expect(operation).toBeVisible();
    await expect(operation).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(operation).toBeHidden();
    await details.getByRole("button", { name: "Закрыть детали заказа" }).click();
  }
});

test("C06-B receipt starts from list then details and makes one confirmed write", async ({ page, baseURL }) => {
  const state = await setupMobileAccount(page, baseURL);
  const order = { ...orderFixture(41, "ON_THE_WAY", 12), calculation: orderCalculation({ confirmedPaidAmount: "4500.00", remainingAmount: "0.00" }), hasConfirmedPayment: true, canCancel: false };
  state.customerOrders = [order];
  let writes = 0;
  await page.route("**/order/41/COMPLETED?*", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    writes++;
    order.actualStatus = "COMPLETED";
    return fulfillJson(route, order.orderId);
  });
  await page.goto("/dashboard/purchase");
  const label = "Подтвердить получение";
  const operation = page.getByRole("dialog", { name: "Подтвердить получение заказа" });
  await page.getByRole("button", { name: label, exact: true }).click();
  await expect(operation).toBeVisible();
  await operation.getByRole("button", { name: "Отмена", exact: true }).click();
  await expect(operation).toBeHidden();
  await page.getByRole("button", { name: "Подробнее о заказе №41", exact: true }).click();
  const details = page.getByRole("dialog", { name: "Детали заказа №41" });
  await details.getByRole("button", { name: label, exact: true }).click();
  await expect(operation).toHaveCount(1);
  await operation.getByRole("button", { name: label, exact: true }).click();
  await expect(operation).toBeHidden();
  await expect(details).toBeVisible();
  await expect(details.getByRole("button", { name: label, exact: true })).toHaveCount(0);
  expect(writes).toBe(1);
});

test("C06-B cancellation recovery remains shared between details and the list", async ({ page, baseURL }) => {
  const state = await setupMobileAccount(page, baseURL);
  const order = buyerOrderFixture(41, "BOOKED", 12);
  state.customerOrders = [order];
  let writes = 0;
  await page.route("**/order/41/CANCELLED", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    writes++;
    return route.abort("connectionfailed");
  });
  await page.goto("/dashboard/purchase");
  await page.getByRole("button", { name: "Подробнее о заказе №41", exact: true }).click();
  const details = page.getByRole("dialog", { name: "Детали заказа №41" });
  await details.getByRole("button", { name: "Отменить заказ", exact: true }).click();
  const operation = page.getByRole("dialog").filter({ has: page.getByLabel("Причина отмены") });
  await expect(operation).toHaveCount(1);
  await operation.getByLabel("Причина отмены").fill("Сохранённая причина");
  await operation.getByRole("button", { name: "Отменить заказ", exact: true }).click();
  await expect(operation.getByText(/Результат отмены не подтверждён/)).toBeVisible();
  await operation.getByRole("button", { name: "Закрыть окно отмены заказа" }).click();
  const recovery = details.getByRole("button", { name: "Проверить результат отмены" });
  await expect(recovery).toBeVisible();
  await recovery.click();
  await expect(recovery).toBeEnabled();
  expect(writes).toBe(1);
  await details.getByRole("button", { name: "Закрыть детали заказа" }).click();
  await page.getByRole("button", { name: "Отменить", exact: true }).click();
  await expect(operation.getByLabel("Причина отмены")).toHaveValue("Сохранённая причина");
  await expect(operation.getByRole("button", { name: "Отменить заказ", exact: true })).toBeDisabled();
  recordCancellation(order);
  await operation.getByRole("button", { name: "Проверить результат", exact: true }).click();
  await expect(operation).toBeHidden();
  expect(writes).toBe(1);
});
