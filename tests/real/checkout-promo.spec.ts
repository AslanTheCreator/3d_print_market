import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { connectDev } from "./backend.mjs";

type Dev = Awaited<ReturnType<typeof connectDev>>;
type Line = { productId: number; count: number };
let dev: Dev;

test.beforeAll(async () => {
  dev = await connectDev({ requireCheckout: true });
  for (const role of ["seller", "admin"] as const) {
    const transfers = await dev.request(role, "/transfer");
    if (transfers.status === 404 && transfers.data?.code === "TRANSFER_NOT_FOUND") {
      dev.success(await dev.request(role, "/transfer", { sending: "PRODUCT_PICKUP", price: 0, currency: "RUB" }));
    } else {
      dev.success(transfers);
    }
    const links = await dev.request(role, "/social-networks");
    if (links.status === 404 && links.data?.code === "SOCIAL_NETWORK_NOT_FOUND") {
      dev.success(await dev.request(role, "/social-networks", {
        type: "TELEGRAM", login: "https://t.me/figurzilla_f15f16_fixture",
      }));
    } else {
      dev.success(links);
    }
  }
});
test.afterAll(async () => { if (dev) await dev.save(); });

const carrier = ({ productId, count }: Line) => ({
  productId, count, deliveryCarrier: "YANDEX", deliveryAddress: `Synthetic pickup ${dev.marker}`, comment: dev.marker,
});
async function preview(items: Line[], code?: string) {
  return dev.success(await dev.request("buyer", "/order/promo/preview", { items, ...(code ? { code } : {}) }));
}

function book(body: ReturnType<typeof carrier>[] | object[], quote: string, key: string, code?: string) {
  return dev.request("buyer", "/order/BOOKED", body, "POST", undefined, {
    "X-Checkout-Quote": quote, "Idempotency-Key": key, ...(code ? { "X-Promo-Code": code } : {}),
  });
}

async function orderIds() {
  const orders = dev.success(await dev.request("buyer", "/order/customer"));
  return orders.map((order: { orderId: number }) => order.orderId);
}

async function stock(id: number) {
  return dev.success(await dev.request(null, `/product/${id}`)).count;
}

async function remember(ids: number[]) {
  dev.manifest.orders.push(...ids);
  await dev.save();
}

async function promo(code: string, expiresAt = new Date(Date.now() + 600_000).toISOString()) {
  return dev.success(await dev.request("admin", "/admin/promocodes", {
    code, sellerId: dev.profiles.seller.id, currency: "RUB",
    minGoodsAmount: "4000.00", discountAmount: "500.00", expiresAt,
  }));
}

test("plain legacy batch books a limited item and a preorder with one UUID", async () => {
  const limited = await dev.product("PURCHASABLE", { count: 5, price: 2000 });
  const preorder = await dev.product("PREORDER", { price: 2500, prepaymentAmount: 600 });
  const items = [{ productId: limited, count: 2 }, { productId: preorder, count: 1 }];
  const delivery = dev.success(await dev.request("buyer", `/order?productId=${limited}`));
  expect(delivery.addresses.length).toBeGreaterThan(0);
  expect(delivery.sellerTransfers.length).toBeGreaterThan(0);
  const body = items.map(item => ({ ...item, addressId: delivery.addresses[0].id,
    transferId: delivery.sellerTransfers[0].id, comment: dev.marker }));
  const before = await orderIds();
  const result = await preview(items);
  expect(result).toMatchObject({ code: null, sellerId: null, currency: null, eligibleGoodsAmount: null, discountAmount: "0.00" });
  expect(typeof result.quote).toBe("string");
  const key = randomUUID();
  const ids = dev.success(await book(body, result.quote, key));
  await remember(ids);
  expect(dev.success(await book(body, result.quote, key))).toEqual(ids);
  expect(await stock(limited)).toBe(3);
  expect((await orderIds()).filter((id: number) => !before.includes(id)).sort()).toEqual([...ids].sort());
});

test("promo split, foreign seller, concurrent replay and disabled promo preserve exactly one booking", async () => {
  const first = await dev.product("PURCHASABLE", { count: 5, price: 2000 });
  const second = await dev.product("PURCHASABLE", { count: 5, price: 2500 });
  const unrelated = await dev.product("PURCHASABLE", { count: 5, price: 700, currency: "USD" }, "admin");
  const items = [unrelated, second, first].map(productId => ({ productId, count: 1 }));
  const code = `F15-${randomUUID().slice(0, 12).toUpperCase()}`;
  const created = await promo(code);
  const body = items.map(carrier);
  for (const { productId } of items) {
    dev.success(await dev.request("buyer", `/basket?productId=${productId}&count=1`, undefined, "POST"));
  }
  const before = await orderIds();
  const result = await preview(items, code.toLowerCase());
  expect(result).toMatchObject({ code, eligibleGoodsAmount: "4500.00", discountAmount: "500.00" });
  expect(result.items.map((line: { productId: number; discountAmount: string }) =>
    [line.productId, line.discountAmount])).toEqual([[first, "222.22"], [second, "277.78"], [unrelated, "0.00"]]);
  expect(result.items.map((line: { currency: string }) => line.currency)).toEqual(["RUB", "RUB", "USD"]);
  const key = randomUUID();
  const [a, b] = await Promise.all([book(body, result.quote, key, code), book(body, result.quote, key, code)]);
  const ids = dev.success(a);
  await remember(ids);
  expect(dev.success(b)).toEqual(ids);
  expect(ids).toHaveLength(3);
  for (const [index, productId] of [first, second, unrelated].entries()) {
    expect((await dev.readOrder(ids[index])).product.id).toBe(productId);
  }
  const readSelectedCart = async () => {
    const cart = dev.success(await dev.request("buyer", "/basket/find", { page: 0, size: 100 }));
    return cart.filter((row: { product: { id: number } }) => items.some(item => item.productId === row.product.id));
  };
  expect(await readSelectedCart()).toEqual([]);
  dev.success(await dev.request("buyer", `/basket?productId=${first}&count=2`, undefined, "POST"));
  dev.success(await dev.request("admin", `/admin/promocodes/${created.id}/status`, { enabled: false }, "PATCH"));
  expect(dev.success(await book(body, result.quote, key, code))).toEqual(ids);
  expect(await book(body, result.quote, randomUUID(), code)).toMatchObject({
    status: 400, data: { code: "PROMO_CODE_DISABLED" },
  });
  const changed = body.map((item, index) => index ? item : { ...item, comment: dev.marker + "-conflict" });
  expect(await book(changed, result.quote, key, code)).toMatchObject({
    status: 409, data: { code: "CHECKOUT_REQUEST_KEY_CONFLICT" },
  });
  expect(await Promise.all(items.map(item => stock(item.productId)))).toEqual([4, 4, 4]);
  expect(await readSelectedCart()).toMatchObject([{ product: { id: first }, count: 2 }]);
  expect((await orderIds()).filter((id: number) => !before.includes(id)).sort()).toEqual([...ids].sort());
});

test("stale price and invalid second line reject the whole batch", async () => {
  const first = await dev.product("PURCHASABLE", { count: 5, price: 1000 });
  const second = await dev.product("PURCHASABLE", { count: 5, price: 2500 });
  const items = [first, second].map(productId => ({ productId, count: 1 }));
  const before = await orderIds();
  const old = await preview(items);
  const original = dev.success(await dev.request(null, `/product/${first}`));
  dev.success(await dev.request("seller", `/product/${first}`, {
    name: original.name, description: original.description, price: 1100, currency: "RUB", count: original.count,
    availability: "PURCHASABLE", originality: "TEST", categoryIds: [132], imageIds: original.imageIds ?? [],
  }, "PUT"));
  expect(await book(items.map(carrier), old.quote, randomUUID())).toMatchObject({
    status: 409, data: { code: "CHECKOUT_QUOTE_STALE" },
  });
  const current = await preview(items);
  const invalidDelivery = items.map(carrier).map((line, index) => index ? { ...line, deliveryAddress: "" } : line);
  expect(await book(invalidDelivery, current.quote, randomUUID())).toMatchObject({
    status: 400, data: { code: "INVALID_TRANSFER" },
  });
  expect(await Promise.all(items.map(item => stock(item.productId)))).toEqual([5, 5]);
  expect(await orderIds()).toEqual(before);
});

test("a promotion expiring after preview rejects a new booking", async () => {
  const productId = await dev.product("PURCHASABLE", { count: 2, price: 4500 });
  const items = [{ productId, count: 1 }];
  const code = `F15-${randomUUID().slice(0, 12).toUpperCase()}`;
  const created = await promo(code, new Date(Date.now() + 8_000).toISOString());
  const before = await orderIds();
  const quote = await preview(items, code);
  await expect.poll(async () => dev.success(await dev.request("admin", `/admin/promocodes/${created.id}`)).status,
    { timeout: 15_000 }).toBe("EXPIRED");
  expect(await book(items.map(carrier), quote.quote, randomUUID(), code)).toMatchObject({
    status: 400, data: { code: "PROMO_CODE_EXPIRED" },
  });
  expect(await stock(productId)).toBe(2);
  expect(await orderIds()).toEqual(before);
});
