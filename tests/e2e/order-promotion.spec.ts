import { expect, test, type Locator, type Page } from "@playwright/test";
import { type OrderPromotionSnapshot } from "@/entities/order";
import { adminOrderFixture, setupAdmin } from "./helpers/admin";
import { deliveryFixture, openSeller, saveFreeDelivery } from "./helpers/deliveryTerms";
import { expectNoOverflow, fulfillJson, orderFixture, setupMobileAccount } from "./helpers/mobileAccount";
import { orderCalculation } from "./helpers/orderCalculation";
import { reviewFixture } from "./helpers/sellerPaymentReview";

const checkoutId = "2a957f1c-ec13-4c35-aaa2-ff758b175e87";
const promo = (originalGoodsAmount: string, discountAmount: string, code = "DELETED-FIGURE500", id: string | null = checkoutId): OrderPromotionSnapshot =>
  ({ code, originalGoodsAmount, discountAmount, checkoutId: id });
const first = promo("2000.00", "222.22");
const second = promo("2500.00", "277.78");
const firstCalculation = orderCalculation({ goodsAmount: "1777.78", deliveryAmount: null, totalAmount: null, remainingAmount: null });
const secondCalculation = orderCalculation({
  goodsAmount: "2222.22", deliveryAmount: "0.00", totalAmount: "2222.22", confirmedPaidAmount: "1000.00", remainingAmount: "1222.22",
});

async function openDetail(page: Page, id: number) {
  const list = page.getByTestId("orders-list");
  await list.getByRole("button", { name: `Подробнее о заказе №${id}` }).first().click();
  return page.getByRole("dialog", { name: `Детали заказа №${id}` });
}

const amountRow = (summary: Locator, label: RegExp) => summary.locator("p").filter({ hasText: label });

for (const role of ["purchase", "sales"] as const) {
  for (const width of [1280, 393]) {
    test(`${role} ${width}px: historical per-order discounts, legacy and foreign seller`, async ({ page, baseURL }) => {
      test.setTimeout(90_000);
      await page.setViewportSize({ width, height: 900 });
      const state = await setupMobileAccount(page, baseURL);
      const orders = [
        { ...orderFixture(401, "BOOKED", 1), promotion: first, calculation: firstCalculation },
        { ...orderFixture(402, "AWAITING_PAYMENT", 2), promotion: second, calculation: secondCalculation, prepaymentAmount: 1000 },
        { ...orderFixture(403, "COMPLETED", 3), calculation: orderCalculation({ currency: "USD" }),
          product: { ...orderFixture(403, "COMPLETED", 3).product, sellerId: 11, currency: "USD" } },
        orderFixture(404, "COMPLETED", 4, {}),
        { ...orderFixture(405, "BOOKED", 5), promotion: { code: "INCOMPLETE" }, calculation: firstCalculation },
        { ...orderFixture(406, "ASSEMBLING", 6), promotion: promo("9007199254740993.99", "0.98", "X".repeat(64), null),
          calculation: orderCalculation({ currency: "EUR", goodsAmount: "9007199254740993.01", deliveryAmount: "0.00",
            totalAmount: "9007199254740993.01", confirmedPaidAmount: "9007199254740993.01", remainingAmount: "0.00" }) },
      ];
      state[role === "purchase" ? "customerOrders" : "sellerOrders"] = orders;
      const promoRequests: string[] = [];
      page.on("request", req => { if (/promocode|\/order\/promo\//.test(req.url())) promoRequests.push(req.url()); });
      await page.goto(`/dashboard/${role}`);
      const list = page.getByTestId("orders-list");
      await expect(list.getByTestId("order-promotion").filter({ hasText: /222,22/ })).toHaveCount(1);
      await expect(list.getByTestId("order-promotion").filter({ hasText: /277,78/ })).toHaveCount(1);
      for (const [id, original, discount, goods] of [
        [401, /2\s000,00/, /222,22/, /1\s777,78/],
        [402, /2\s500,00/, /277,78/, /2\s222,22/],
      ] as const) {
        const dialog = await openDetail(page, id);
        const summary = dialog.getByTestId("order-payment-breakdown");
        await expect(summary.getByText(/^Промокод:/)).toHaveText("Промокод: DELETED-FIGURE500");
        await expect(summary.getByText(/^Товары до скидки:/)).toContainText(original);
        await expect(summary.getByText(/^Скидка:/)).toContainText(discount);
        await expect(amountRow(summary, /^Товары:/)).toContainText(goods);
        if (id === 401) await expect(summary).toContainText("Стоимость доставки уточнит продавец");
        else {
          await expect(summary).toContainText("Бесплатно");
          await expect(amountRow(summary, /^Подтверждено оплачено:/)).toContainText(/1\s000,00/);
          await expect(amountRow(summary, /^Осталось оплатить:/)).toContainText(/1\s222,22/);
        }
        await dialog.getByRole("button", { name: "Закрыть детали заказа" }).click();
      }
      for (const id of [403, 404]) {
        const dialog = await openDetail(page, id);
        const summary = dialog.getByTestId("order-payment-breakdown");
        await expect(summary.getByTestId("order-promotion")).toHaveCount(0);
        if (id === 403) await expect(amountRow(summary, /^Товары:/)).toContainText("$");
        else await expect(summary).toContainText("по старым данным");
        await dialog.getByRole("button", { name: "Закрыть детали заказа" }).click();
      }
      const incomplete = await openDetail(page, 405);
      await expect(incomplete.getByTestId("order-promotion")).toContainText("Сумма скидки недоступна");
      await incomplete.getByRole("button", { name: "Закрыть детали заказа" }).click();
      const large = await openDetail(page, 406);
      const summary = large.getByTestId("order-payment-breakdown");
      await expect(summary.getByTestId("order-promotion")).toContainText("X".repeat(64));
      await expect(summary.getByText(/^Товары до скидки:/)).toContainText(/9\s007\s199\s254\s740\s993,99\s*€/);
      await expect(amountRow(summary, /^Осталось оплатить:/)).toContainText(/0,00\s*€/);
      await expect(large.getByRole("button", { name: "Подтвердить оплату", exact: true })).toHaveCount(0);
      expect(await summary.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      await large.getByRole("button", { name: "Закрыть детали заказа" }).click();
      await expectNoOverflow(page);
      expect(promoRequests).toEqual([]);
    });
  }
}

for (const width of [1280, 393]) {
  test(`ADMIN ${width}px displays only a supplied order snapshot`, async ({page, baseURL}) => {
    await page.setViewportSize({ width, height: 900 });
    const state = await setupAdmin(page, baseURL);
    state.orders = [
      { ...adminOrderFixture(201), ...{ promotion: first, calculation: firstCalculation } },
      adminOrderFixture(202),
    ];
    await page.goto("/admin/orders?status=all");
    await expect(page.getByTestId("order-promotion")).toHaveCount(1);
    await page.getByRole("button", { name: "Открыть заказ #201" }).click();
    const dialog = page.getByRole("dialog", { name: "Детали заказа" });
    await expect(dialog.getByTestId("order-promotion")).toContainText(/222,22/);
    await expect(amountRow(dialog, /^Товары:/)).toContainText(/1\s777,78/);
    await dialog.getByRole("button", { name: "Закрыть", exact: true }).click();
    await page.getByRole("button", { name: "Открыть заказ #202" }).click();
    await expect(amountRow(dialog, /^Товары:/)).toContainText(/4\s000,00/);
    await expect(dialog.getByTestId("order-promotion")).toHaveCount(0);
  });
}

test("delivery change brings the new server total and retains the historical snapshot", async ({ page, baseURL }) => {
  const order = Object.assign(deliveryFixture(), { promotion: first, calculation: {
    ...firstCalculation, confirmedPaidAmount: "1000.00",
  } });
  await openSeller(page, baseURL, order);
  let puts = 0;
  await page.route("**/order/43/delivery", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    expect(route.request().postDataJSON().expectedVersion).toBe(0);
    puts++;
    Object.assign(order, { termsVersion: 1, calculation: {
      ...order.calculation, deliveryAmount: "0.00", totalAmount: "1777.78", remainingAmount: "777.78",
    } });
    return fulfillJson(route, 43);
  });
  await page.getByRole("checkbox", { name: "Стоимость уточняется" }).uncheck();
  await saveFreeDelivery(page);
  await expect(page.getByText("Условия доставки обновлены", { exact: true })).toBeVisible();
  const summary = page.getByTestId("order-payment-breakdown");
  await expect(summary.getByText(/^Скидка:/)).toContainText("222,22");
  await expect(amountRow(summary, /^Осталось оплатить:/)).toContainText("777,78");
  await expect(summary).toContainText("Бесплатно");
  expect(puts).toBe(1);
});

test("payment approval retains the discount and displays zero remainder", async ({page, baseURL}) => {
  const { fixture, dialog, checkbox, approve, apply } = await reviewFixture(
    page, baseURL, false, undefined, false, undefined, promo("4500.00", "500.00"),
  );
  await expect(dialog.getByTestId("order-promotion")).toContainText("500,00");
  await checkbox.check();
  let release!: () => void;
  fixture.gate = new Promise<void>(resolve => { release = resolve; });
  try {
    await approve.click();
    await expect.poll(() => fixture.posts).toEqual([{ action: "approve", body: { expectedVersion: 0 } }]);
    apply("approve");
  } finally { release(); }
  await expect(dialog.getByText("Решение подтверждено историей заказа.")).toBeVisible();
  await dialog.getByRole("button", { name: "Закрыть", exact: true }).click();
  const details = await openDetail(page, 51);
  const summary = details.getByTestId("order-payment-breakdown");
  await expect(summary.getByText(/^Скидка:/)).toContainText("500,00");
  await expect(amountRow(summary, /^Осталось оплатить:/)).toContainText(/0,00/);
  await expect(amountRow(summary, /^Подтверждено оплачено:/)).toContainText(/4\s500,00/);
  expect(fixture.posts).toHaveLength(1);
});
