import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { connectDev } from "./backend.mjs";

type Dev = Awaited<ReturnType<typeof connectDev>>;
type Line = { productId: number; count: number };
let dev: Dev;

test.beforeAll(async () => {
  dev = await connectDev({ requireCheckout: true, includeAgents: true });
  dev.success(await dev.request("seller", "/transfer"));
  dev.success(await dev.request("seller", "/social-networks"));
});
test.afterAll(async () => { if (dev) await dev.save(); });
test.afterEach(async ({}, info) => {
  if (dev) {
    dev.manifest.checks.push({ scenario: info.title, result: info.status });
    await dev.save();
  }
});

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
  const created = dev.success(await dev.request("admin", "/admin/promocodes", {
    code, sellerId: dev.profiles.seller.id, currency: "RUB",
    minGoodsAmount: "4000.00", discountAmount: "500.00", expiresAt,
  }));
  dev.manifest.promos.push(created.id); await dev.save();
  return created;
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
  const beforeStock = await Promise.all(items.map(item => stock(item.productId)));
  const result = await preview(items);
  expect(result).toMatchObject({ code: null, sellerId: null, currency: null, eligibleGoodsAmount: null, discountAmount: "0.00" });
  expect(typeof result.quote).toBe("string");
  const key = randomUUID();
  const ids: number[] = dev.success(await book(body, result.quote, key));
  await remember(ids);
  expect(ids).toHaveLength(2);
  const firstStock = await Promise.all(items.map(item => stock(item.productId)));
  expect(firstStock[0]).toBe(beforeStock[0] - 2);
  expect(dev.success(await book(body, result.quote, key))).toEqual(ids);
  const afterStock = await Promise.all(items.map(item => stock(item.productId)));
  expect(afterStock).toEqual(firstStock);
  const booked = await Promise.all(ids.map((id: number) => dev.readOrder(id)));
  expect(booked.every(row => row.actualStatus === "BOOKED")).toBe(true);
  expect(booked.map(row => [row.product.id, row.product.availability, row.product.count])).toEqual([[limited,"PURCHASABLE",2],[preorder,"PREORDER",1]]);
  dev.manifest.checks.push({ scenario: "ordinary and preorder", ids, beforeStock, afterStock,
    rows: booked.map(row => ({ orderId: row.orderId, productId: row.product.id, status: row.actualStatus, calculation: row.calculation })) });
  expect((await orderIds()).filter((id: number) => !before.includes(id)).sort()).toEqual([...ids].sort());
});

test("promo split, foreign seller, concurrent replay and disabled promo preserve exactly one booking", async () => {
  const first = await dev.product("PURCHASABLE", { count: 5, price: 2000 });
  const second = await dev.product("PURCHASABLE", { count: 5, price: 2500 });
  const unrelated = await dev.product("EXTERNAL_PRODUCT", { count: null, price: 700, currency: "USD", externalUrl: "https://example.invalid/b2" }, "agent");
  const unrelatedStock = await stock(unrelated);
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
  const ids: number[] = dev.success(a);
  await remember(ids);
  expect(dev.success(b)).toEqual(ids);
  expect(ids).toHaveLength(3);
  for (const [index, productId] of [first, second, unrelated].entries()) {
    expect((await dev.readOrder(ids[index])).product.id).toBe(productId);
  }
  const readSelectedCart = async () => {
    const cart = dev.success(await dev.request("buyer", "/basket/find", { pageable: { size: 100, sortBy: "DATE_DESC" } }));
    return cart.filter((row: { product: { id: number } }) => items.some(item => item.productId === row.product.id));
  };
  expect(await readSelectedCart()).toEqual([]);
  const booked = await Promise.all(ids.map((id: number) => dev.readOrder(id)));
  dev.manifest.checks.push({ scenario: "promo concurrent replay", ids, beforeStock: [unrelatedStock, 5, 5], afterStock: await Promise.all(items.map(item => stock(item.productId))),
    rows: booked.map(row => ({ orderId: row.orderId, productId: row.product.id, status: row.actualStatus, promotion: row.promotion, calculation: row.calculation })) });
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
  expect(await Promise.all(items.map(item => stock(item.productId)))).toEqual([unrelatedStock, 4, 4]);
  expect(await readSelectedCart()).toMatchObject([{ product: { id: first }, count: 2 }]);
  expect((await orderIds()).filter((id: number) => !before.includes(id)).sort()).toEqual([...ids].sort());
  dev.success(await dev.request("buyer", `/basket?productId=${first}`, undefined, "DELETE"));
  expect(await readSelectedCart()).toEqual([]);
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
  const unavailable = dev.success(await dev.request(null, `/product/${second}`));
  dev.success(await dev.request("seller", `/product/${second}`, {
    name: unavailable.name, description: unavailable.description, price: unavailable.price, currency: "RUB", count: 0,
    availability: "PURCHASABLE", originality: "TEST", categoryIds: [132], imageIds: unavailable.imageIds ?? [],
  }, "PUT"));
  const rejected = await book(items.map(carrier), current.quote, randomUUID());
  expect(rejected).toMatchObject({ status: 400, data: { code: "OUT_OF_STOCK" } });
  expect(await Promise.all(items.map(item => stock(item.productId)))).toEqual([5, 0]);
  expect(await orderIds()).toEqual(before);
  dev.manifest.checks.push({ scenario: "unavailable second item", beforeStock: [5,0], afterStock: [5,0], status: rejected.status, code: rejected.data?.code });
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
  dev.manifest.checks.push({ scenario: "expired promotion", productId, beforeStock: [2], afterStock: [2], createdOrders: 0 });
});
