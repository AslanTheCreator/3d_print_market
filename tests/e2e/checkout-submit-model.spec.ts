import { expect, test } from "@playwright/test";
import { hasCreatedOrderIds } from "@/features/order-create/model/orderCreatePayload";
import { formatCheckoutMoney, checkoutMinorUnits, getDeliveryFieldErrors, getOrderDeliveryAddress, parseCheckoutQuote } from "@/entities/order";
import { orderFixture } from "./helpers/mobileAccount";

test("carrier checkout validates each delivery field and the complete response", () => {
  for (const carrier of ["OZON", "YANDEX", "RUSSIAN_POST"]) {
    for (const address of ["А", "А".repeat(2000)]) {
      expect(getDeliveryFieldErrors(carrier, address)).toEqual({ carrier: null, address: null });
    }
  }
  expect(getDeliveryFieldErrors("", "ПВЗ").carrier).toBeTruthy();
  for (const address of ["", "   ", "А".repeat(2001)]) {
    expect(getDeliveryFieldErrors("OZON", address).address).toBeTruthy();
  }
  expect(hasCreatedOrderIds([501, 502], 2)).toBe(true);
  for (const invalid of [null, 501, [], [501], [501, 501], [501, "502"], [501, 0], [501, 502.5]]) {
    expect(hasCreatedOrderIds(invalid, 2)).toBe(false);
  }
});

test("saved order address takes precedence and the legacy address remains available", () => {
  const { transfer } = orderFixture(1, "BOOKED", 1);
  expect(getOrderDeliveryAddress({ deliveryCarrier: "OZON", deliveryAddress: "ПВЗ 42", transfer: { ...transfer, currency: "RUB" } })).toBe("ПВЗ 42");
  expect(getOrderDeliveryAddress({ deliveryCarrier: null, deliveryAddress: null, transfer: { ...transfer, currency: "RUB" } })).toBe(transfer.address);
  expect(getOrderDeliveryAddress({ deliveryCarrier: "YANDEX", deliveryAddress: null, transfer: { ...transfer, currency: "RUB" } })).toBe("Не указан");
});

const request = { code: " figure500 ", items: [{ productId: 1, count: 2 }, { productId: 2, count: 1 }, { productId: 3, count: 1 }] };
const sellers = new Map([[1, 10], [2, 10], [3, 20]]);
const response = { code: "FIGURE500", sellerId: 10, currency: "RUB", eligibleGoodsAmount: "4500.00", discountAmount: "500.00", quote: "opaque", items: [
  { productId: 3, count: 1, currency: "USD", originalGoodsAmount: "99999999999999999.99", discountAmount: "0.00", goodsAmount: "99999999999999999.99" },
  { productId: 1, count: 2, currency: "RUB", originalGoodsAmount: "2000.00", discountAmount: "222.22", goodsAmount: "1777.78" },
  { productId: 2, count: 1, currency: "RUB", originalGoodsAmount: "2500.00", discountAmount: "277.78", goodsAmount: "2222.22" },
] };

test("preview accepts shuffled mixed-currency money without precision loss", () => {
  expect(parseCheckoutQuote(response, request, sellers)).toEqual(response);
  const amount = checkoutMinorUnits(response.items[0].goodsAmount)!;
  expect(amount.toString()).toBe("9999999999999999999");
  expect(formatCheckoutMoney(amount, "USD").replace(/\D/g, "")).toBe("9999999999999999999");
});

test("the sum of eligible lines can exceed the precision of one order line", () => {
  const grouped = { ...response, eligibleGoodsAmount: "180000000000000000.00", discountAmount: "1.00",
    items: [response.items[0], {
      ...response.items[1], originalGoodsAmount: "90000000000000000.00",
      discountAmount: "1.00", goodsAmount: "89999999999999999.00",
    }, {
      ...response.items[2], originalGoodsAmount: "90000000000000000.00",
      discountAmount: "0.00", goodsAmount: "90000000000000000.00",
    }],
  };
  expect(parseCheckoutQuote(grouped, request, sellers)).toEqual(grouped);
});

test("preview rejects mismatched selection, malformed money and contradictory discount", () => {
  for (const invalid of [{ ...response, quote: "" }, { ...response, quote: "old\nnew" },
    { ...response, quote: " opaque " }, { ...response, discountAmount: 500 },
    { ...response, discountAmount: "499.99" }, { ...response, items: [response.items[1], response.items[1], response.items[2]] },
    { ...response, items: [{ ...response.items[0], goodsAmount: "9.99" }, ...response.items.slice(1)] },
    { ...response, items: [{ ...response.items[0], count: 2 }, ...response.items.slice(1)] }]) {
    expect(parseCheckoutQuote(invalid, request, sellers)).toBeNull();
  }
});
