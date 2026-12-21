import { expect, test } from "@playwright/test";
import { QueryClient } from "@tanstack/react-query";
import {
  getOrderPaymentBreakdown, getOrderPromotion, orderQueryKeys, readParticipantOrders,
  rememberReviewedCalculation, shareOrderRows, type ListOrdersDto, type OrderPromotionSnapshot,
} from "@/entities/order";
import { orderApi } from "@/entities/order/api/orderApi";
import { createPrivateScope } from "@/shared/lib/query";
import { orderCalculation } from "./helpers/orderCalculation";

const promotion: OrderPromotionSnapshot = {
  code: "FIGURE500", originalGoodsAmount: "2000.00", discountAmount: "222.22",
  checkoutId: "2a957f1c-ec13-4c35-aaa2-ff758b175e87",
};
const calculation = orderCalculation({
  goodsAmount: "1777.78", deliveryAmount: "0.00", totalAmount: "1777.78",
  confirmedPaidAmount: "1000.00", remainingAmount: "777.78",
});
const row = { orderId: 42, product: { sellerId: 10 }, actualStatus: "DISPUTED",
  termsVersion: 1, promotion, calculation } as ListOrdersDto;
const plain = (value: string | null) => value?.replace(/\s/g, "");

test("each snapshot displays its own discount and server-calculated goods", () => {
  const second = { ...promotion, originalGoodsAmount: "2500.00", discountAmount: "277.78" };
  for (const [snapshot, goods, remaining, original, discount] of [
    [promotion, "1777.78", "777.78", "2000,00₽", "222,22₽"],
    [second, "2222.22", "1222.22", "2500,00₽", "277,78₽"],
  ] as const) {
    const order = { ...row, promotion: snapshot, calculation: {
      ...calculation, goodsAmount: goods, totalAmount: goods, remainingAmount: remaining,
    } };
    const display = getOrderPromotion(order);
    expect(plain(display?.originalLabel ?? null)).toBe(original);
    expect(plain(display?.discountLabel ?? null)).toBe(discount);
    expect(getOrderPaymentBreakdown(order)).toMatchObject({
      message: null, amounts: { goodsAmount: goods, totalAmount: goods, remainingAmount: remaining },
    });
  }
  expect(getOrderPromotion({ calculation })).toBeNull();
  expect(getOrderPromotion({ ...row, promotion: { ...promotion, checkoutId: null } })).toEqual(getOrderPromotion(row));
});

test("malformed snapshots cannot supply or reconstruct monetary values", () => {
  const unavailable = { code: promotion.code, originalLabel: null, discountLabel: null };
  for (const snapshot of [
    { code: promotion.code }, { ...promotion, discountAmount: 222.22 },
    { ...promotion, originalGoodsAmount: "-2000.00" }, { ...promotion, discountAmount: "222.221" },
    { ...promotion, discountAmount: "222.23" }, { ...promotion, discountAmount: "2001.00" },
    { ...promotion, discountAmount: null },
  ]) {
    const order = { ...row, promotion: snapshot as OrderPromotionSnapshot };
    expect(getOrderPromotion(order)).toEqual(unavailable);
    expect(getOrderPaymentBreakdown(order)).toMatchObject({ amounts: getOrderPaymentBreakdown(row).amounts, message: null });
  }
  for (const invalid of [null, {}, "FIGURE500", { ...promotion, code: [] }, { ...promotion, code: " " }]) {
    expect(getOrderPromotion({ ...row, promotion: invalid as OrderPromotionSnapshot })).toBeNull();
  }
  expect(getOrderPromotion({ ...row, calculation: null })).toEqual(unavailable);
  expect(getOrderPromotion({ ...row, calculation: { ...calculation, known: false } })).toEqual(unavailable);
  expect(getOrderPaymentBreakdown({}).legacy).toBe(true);
});

test("unknown delivery, free delivery, paid prepayment and zero remainder follow calculation", () => {
  const unknown = { ...row, calculation: { ...calculation, deliveryAmount: null, totalAmount: null, remainingAmount: null } };
  expect(getOrderPaymentBreakdown(unknown)).toMatchObject({ deliveryLabel: "Стоимость доставки уточнит продавец", amounts: { remainingAmount: null } });
  expect(getOrderPromotion(unknown)).toEqual(getOrderPromotion(row));
  expect(getOrderPaymentBreakdown(row)).toMatchObject({ deliveryLabel: "Бесплатно", amounts: { confirmedPaidAmount: "1000.00", remainingAmount: "777.78" } });
  const updated = { ...row, termsVersion: 2, calculation: { ...calculation, deliveryAmount: "100.00", totalAmount: "1877.78", remainingAmount: "877.78" } };
  const paid = { ...updated, termsVersion: 3, calculation: { ...updated.calculation, confirmedPaidAmount: "1877.78", remainingAmount: "0.00" } };
  expect(getOrderPaymentBreakdown(updated).amounts.remainingAmount).toBe("877.78");
  expect(getOrderPaymentBreakdown(paid).paymentBlock).toBe("Доплата не требуется");
  expect(getOrderPromotion(paid)).toEqual(getOrderPromotion(row));
});

test("promotion formatting is exact above Number.MAX_SAFE_INTEGER in each currency", () => {
  const amounts = { ...promotion, originalGoodsAmount: "9007199254740993.99", discountAmount: "0.98" };
  const money = { ...calculation, goodsAmount: "9007199254740993.01", totalAmount: "9007199254740993.01",
    confirmedPaidAmount: "0.00", remainingAmount: "9007199254740993.01" };
  for (const [currency, symbol] of [["RUB", "₽"], ["USD", "$"], ["EUR", "€"]] as const) {
    const order = { promotion: amounts, calculation: { ...money, currency } };
    expect(plain(getOrderPromotion(order)?.originalLabel ?? null)).toBe("9007199254740993,99" + symbol);
    expect(plain(getOrderPromotion(order)?.discountLabel ?? null)).toBe("0,98" + symbol);
    expect(plain(getOrderPaymentBreakdown(order).format("goodsAmount"))).toBe("9007199254740993,01" + symbol);
  }
});

test("private order snapshots keep the nullable group ID and reject a late account read", async () => {
  const client = new QueryClient();
  let account = 1;
  const scope = createPrivateScope(1, () => account === 1);
  const nextScope = createPrivateScope(2, () => account === 2);
  const key = scope.key(orderQueryKeys.customerOrders());
  const nextKey = nextScope.key(orderQueryKeys.customerOrders());
  const get = orderApi.getCustomerOrders;
  const newer = { ...row, termsVersion: 2, promotion: { ...promotion, checkoutId: null } };
  let finish!: (rows: ListOrdersDto[]) => void;
  try {
    orderApi.getCustomerOrders = async () => [newer];
    const rows = await readParticipantOrders(client, scope, "customer", scope.signal);
    client.setQueryData(key, rows);
    rememberReviewedCalculation(client, scope, newer, { caseId: 8 }, "customer");
    const late = shareOrderRows(client, scope, "customer")(rows, [row]);
    expect(late).toEqual([newer]);
    expect(client.getQueryData(key)).toEqual([newer]);
    orderApi.getCustomerOrders = () => new Promise(resolve => { finish = resolve; });
    const pending = readParticipantOrders(client, scope, "customer", scope.signal);
    account = 2;
    client.removeQueries({ queryKey: key });
    client.setQueryData(nextKey, [{ ...row, promotion: undefined }]);
    finish([row]);
    await expect(pending).rejects.toThrow();
    expect(client.getQueryData(key)).toBeUndefined();
    expect(client.getQueryData(nextKey)).toEqual([{ ...row, promotion: undefined }]);
  } finally {
    orderApi.getCustomerOrders = get;
    scope.dispose();
    nextScope.dispose();
    client.clear();
  }
});
