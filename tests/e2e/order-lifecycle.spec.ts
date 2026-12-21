import { expect, test } from "@playwright/test";
import { buyerOrderFixture, fulfillJson, orderFixture, recordCancellation, setupMobileAccount } from "./helpers/mobileAccount";
import { orderCalculation } from "./helpers/orderCalculation";
import { reviewFixture } from "./helpers/sellerPaymentReview";
import { deliveryFixture, openSeller, saveFreeDelivery } from "./helpers/deliveryTerms";

const free = orderCalculation({ goodsAmount: "0.00", deliveryAmount: "0.00", totalAmount: "0.00",
  confirmedPaidAmount: "0.00", remainingAmount: "0.00" });

test("F19 free booked order confirms directly to assembly according to server status", async ({ page, baseURL }) => {
  const account = await setupMobileAccount(page, baseURL);
  const order = buyerOrderFixture(41, "BOOKED", 1);
  order.product.sellerId = 1;
  order.calculation = free;
  account.sellerOrders = [order];
  let posts = 0;
  await page.route("**/order/41/AWAITING_PREPAYMENT?*", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    expect(route.request().method()).toBe("POST");
    posts++;
    order.actualStatus = "ASSEMBLING";
    return fulfillJson(route, 41);
  });
  await page.goto("/dashboard/sales");
  await page.getByRole("button", { name: "Подтвердить заказ", exact: true }).first().click();
  await page.getByRole("dialog").getByRole("button", { name: "Подтвердить заказ", exact: true }).click();
  await expect(page.getByRole("button", { name: "Отправить товар", exact: true }).first()).toBeVisible();
  expect(posts).toBe(1);
});

test("F19 seller approves a fully covering prepayment and can ship", async ({ page, baseURL }) => {
  const { fixture, dialog, checkbox, approve, apply } = await reviewFixture(page, baseURL, true, undefined, false, undefined, undefined, true);
  await checkbox.check();
  let release!: () => void;
  fixture.gate = new Promise(resolve => { release = resolve; });
  try {
    await approve.click();
    await expect.poll(() => fixture.posts).toHaveLength(1);
    apply("approve");
  } finally { release(); }
  await expect(dialog.getByText("Решение подтверждено историей заказа.")).toBeVisible();
  await dialog.getByRole("button", { name: "Закрыть", exact: true }).click();
  await expect(page.getByRole("button", { name: "Отправить товар", exact: true }).first()).toBeVisible();
  expect(fixture.posts).toHaveLength(1);
});

test("F19 delivery update advances to ASSEMBLING according to control GET", async ({ page, baseURL }) => {
  const order = deliveryFixture();
  order.product.sellerId = 1;
  order.actualStatus = "AWAITING_PAYMENT";
  order.calculation = orderCalculation({ confirmedPaidAmount: "4000.00", remainingAmount: "500.00" });
  await openSeller(page, baseURL, order);
  let puts = 0;
  await page.route("**/order/43/delivery", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    expect(route.request().method()).toBe("PUT");
    expect(route.request().postDataJSON().expectedVersion).toBe(0);
    puts++;
    order.termsVersion = 1;
    order.actualStatus = "ASSEMBLING";
    Object.assign(order.calculation!, { deliveryAmount: "0.00", totalAmount: "4000.00", remainingAmount: "0.00" });
    return fulfillJson(route, 43);
  });
  await saveFreeDelivery(page);
  await expect(page.getByText("Условия доставки обновлены", { exact: true })).toBeVisible();
  await expect(page.getByRole("dialog").getByText("Собирается", { exact: true }).first()).toBeVisible();
  expect(puts).toBe(1);
});

test("F19 zero balance while awaiting payment requires server refresh", async ({ page, baseURL }) => {
  const account = await setupMobileAccount(page, baseURL);
  const order = orderFixture(41, "AWAITING_PAYMENT", 1, { termsVersion: 0,
    calculation: orderCalculation({ confirmedPaidAmount: "4500.00", remainingAmount: "0.00" }) });
  account.customerOrders = [order];
  await page.goto("/dashboard/purchase");
  await expect(page.getByText("Ожидает оплату", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Подтвердить оплату", exact: true })).toHaveCount(0);
  order.actualStatus = "ASSEMBLING";
  await page.getByRole("button", { name: "Обновить заказ", exact: true }).first().click();
  await expect(page.getByText("Собирается", { exact: true }).first()).toBeVisible();
});

for (const role of ["customer", "seller"] as const) test(`F19 ${role} direct free cancellation`, async ({ page, baseURL }) => {
  await page.setViewportSize({ width: role === "customer" ? 393 : 1280, height: 900 });
  const account = await setupMobileAccount(page, baseURL);
  const order = { ...orderFixture(41, "ASSEMBLING", 1, { termsVersion: 0, calculation: free, canCancel: role === "customer", hasConfirmedPayment: false }),
    paymentProofImageId: null };
  if (role === "seller") order.product.sellerId = 1;
  account[role === "customer" ? "customerOrders" : "sellerOrders"] = [order];
  let posts = 0;
  await page.route("**/order/41/CANCELLED", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    expect(route.request().postDataJSON()).toEqual({ comment: "Свободная отмена" });
    posts++;
    recordCancellation(order);
    return fulfillJson(route, 41);
  });
  await page.goto(role === "customer" ? "/dashboard/purchase" : "/dashboard/sales");
  await page.getByRole("button", { name: "Отменить", exact: true }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Причина отмены").fill("Свободная отмена");
  await dialog.getByRole("button", { name: "Отменить заказ", exact: true }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: "Подробнее о заказе №41", exact: true }).first().click();
  await expect(page.getByRole("dialog").getByText("Отменён", { exact: true }).first()).toBeVisible();
  expect(posts).toBe(1);
});

test("F19 unknown free cancellation blocks shipping despite a stale ASSEMBLING GET", async ({ page, baseURL }) => {
  const account = await setupMobileAccount(page, baseURL);
  const order = { ...orderFixture(41, "ASSEMBLING", 1, { termsVersion: 0, calculation: free, canCancel: false, hasConfirmedPayment: false }),
    paymentProofImageId: null };
  order.product.sellerId = 1;
  account.sellerOrders = [order];
  const writes: string[] = [];
  await page.route("**/order/41/CANCELLED", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    writes.push("cancel");
    return route.abort("connectionfailed");
  });
  await page.route("**/order/41/ON_THE_WAY?*", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    writes.push("ship");
    return fulfillJson(route, 41);
  });
  await page.goto("/dashboard/sales");
  await page.getByRole("button", { name: "Отменить", exact: true }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Причина отмены").fill("Свободная отмена");
  await dialog.getByRole("button", { name: "Отменить заказ", exact: true }).click();
  await expect(dialog.getByText(/Результат отмены не подтверждён/)).toBeVisible();
  await dialog.getByRole("button", { name: "Закрыть окно отмены заказа" }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: "Отправить товар", exact: true }).first().click();
  await dialog.getByLabel("Ссылка для отслеживания").fill("https://example.test/track/41");
  await dialog.getByRole("button", { name: "Отправить товар", exact: true }).click();
  await expect.poll(async () => writes.includes("ship") || await dialog.getByText(/Не удалось отправить|Ошибка отправки|выполняется другое действие/).count() > 0).toBe(true);
  expect(writes).toEqual(["cancel"]);
});

test("F19 expired booking blocks stale seller confirmation without a mutation", async ({ page, baseURL }) => {
  const account = await setupMobileAccount(page, baseURL);
  const order = buyerOrderFixture(41, "BOOKED", 1);
  order.product.sellerId = 1;
  account.sellerOrders = [order];
  let posts = 0;
  await page.route("**/order/41/**", route => {
    if (route.request().method() === "POST") posts++;
    return fulfillJson(route, []);
  });
  await page.goto("/dashboard/sales");
  await page.getByRole("button", { name: "Подтвердить заказ", exact: true }).first().click();
  const dialog = page.getByRole("dialog");
  recordCancellation(order);
  await dialog.getByRole("button", { name: "Подтвердить заказ", exact: true }).click();
  await expect(page.getByText("Отменён", { exact: true }).first()).toBeVisible();
  await expect(page.getByTestId("desktop-orders").getByRole("button", { name: /Подтвердить заказ/ })).toHaveCount(0);
  expect(posts).toBe(0);
});

test("F19 old booking with an open case keeps the server status and blocks conflicting writes", async ({ page, baseURL }) => {
  const account = await setupMobileAccount(page, baseURL);
  const order = buyerOrderFixture(41, "BOOKED", 1);
  account.customerOrders = [order];
  await page.route("**/order/41/cases", route => fulfillJson(route, [{ orderStatus: "BOOKED", buyerId: 1, sellerId: 10,
    orderCase: { id: 8, orderId: 41, state: "OPEN", kind: "CANCELLATION_REQUEST", openedBy: 1, openingComment: "Открытое обращение" } }]));
  const writes: string[] = [];
  page.on("request", req => { if (req.method() === "POST" && new URL(req.url()).pathname.startsWith("/order/")) writes.push(req.url()); });
  await page.goto("/dashboard/purchase");
  await page.getByRole("button", { name: "Подробнее о заказе №41", exact: true }).first().click();
  const details = page.getByRole("dialog");
  await expect(details.getByText("Обращение открыто", { exact: true })).toBeVisible();
  await expect(details.getByText("Забронирован", { exact: true }).first()).toBeVisible();
  await expect(details.getByRole("button", { name: "Отменить", exact: true })).toHaveCount(0);
  expect(writes).toEqual([]);
});
