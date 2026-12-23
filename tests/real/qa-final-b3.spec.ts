import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { expect, test, type Browser } from "@playwright/test";
import { connectDev } from "./backend.mjs";
import { blockExternalTelemetry } from "./network";

type Dev = Awaited<ReturnType<typeof connectDev>>;
type Role = "buyer" | "seller";
type Fixture = { id: number; product: number; initialStock: number | null };
type Row = {
  orderId: number; actualStatus: string; termsVersion: number; canCancel: boolean;
  hasConfirmedPayment: boolean; paymentProofImageId: number | null;
  deliveryCarrier: string; deliveryAddress: string;
  product: { id: number; sellerId: number };
  calculation: { known: boolean; scale: number; goodsAmount: string; deliveryAmount: string | null;
    totalAmount: string | null; confirmedPaidAmount: string; remainingAmount: string | null };
};
let dev: Dev;
let runStarted = false;
let category: number;
const api = "http://localhost:8081";
const prefixes = { buyer: "CODEX_TEST_SELLER", seller: "CODEX_TEST_BUYER" };

test.beforeEach(async () => {
  runStarted = false;
  const config = await fetch("http://localhost:3000/api/config");
  expect((await config.json()).apiUrl).toBe(api);
  dev = await connectDev({ requireCheckout: true });
  runStarted = true;
  const tree = dev.success(await dev.request(null, "/categories"));
  function flatten(items: { id: number; childs?: typeof items }[]): number[] {
    return items.flatMap(item => [item.id, ...flatten(item.childs ?? [])]);
  }
  const categories = flatten(tree);
  expect(categories).toContain(32);
  category = 32;
  dev.manifest.checks.push({ actors: Object.fromEntries(Object.entries(dev.profiles).map(([role, p]) => [role, { id: p.id, role: p.role }])) });
  await dev.save();
});

test.afterEach(async ({}, info) => {
  if (!runStarted) return;
  // Disable only promotions created and recorded by this test.
  for (const id of dev.manifest.promos) {
    const result = await dev.request("admin", `/admin/promocodes/${id}/status`, { enabled: false }, "PATCH");
    dev.manifest.checks.push({ cleanupPromo: id, status: result.status });
    await dev.save();
    expect(result.status).toBe(200);
  }
  dev.manifest.checks.push({ scenario: info.title, status: info.status });
  await dev.save();
});

function minor(value: string) {
  expect(typeof value).toBe("string");
  expect(value).toMatch(/^\d+\.\d{2}$/);
  return BigInt(value.replace(".", ""));
}
async function stock(product: number): Promise<number | null> {
  return dev.success(await dev.request(null, `/product/${product}`)).count;
}
async function control(f: Fixture, label: string, expected?: string): Promise<Row> {
  const buyer: Row = await dev.readOrder(f.id, "buyer"), seller: Row = await dev.readOrder(f.id, "seller");
  const snapshot = (r: Row) => ({ id: r.orderId, product: r.product.id, status: r.actualStatus,
    version: r.termsVersion, calculation: r.calculation, proof: r.paymentProofImageId });
  const currentStock = await stock(f.product);
  dev.manifest.checks.push({ label, buyer: snapshot(buyer), seller: snapshot(seller), initialStock: f.initialStock, stock: currentStock });
  await dev.save();
  expect(snapshot(buyer)).toEqual(snapshot(seller));
  expect(buyer.product.sellerId).toBe(dev.profiles.seller.id);
  expect(buyer.calculation.known).toBe(true);
  expect(buyer.calculation.scale).toBe(2);
  if (buyer.calculation.deliveryAmount !== null) {
    const c = buyer.calculation;
    expect(minor(c.totalAmount!)).toBe(minor(c.goodsAmount) + minor(c.deliveryAmount!));
    expect(minor(c.remainingAmount!)).toBe(minor(c.totalAmount!) - minor(c.confirmedPaidAmount));
  }
  if (expected) expect(buyer.actualStatus).toBe(expected);
  return buyer;
}
async function product(prepayment?: number, price = 100) {
  return dev.product(prepayment === undefined ? "PURCHASABLE" : "PREORDER", {
    price, count: 8, categoryIds: [category], originality: "ORIGINAL",
    ...(prepayment === undefined ? {} : { prepaymentAmount: prepayment }),
  });
}
async function promo(discount: string, minimum = "0.00") {
  const code = `B3-${randomUUID()}`.toUpperCase();
  const result = await dev.request("admin", "/admin/promocodes", {
    code, sellerId: dev.profiles.seller.id, currency: "RUB", minGoodsAmount: minimum,
    discountAmount: discount, expiresAt: new Date(Date.now() + 3600000).toISOString(),
  });
  const created = dev.success(result);
  dev.manifest.promos.push(created.id); await dev.save();
  return code;
}
async function book(products: number[], code?: string) {
  const before = await Promise.all(products.map(stock));
  const items = products.map(productId => ({ productId, count: 1 }));
  const preview = await dev.request("buyer", "/order/promo/preview", { items, ...(code && { code }) });
  if (preview.status >= 400) {
    await dev.save();
    return { fixtures: [], rejection: { status: preview.status, code: preview.data?.code } };
  }
  const response = await dev.request("buyer", "/order/BOOKED", items.map(item => ({
    ...item, deliveryCarrier: "YANDEX", deliveryAddress: `Synthetic pickup ${dev.marker}`, comment: dev.marker,
  })), "POST", undefined, {
    "X-Checkout-Quote": preview.data.quote, "Idempotency-Key": randomUUID(), ...(code && { "X-Promo-Code": code }),
  });
  if (response.status >= 400) {
    await dev.save();
    return { fixtures: [], rejection: { status: response.status, code: response.data?.code } };
  }
  const ids: number[] = dev.success(response);
  dev.manifest.orders.push(...ids); await dev.save();
  expect(ids).toHaveLength(products.length);
  const fixtures = ids.map((id, i) => ({ id, product: products[i], initialStock: before[i] }));
  for (const f of fixtures) await control(f, "booked", "BOOKED");
  return { fixtures, rejection: undefined };
}
async function booked(prepayment?: number) {
  const result = await book([await product(prepayment)]);
  expect(result.rejection).toBeUndefined();
  return result.fixtures[0];
}
async function step(f: Fixture, status: string, role: Role, expected = status) {
  const query = new URLSearchParams({ comment: dev.marker, ...(status === "ON_THE_WAY" && { deliveryUrl: "https://example.invalid/b3" }) });
  dev.success(await dev.request(role, `/order/${f.id}/${status}?${query}`, undefined, "POST"));
  return control(f, `${role} ${status}`, expected);
}
async function delivery(f: Fixture, amount: string) {
  const before = await control(f, "before delivery");
  dev.success(await dev.request("seller", `/order/${f.id}/delivery`, {
    expectedVersion: before.termsVersion, carrier: before.deliveryCarrier, address: before.deliveryAddress,
    deliveryAmount: amount, reason: dev.marker,
  }, "PUT"));
  const after = await control(f, "after delivery");
  expect(after.termsVersion).toBeGreaterThan(before.termsVersion);
  expect(after.calculation.deliveryAmount).toBe(amount);
  return after;
}
async function pay(f: Fixture, stage: "prepayment" | "full", expected: string) {
  const before = await control(f, "before payment");
  const imageId = await dev.upload(f.id);
  dev.success(await dev.request("buyer", `/order/${f.id}/payments/${stage}`, { expectedVersion: before.termsVersion, imageId }));
  const submitted = await control(f, "payment evidence submitted", stage === "full" ? "AWAITING_PAYMENT_APPROVAL" : "AWAITING_PREPAYMENT_APPROVAL");
  expect(submitted.termsVersion).toBeGreaterThan(before.termsVersion);
  dev.success(await dev.request("seller", `/order/${f.id}/payments/review/approve`, { expectedVersion: submitted.termsVersion }));
  const after = await control(f, "payment approved", expected);
  expect(after.termsVersion).toBeGreaterThan(submitted.termsVersion);
  return after;
}
async function browserOrder(browser: Browser, role: Role, width: number, f: Fixture) {
  const context = await browser.newContext({ viewport: { width, height: 900 } });
  const page = await context.newPage();
  await blockExternalTelemetry(page);
  const writes: string[] = [];
  const writeResponses: { path: string; status: number }[] = [];
  const cartReads: { status: number; availableCount?: number | null }[] = [];
  page.on("request", r => {
    const url = new URL(r.url());
    if (url.origin === api && r.method() === "POST" && url.pathname.startsWith("/order/")) writes.push(url.pathname);
  });
  page.on("response", async r => {
    const url = new URL(r.url());
    if (url.origin === api && r.request().method() === "POST" && url.pathname.startsWith("/order/")) {
      writeResponses.push({ path: url.pathname, status: r.status() });
    }
    if (url.origin !== api || url.pathname !== "/basket/find" || !r.ok()) return;
    try {
      const items = await r.json() as { product: { id: number }; availableCount: number | null }[];
      const item = items.find(row => row.product.id === f.product);
      cartReads.push({ status: r.status(), availableCount: item?.availableCount });
    } catch { /* The cart read may be aborted during navigation. */ }
  });
  const path = role === "buyer" ? "/dashboard/purchase" : "/dashboard/sales";
  await page.goto(`/auth/login?redirect=${encodeURIComponent(path)}`);
  await page.waitForFunction(() => {
    const form = document.querySelector("form");
    return form && Object.keys(form).some(key => key.startsWith("__reactProps$"));
  });
  try {
    await page.getByLabel(/^Email/).fill(process.env[`${prefixes[role]}_LOGIN`]!);
    await page.getByLabel(/^Пароль/).fill(process.env[`${prefixes[role]}_PASSWORD`]!);
  } catch { await context.close(); throw new Error("DEV login fields unavailable"); }
  await page.getByRole("button", { name: "Войти", exact: true }).click();
  await expect(page).toHaveURL(`http://localhost:3000${path}`);
  const list = page.locator('[data-testid="desktop-orders"]:visible, [data-testid="mobile-orders"]:visible');
  const detail = list.getByRole("button", { name: `Подробнее о заказе №${f.id}`, exact: true }).first();
  await detail.click();
  const row = width === 393 ? page.getByRole("article", { name: `Заказ №${f.id}`, exact: true }) :
    detail.locator('xpath=ancestor::*[contains(concat(" ",normalize-space(@class)," ")," MuiPaper-root ")][1]');
  return { context, page, detail, row, writes, writeResponses, cartReads, dialog: page.getByRole("dialog", { name: `Детали заказа №${f.id}` }) };
}
async function browserAssembly(browser: Browser, f: Fixture) {
  for (const [role, width] of [["buyer", 393], ["seller", 1280]] as const) {
    const b = await browserOrder(browser, role, width, f);
    try {
      await expect(b.dialog.getByText("Собирается", { exact: true }).first()).toBeVisible();
      await expect(b.dialog.getByTestId("order-payment-breakdown").getByText(/^Осталось оплатить:/)).toContainText("0,00");
      await expect(b.dialog.getByRole("button", { name: "Подтвердить оплату", exact: true })).toHaveCount(0);
      await b.dialog.getByRole("button", { name: "Закрыть детали заказа" }).click();
      await expect(b.row.getByRole("button", { name: "Подтвердить оплату", exact: true })).toHaveCount(0);
      if (role === "seller") {
        await expect(b.row.getByRole("button", { name: "Отправить товар", exact: true })).toBeVisible();
      }
      expect(b.writes).toEqual([]);
      dev.manifest.checks.push({ browser: "assembly", role, width, id: f.id, status: "PASS" }); await dev.save();
    } finally { await b.context.close(); }
  }
}

test("F19-A ordinary paid lifecycle", async ({ browser }) => {
  const f = await booked();
  await delivery(f, "12.34");
  await step(f, "AWAITING_PREPAYMENT", "seller", "AWAITING_PAYMENT");
  const paid = await pay(f, "full", "ASSEMBLING");
  expect(paid.calculation.confirmedPaidAmount).toBe("112.34");
  expect(paid.calculation.remainingAmount).toBe("0.00");
  await browserAssembly(browser, f);
  await step(f, "ON_THE_WAY", "seller");
  await step(f, "COMPLETED", "buyer");
});

for (const variant of ["positive remainder", "fully covered", "delivery change"] as const) {
  test(`F19-A preorder ${variant}`, async ({ browser }) => {
    const f = await booked(variant === "positive remainder" ? 25 : 100);
    await delivery(f, variant === "fully covered" ? "0.00" : "10.00");
    await step(f, "AWAITING_PREPAYMENT", "seller");
    const row = await pay(f, "prepayment", variant === "fully covered" ? "ASSEMBLING" : "AWAITING_PAYMENT");
    expect(row.calculation.confirmedPaidAmount).toBe(variant === "positive remainder" ? "25.00" : "100.00");
    expect(row.calculation.remainingAmount).toBe(variant === "positive remainder" ? "85.00" : variant === "delivery change" ? "10.00" : "0.00");
    if (variant === "positive remainder") {
      expect((await pay(f, "full", "ASSEMBLING")).calculation.confirmedPaidAmount).toBe("110.00");
    } else if (variant === "delivery change") {
      const after = await delivery(f, "0.00");
      expect(after.actualStatus).toBe("ASSEMBLING");
      expect(after.calculation.remainingAmount).toBe("0.00");
      const imageId = await dev.upload(f.id);
      const stale = await dev.request("buyer", `/order/${f.id}/payments/full`, { expectedVersion: row.termsVersion, imageId });
      expect(stale.status).toBeGreaterThanOrEqual(400);
      expect((await control(f, "stale payment rejected", "ASSEMBLING")).termsVersion).toBe(after.termsVersion);
    }
    await browserAssembly(browser, f);
    await step(f, "ON_THE_WAY", "seller");
  });
}

async function freeFixture(group = false): Promise<Fixture[]> {
  const ids = group ? [await product(undefined, 1), await product(undefined, 1000)] : [await product(undefined, 0)];
  const code = group ? await promo("1000.99", "1001.00") : undefined;
  const result = await book(ids, code);
  expect(result.rejection).toBeUndefined();
  for (const f of result.fixtures.slice(0, 1)) {
    await delivery(f, "0.00");
    const row = await step(f, "AWAITING_PREPAYMENT", "seller", "ASSEMBLING");
    expect(row.calculation.totalAmount).toBe("0.00");
    expect(row.calculation.confirmedPaidAmount).toBe("0.00");
    expect(row.calculation.remainingAmount).toBe("0.00");
    expect(row.paymentProofImageId).toBeNull();
  }
  return result.fixtures;
}
test("F19-B legal zero-price and rounded allocation probes", async () => {
  const zero = await dev.request("seller", "/products", {
    name: `[ТЕСТ ${dev.marker}] zero price`, description: "Synthetic B3 zero price probe", price: 0,
    count: 8, currency: "RUB", originality: "ORIGINAL", availability: "PURCHASABLE", categoryIds: [category], imageIds: [],
  });
  if (zero.status < 300) {
    const id = dev.success(zero);
    expect(Number.isSafeInteger(id)).toBe(true);
    dev.manifest.products.push(id); await dev.save();
    const attempt = await book([id]);
    dev.manifest.checks.push({ probe: "zero price booking", rejection: attempt.rejection ?? null }); await dev.save();
    for (const f of attempt.fixtures) {
      await delivery(f, "0.00");
      await step(f, "AWAITING_PREPAYMENT", "seller", "ASSEMBLING");
    }
  } else {
    dev.manifest.checks.push({ probe: "zero price product", status: zero.status, code: zero.data?.code }); await dev.save();
  }
  const small = await product(undefined, 1), large = await product(undefined, 1000);
  const code = await promo("1000.99");
  const preview = await dev.request("buyer", "/order/promo/preview", {
    code, items: [{ productId: small, count: 1 }, { productId: large, count: 1 }],
  });
  const items = preview.status < 300 ? preview.data.items.map((item: {
    productId: number; originalGoodsAmount: string; discountAmount: string; goodsAmount: string;
  }) => ({ productId: item.productId, originalGoodsAmount: item.originalGoodsAmount, discountAmount: item.discountAmount, goodsAmount: item.goodsAmount })) : [];
  dev.manifest.checks.push({ probe: "rounding with discount strictly below group total", status: preview.status, code: preview.data?.code, items }); await dev.save();
  if (items.some((item: { goodsAmount: string }) => minor(item.goodsAmount) === BigInt(0))) {
    const attempt = await book([small, large], code);
    dev.manifest.checks.push({ probe: "rounded free position booking", rejection: attempt.rejection ?? null }); await dev.save();
    for (const f of attempt.fixtures) {
      await delivery(f, "0.00");
      await step(f, "AWAITING_PREPAYMENT", "seller", f.product === small ? "ASSEMBLING" : "AWAITING_PAYMENT");
    }
  }
});
async function cancel(f: Fixture, role: Role, group = false) {
  return dev.request(role, `/order/${f.id}/CANCELLED`, { comment: dev.marker, ...(group && { cancelPromoGroup: true }) });
}
async function rejectRepeat(f: Fixture, call: () => Promise<{ status: number }>, expected: string) {
  const before = await stock(f.product);
  const repeat = await call();
  await control(f, "repeat operation", expected);
  expect(repeat.status).toBeGreaterThanOrEqual(400);
  expect(await stock(f.product)).toBe(before);
}
for (const role of ["buyer", "seller"] as const) {
  test(`F19-B free direct cancellation by ${role}`, async ({ browser }) => {
    const [f] = await freeFixture();
    await browserAssembly(browser, f);
    dev.success(await cancel(f, role));
    await control(f, "direct cancellation", "CANCELLED");
    expect(await stock(f.product)).toBe(f.initialStock);
    await rejectRepeat(f, () => cancel(f, role), "CANCELLED");
  });
}
for (const outcome of ["CANCELLED", "REJECTED"] as const) {
  test(`F19-B free cancellation request ${outcome}`, async () => {
    const [f] = await freeFixture();
    const c = await dev.open(f.id, "CANCELLATION_REQUEST");
    const shipment = await dev.request("seller", `/order/${f.id}/ON_THE_WAY?deliveryUrl=https%3A%2F%2Fexample.invalid%2Fb3&comment=B3`, undefined, "POST");
    expect(shipment.status).toBeGreaterThanOrEqual(400);
    const target = outcome === "CANCELLED" ? "CANCELLED" : "ASSEMBLING";
    await dev.resolve(c.orderCase.id, outcome, target, f.id);
    await control(f, "admin cancellation request resolved", target);
    expect(await stock(f.product)).toBe(outcome === "CANCELLED" ? f.initialStock : f.initialStock! - 1);
    await rejectRepeat(f, () => dev.request("admin", `/admin/actions/order-cases/${c.orderCase.id}/resolve?outcome=${outcome}&comment=B3`, undefined, "POST"), target);
  });
}
for (const [status, role, outcome] of [
  ["ASSEMBLING", "buyer", "BUYER"], ["ASSEMBLING", "seller", "BUYER"],
  ["ON_THE_WAY", "buyer", "SELLER"], ["ON_THE_WAY", "seller", "BUYER"],
] as const) test(`F19-B dispute ${status} ${role} ${outcome}`, async () => {
  const [f] = await freeFixture();
  if (status === "ON_THE_WAY") await step(f, status, "seller");
  const c = await dev.open(f.id, "DISPUTE", role);
  expect(c.caseImages).toEqual([]);
  await control(f, "free dispute opened", "DISPUTED");
  if (status === "ASSEMBLING") {
    const denied = await dev.request("admin", `/admin/actions/order-cases/${c.orderCase.id}/resolve?outcome=SELLER&comment=B3`, undefined, "POST");
    expect([denied.status, denied.data?.code]).toEqual([400, "ORDER_CASE_INVALID_OUTCOME"]);
    await control(f, "seller outcome rejected before shipment", "DISPUTED");
  }
  const target = outcome === "BUYER" ? "FAILED" : "COMPLETED";
  await dev.resolve(c.orderCase.id, outcome, target, f.id);
  await control(f, "free dispute resolved", target);
  expect(await stock(f.product)).toBe(status === "ASSEMBLING" && outcome === "BUYER" ? f.initialStock : f.initialStock! - 1);
  await rejectRepeat(f, () => dev.request("admin", `/admin/actions/order-cases/${c.orderCase.id}/resolve?outcome=${outcome}&comment=B3`, undefined, "POST"), target);
});

test("F19-B free shipment and receipt", async () => {
  const [f] = await freeFixture();
  await step(f, "ON_THE_WAY", "seller"); await step(f, "COMPLETED", "buyer");
});

test("F19-B F18 rounded free position in group", async () => {
  const fixtures = await freeFixture(true);
  const result = await cancel(fixtures[0], "buyer");
  expect(result.status).toBe(409);
  dev.success(await cancel(fixtures[0], "buyer", true));
  for (const f of fixtures) {
    await control(f, "free group cancelled", "CANCELLED");
    expect(await stock(f.product)).toBe(f.initialStock);
  }
  for (const f of fixtures) await rejectRepeat(f, () => cancel(fixtures[0], "buyer", true), "CANCELLED");
});

test("F19 concurrent cancellation versus payment submission", async () => {
  const f = await booked();
  await delivery(f, "0.00");
  const row = await step(f, "AWAITING_PREPAYMENT", "seller", "AWAITING_PAYMENT");
  const imageId = await dev.upload(f.id);
  // A second login provides an independent authenticated session for payment.
  const session = await dev.request(null, "/auth/login", { mail: process.env.CODEX_TEST_SELLER_LOGIN, password: process.env.CODEX_TEST_SELLER_PASSWORD });
  const token = dev.success(session).access_token;
  const payment = async () => {
    const response = await fetch(`${api}/order/${f.id}/payments/full`, {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ expectedVersion: row.termsVersion, imageId }), signal: AbortSignal.timeout(20_000),
    });
    dev.manifest.checks.push({ role: "buyer second session", method: "POST", path: `/order/${f.id}/payments/full`, status: response.status }); await dev.save();
    return { status: response.status };
  };
  const results = await Promise.all([cancel(f, "buyer"), payment()]);
  const after = await control(f, "race cancellation/payment");
  expect(results.some(r => r.status < 300)).toBe(true);
  expect(["CANCELLED", "AWAITING_PAYMENT_APPROVAL"]).toContain(after.actualStatus);
  expect(await stock(f.product)).toBe(after.actualStatus === "CANCELLED" ? f.initialStock : f.initialStock! - 1);
});

test("F19 concurrent free cancellation versus shipment", async () => {
  const [f] = await freeFixture();
  const results = await Promise.all([cancel(f, "buyer"), dev.request("seller", `/order/${f.id}/ON_THE_WAY?deliveryUrl=https%3A%2F%2Fexample.invalid%2Fb3&comment=B3`, undefined, "POST")]);
  const after = await control(f, "race cancel/ship");
  expect(results.filter(r => r.status < 300)).toHaveLength(1);
  expect(["CANCELLED", "ON_THE_WAY"]).toContain(after.actualStatus);
  expect(await stock(f.product)).toBe(after.actualStatus === "CANCELLED" ? f.initialStock : f.initialStock! - 1);
});

test("F19 concurrent dispute opening versus shipment", async () => {
  const [f] = await freeFixture();
  const results = await Promise.all([
    dev.request("buyer", `/order/orders/${f.id}/DISPUTED?comment=B3`, undefined, "POST"),
    dev.request("seller", `/order/${f.id}/ON_THE_WAY?deliveryUrl=https%3A%2F%2Fexample.invalid%2Fb3&comment=B3`, undefined, "POST"),
  ]);
  const cases = await dev.cases(f.id);
  for (const c of cases) dev.manifest.cases.push(c.orderCase.id);
  await dev.save();
  const after = await control(f, "race dispute/ship");
  expect(results.some(r => r.status < 300)).toBe(true);
  expect(cases.filter((c: { orderCase: { state: string } }) => c.orderCase.state === "OPEN").length).toBeLessThanOrEqual(1);
  expect(["DISPUTED", "ON_THE_WAY"]).toContain(after.actualStatus);
  if (after.actualStatus === "DISPUTED") expect(cases).toHaveLength(1);
  expect(await stock(f.product)).toBe(f.initialStock! - 1);
});

// SQL is only used to age the explicitly marked orders from this scenario.
function sql(query: string) {
  return execFileSync("docker", ["exec", "-i", "postgres-with-cron", "sh", "-c",
    'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At'], { input: query, encoding: "utf8" }).trim();
}
async function ageOwn(fixtures: Fixture[]) {
  const ids = fixtures.map(f => f.id);
  const products = fixtures.map(f => f.product);
  expect([...ids, ...products, dev.profiles.seller.id, dev.profiles.buyer.id].every(id => Number.isSafeInteger(id) && id > 0)).toBe(true);
  const marker = dev.marker.replaceAll("'", "''");
  const owned = `id in (${ids.join(",")}) and seller_id=${dev.profiles.seller.id} and customer_id=${dev.profiles.buyer.id} and product_id in (${products.join(",")}) and exists(select 1 from product p where p.id="order".product_id and p.name like '%${marker}%')`;
  const initial = sql(`select id,created_at,status,product_id from "order" where ${owned} order by id;`);
  expect(initial.split("\n")).toHaveLength(fixtures.length);
  dev.manifest.checks.push({ schedulerOriginal: initial }); await dev.save();
  const updated = sql(`with updated as (update "order" set created_at=now()-interval '25 hours' where ${owned} returning id) select count(*) from updated;`);
  dev.manifest.checks.push({ schedulerUpdatedRows: updated }); await dev.save();
  expect(updated).toBe(String(fixtures.length));
}
test("F19-C scheduler expires own bookings and preserves fresh and non-booked orders", async ({ browser }) => {
  test.setTimeout(780_000);
  const expired = await booked(), fresh = await booked(), other = await booked(), preorder = await booked(25);
  const code = await promo("1.00", "100.00");
  const openResult = await book([await product()], code);
  expect(openResult.rejection).toBeUndefined();
  const open = openResult.fixtures[0];
  const c = await dev.open(open.id, "CANCELLATION_REQUEST");
  await delivery(other, "0.00"); await step(other, "AWAITING_PREPAYMENT", "seller", "AWAITING_PAYMENT");
  const fixtures = [expired, open, other, preorder];
  const ids = fixtures.map(f => f.id).join(",");
  const due = () => sql(`select count(*) from "order" where status='BOOKED' and created_at<=now()-interval '1 day' and id not in (${ids});`);
  test.skip(due() !== "0", "Other expired bookings would be affected");
  const b = await browserOrder(browser, "seller", 1280, expired);
  try {
    await b.dialog.getByRole("button", { name: "Закрыть детали заказа" }).click();
    await b.row.getByRole("button", { name: "Подтвердить заказ", exact: true }).click();
    const confirmation = b.page.getByRole("dialog");
    const unrelatedBefore = sql(`select md5(coalesce(string_agg(id::text || ':' || status::text, ',' order by id),'')) from "order" where id not in (${[...fixtures, fresh].map(f => f.id).join(",")});`);
    dev.manifest.checks.push({ unrelatedBefore }); await dev.save();
    await ageOwn(fixtures);
    await expect.poll(async () => (await dev.readOrder(expired.id)).actualStatus, { timeout: 350_000, intervals: [1000, 5000] }).toBe("CANCELLED");
    await control(expired, "scheduler expired", "CANCELLED");
    expect(await stock(expired.product)).toBe(expired.initialStock);
    await control(open, "scheduler open case", "BOOKED");
    await control(fresh, "scheduler fresh", "BOOKED");
    await control(other, "scheduler other status", "AWAITING_PAYMENT");
    await control(preorder, "scheduler preorder", "CANCELLED");
    await b.page.bringToFront();
    await confirmation.getByRole("button", { name: "Подтвердить заказ", exact: true }).click();
    await expect(confirmation.getByText(/Статус заказа уже обновился/)).toBeVisible();
    await expect(confirmation.getByRole("button", { name: "Подтвердить заказ", exact: true })).toBeDisabled();
    await confirmation.getByRole("button", { name: "Отмена", exact: true }).click();
    await expect(b.row.getByText("Отменён", { exact: true }).first()).toBeVisible();
    await expect(b.row.getByRole("button", { name: "Подтвердить заказ", exact: true })).toHaveCount(0);
    expect(b.writes).toEqual([]);
    dev.manifest.checks.push({ browser: "expired booking stale confirmation", role: "seller", width: 1280, id: expired.id, status: "PASS" }); await dev.save();
    await dev.resolve(c.orderCase.id, "REJECTED", "BOOKED", open.id);
    const restored = await stock(expired.product);
    await expect.poll(async () => (await dev.readOrder(open.id)).actualStatus, { timeout: 350_000, intervals: [1000, 5000] }).toBe("CANCELLED");
    await control(open, "scheduler after case resolution", "CANCELLED");
    expect(await stock(open.product)).toBe(open.initialStock);
    expect(await stock(expired.product)).toBe(restored);
    expect(due()).toBe("0");
    expect(sql(`select md5(coalesce(string_agg(id::text || ':' || status::text, ',' order by id),'')) from "order" where id not in (${[...fixtures, fresh].map(f => f.id).join(",")});`)).toBe(unrelatedBefore);
  } finally { await b.context.close(); }
});

test("F19-C browser stale cancellation and active cart after automatic expiry", async ({ browser }) => {
  test.setTimeout(420_000);
  const f = await booked();
  const due = sql(`select count(*) from "order" where status='BOOKED' and created_at<=now()-interval '1 day' and id<>${f.id};`);
  test.skip(due !== "0", "Other expired bookings would be affected");
  dev.success(await dev.request("buyer", `/basket?productId=${f.product}&count=1`, undefined, "POST"));
  let context: Awaited<ReturnType<typeof browserOrder>>["context"] | undefined;
  try {
    const b = await browserOrder(browser, "buyer", 393, f);
    context = b.context;
    await expect.poll(() => b.cartReads.some(x => x.availableCount === f.initialStock! - 1), { timeout: 20_000 }).toBe(true);
    await b.dialog.getByRole("button", { name: "Закрыть детали заказа" }).click();
    await b.row.getByRole("button", { name: "Отменить", exact: true }).click();
    const dialog = b.page.getByRole("dialog");
    const submit = dialog.getByRole("button", { name: "Отменить заказ", exact: true });
    await dialog.getByLabel("Причина отмены").fill(dev.marker);
    await expect(submit).toBeEnabled();
    await ageOwn([f]);
    await expect.poll(async () => (await dev.readOrder(f.id)).actualStatus, { timeout: 350_000, intervals: [1000, 5000] }).toBe("CANCELLED");
    const baseline = b.cartReads.length;
    if (await submit.isEnabled()) await submit.click();
    await expect(submit).toBeDisabled();
    await dialog.getByRole("button", { name: "Закрыть окно отмены заказа" }).click();
    await expect(b.row.getByText("Отменён", { exact: true }).first()).toBeVisible();
    expect(b.writes).toEqual([]);
    await expect.poll(() => b.cartReads.some(x => x.availableCount === f.initialStock), { timeout: 20_000 }).toBe(true);
    const reads = b.cartReads.length;
    await b.page.getByRole("link", { name: "Корзина", exact: true }).first().click();
    await expect(b.page.getByTestId(`checkout-cart-item-${f.product}`)).toContainText(`Доступно: ${f.initialStock} шт.`);
    await control(f, "browser expiry cart and stock", "CANCELLED");
    dev.manifest.checks.push({ browser: "expired booking cart", role: "buyer", width: 393, id: f.id, status: "PASS", baseline, reads, cartReads: b.cartReads });
    await dev.save();
  } finally {
    await context?.close();
    const cleanup = await dev.request("buyer", `/basket?productId=${f.product}`, undefined, "DELETE");
    dev.manifest.checks.push({ cleanupCartProduct: f.product, status: cleanup.status }); await dev.save();
  }
});

test("F19-A stale terms while still payable rejects evidence before any payment", async () => {
  const f = await booked();
  await delivery(f, "10.00");
  const old = await step(f, "AWAITING_PREPAYMENT", "seller", "AWAITING_PAYMENT");
  const current = await delivery(f, "15.00");
  expect(current.actualStatus).toBe("AWAITING_PAYMENT");
  const imageId = await dev.upload(f.id);
  const stale = await dev.request("buyer", `/order/${f.id}/payments/full`, { expectedVersion: old.termsVersion, imageId });
  expect([stale.status, stale.data?.code]).toEqual([409, "ORDER_TERMS_STALE"]);
  const after = await control(f, "stale payable terms rejected", "AWAITING_PAYMENT");
  expect(after.termsVersion).toBe(current.termsVersion);
  expect(after.calculation).toEqual(current.calculation);
  expect(after.paymentProofImageId).toBeNull();
  expect((await pay(f, "full", "ASSEMBLING")).calculation.confirmedPaidAmount).toBe("115.00");
});

test("F19-B free browser shipment desktop and receipt mobile", async ({ browser }) => {
  test.setTimeout(120_000);
  const [f] = await freeFixture();
  const seller = await browserOrder(browser, "seller", 1280, f);
  try {
    await seller.dialog.getByRole("button", { name: "Закрыть детали заказа" }).click();
    await seller.row.getByRole("button", { name: "Отправить товар", exact: true }).click();
    const dialog = seller.page.getByRole("dialog");
    await dialog.getByLabel("Ссылка для отслеживания").fill("https://example.invalid/b3");
    await dialog.getByRole("button", { name: "Отправить товар", exact: true }).click();
    await expect(dialog).toBeHidden({ timeout: 30_000 });
    await expect(seller.row.getByText("В пути", { exact: true }).first()).toBeVisible();
    expect(seller.writes).toEqual([`/order/${f.id}/ON_THE_WAY`]);
    expect(seller.writeResponses).toEqual([{ path: `/order/${f.id}/ON_THE_WAY`, status: 200 }]);
    await control(f, "browser seller shipment", "ON_THE_WAY");
    dev.manifest.checks.push({ browser: "ship", role: "seller", width: 1280, id: f.id, status: "PASS", responses: seller.writeResponses }); await dev.save();
  } finally { await seller.context.close(); }
  const buyer = await browserOrder(browser, "buyer", 393, f);
  try {
    await buyer.dialog.getByRole("button", { name: "Закрыть детали заказа" }).click();
    await buyer.row.getByRole("button", { name: "Подтвердить получение", exact: true }).click();
    const receipt = buyer.page.getByRole("dialog", { name: "Подтвердить получение заказа" });
    await receipt.getByRole("button", { name: "Подтвердить получение", exact: true }).click();
    await expect(receipt).toBeHidden({ timeout: 30_000 });
    await expect(buyer.row.getByText("Завершен", { exact: true }).first()).toBeVisible();
    expect(buyer.writes).toEqual([`/order/${f.id}/COMPLETED`]);
    expect(buyer.writeResponses).toEqual([{ path: `/order/${f.id}/COMPLETED`, status: 200 }]);
    await control(f, "browser buyer receipt", "COMPLETED");
    dev.manifest.checks.push({ browser: "receipt", role: "buyer", width: 393, id: f.id, status: "PASS", responses: buyer.writeResponses }); await dev.save();
  } finally { await buyer.context.close(); }
});
