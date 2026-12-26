import { expect, test, type BrowserContext, type Page, type Route } from "@playwright/test";
import { checkoutFixtureToken, checkoutPreviewResponse, expectCheckoutHeaders } from "./helpers/checkout";
import { setupMobileAccount } from "./helpers/mobileAccount";

const apiUrl = "http://127.0.0.1:41799";
const owner = 999;
const submit = (page: Page) => page.getByRole("button", { name: "Оформить заказ", exact: true });
const delivery = "Тестовый ПВЗ для checkout";
const cart = [
  { product: { id: 2, name: "Фигурка B", currency: "USD", price: 2500, sellerId: 20,
    sellerLogin: "fixture-20", availability: "PURCHASABLE", status: "ACTIVE", count: 10, categories: [] },
  count: 1, availableCount: 10, enoughStock: true },
  { product: { id: 1, name: "Фигурка A", currency: "RUB", price: 2000, sellerId: 10,
    sellerLogin: "fixture-10", availability: "PURCHASABLE", status: "ACTIVE", count: 10, categories: [] },
  count: 1, availableCount: 10, enoughStock: true },
];

async function reply(route: Route, body: unknown, status = 200) {
  await route.fulfill({
    status: route.request().method() === "OPTIONS" ? 204 : status,
    headers: {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "authorization,content-type,x-checkout-quote,idempotency-key,x-promo-code,x-refresh-token",
      "access-control-allow-methods": "GET,POST,PUT,OPTIONS",
    },
    json: route.request().method() === "OPTIONS" ? undefined : body,
  });
}

async function fixture(context: BrowserContext, page: Page, baseURL: string) {
  let buyer = owner;
  let completed = false;
  await setupMobileAccount(page, baseURL, apiUrl);
  await context.addCookies([{ name: "access_token", value: checkoutFixtureToken(owner), url: baseURL }]);
  await page.route(apiUrl + "/auth/profile", route => reply(route, { id: buyer, role: "USER", login: "buyer" }));
  await page.route(apiUrl + "/participant", route => reply(route, { id: buyer, login: "buyer", email: "fixture@example.test" }));
  await page.route(apiUrl + "/basket/find", route => reply(route, completed ? [] : cart));
  await page.route(apiUrl + "/order?productId=*", route => reply(route, { addresses: [], sellerTransfers: [] }));
  await page.route(apiUrl + "/order/promo/preview", route => reply(route,
    route.request().method() === "OPTIONS" ? undefined : checkoutPreviewResponse(route, cart)));
  await page.route(apiUrl + "/order/customer", route => reply(route, []));
  return { complete: () => { completed = true; }, switchBuyer: () => { buyer = owner + 1; } };
}

async function ready(page: Page) {
  await page.goto("/checkout", { waitUntil: "domcontentloaded" });
  await page.getByRole("radio", { name: "Служба доставки и новый адрес" }).check();
  await page.getByRole("combobox", { name: "Служба доставки" }).click();
  await page.getByRole("option", { name: /Яндекс/ }).click();
  await page.getByRole("textbox", { name: "Адрес доставки или ПВЗ" }).fill(delivery);
  await page.getByRole("textbox", { name: "Комментарий к заказу" }).fill("Первоначальный комментарий");
  await expect(submit(page)).toBeEnabled();
}

async function reloadForBuyer(page: Page, buyer: number) {
  await page.bringToFront();
  const [profile] = await Promise.all([
    page.waitForResponse(response => response.url() === apiUrl + "/auth/profile" &&
      response.request().method() === "GET" &&
      response.request().headers()["authorization"] === `Bearer ${checkoutFixtureToken(buyer)}`),
    page.reload({ waitUntil: "domcontentloaded" }),
  ]);
  expect(profile.ok()).toBe(true);
  expect(await profile.json()).toMatchObject({ id: buyer });
}

function requestSnapshot(route: Route) {
  const headers = expectCheckoutHeaders(route);
  return { body: route.request().postData(), key: headers["idempotency-key"],
    quote: headers["x-checkout-quote"], code: headers["x-promo-code"] };
}

for (const outcome of ["lost", "invalid-receipt", "unknown-4xx"] as const) {
  test(`replays the original batch after ${outcome} and ${outcome === "invalid-receipt" ? "closing the tab" : "reload"}`, async ({ page, context, baseURL }) => {
    let state = await fixture(context, page, baseURL!);
    const posts: ReturnType<typeof requestSnapshot>[] = [];
    const book = async (route: Route) => {
      if (route.request().method() === "OPTIONS") return reply(route, undefined);
      posts.push(requestSnapshot(route));
      if (posts.length === 1) {
        if (outcome !== "unknown-4xx") state.complete();
        if (outcome === "lost") return route.abort("failed");
        if (outcome === "invalid-receipt") return reply(route, [101, 101]);
        return reply(route, { code: "BAD_REQUEST", message: "Unknown rejection" }, 400);
      }
      state.complete();
      await reply(route, [101, 102]);
    };
    await page.route(apiUrl + "/order/BOOKED", book);
    if (outcome === "lost") {
      await page.route(apiUrl + "/order/promo/preview", route => {
        if (route.request().method() === "OPTIONS") return reply(route, undefined);
        const response = checkoutPreviewResponse(route, cart);
        if (route.request().postDataJSON().code === "figure500") {
          Object.assign(response, { code: "FIGURE500", sellerId: 10, currency: "RUB",
            eligibleGoodsAmount: "2000.00", discountAmount: "500.00", quote: "promo-replay-quote" });
          Object.assign(response.items[0], { discountAmount: "500.00", goodsAmount: "1500.00" });
        }
        return reply(route, response);
      });
    }

    await ready(page);
    if (outcome === "lost") {
      await page.getByRole("textbox", { name: "Промокод" }).fill("figure500");
      await page.getByRole("button", { name: "Применить", exact: true }).click();
      await expect(page.getByText("Промокод FIGURE500 применён")).toBeVisible();
    }
    await submit(page).evaluate((button: HTMLButtonElement) => { button.click(); button.click(); });
    await expect(page.getByRole("heading", { name: "Результат оформления неизвестен" })).toBeVisible();
    await expect(page.getByTestId("checkout-success")).toHaveCount(0);
    expect(posts).toHaveLength(1);
    expect(JSON.parse(posts[0].body!)).toEqual([1, 2].map(productId => ({ productId, count: 1,
      deliveryCarrier: "YANDEX", deliveryAddress: delivery, comment: "Первоначальный комментарий" })));
    if (outcome === "lost") expect(posts[0]).toMatchObject({ code: "FIGURE500", quote: "promo-replay-quote" });
    else expect(posts[0].code).toBeUndefined();
    let recovered = page;
    if (outcome === "invalid-receipt") {
      await page.close();
      recovered = await context.newPage();
      state = await fixture(context, recovered, baseURL!);
      state.complete();
      await recovered.route(apiUrl + "/order/BOOKED", book);
      await recovered.goto("/checkout", { waitUntil: "domcontentloaded" });
    } else {
      await recovered.reload({ waitUntil: "domcontentloaded" });
    }
    await recovered.getByRole("button", { name: "Повторить исходную попытку" }).click();
    await expect(recovered.getByRole("heading", { name: "Заказы оформлены!", exact: true })).toBeVisible();
    expect(posts).toHaveLength(2);
    expect(posts[1]).toEqual(posts[0]);
  });
}

for (const code of ["CHECKOUT_QUOTE_STALE", "CHECKOUT_QUOTE_REQUIRED"] as const) {
  test(`${code} shows changed terms and requires a different UUID after confirmation`, async ({ page, context, baseURL }) => {
    const state = await fixture(context, page, baseURL!);
    const posts: ReturnType<typeof requestSnapshot>[] = [];
    let current = false;
    await page.route(apiUrl + "/order/promo/preview", route => {
      if (route.request().method() === "OPTIONS") return reply(route, undefined);
      const response = checkoutPreviewResponse(route, cart);
      if (current) {
        response.quote += "-current";
        Object.assign(response.items[0], { originalGoodsAmount: "2222.22", goodsAmount: "2222.22" });
      }
      return reply(route, response);
    });
    await page.route(apiUrl + "/order/BOOKED", async route => {
      if (route.request().method() === "OPTIONS") return reply(route, undefined);
      posts.push(requestSnapshot(route));
      if (posts.length === 1) {
        current = true;
        return reply(route, { code, message: "Условия изменились" }, code === "CHECKOUT_QUOTE_STALE" ? 409 : 400);
      }
      state.complete();
      return reply(route, [101, 102]);
    });
    await ready(page);
    await submit(page).click();
    await expect(page.getByText(/теперь 2.222,22/)).toBeVisible();
    expect(posts).toHaveLength(1);
    await page.getByRole("button", { name: "Подтвердить и оформить" }).click();
    await expect(page.getByRole("heading", { name: "Заказы оформлены!", exact: true })).toBeVisible();
    expect(posts).toHaveLength(2);
    expect(posts[1].quote).not.toBe(posts[0].quote);
    expect(posts[1].key).not.toBe(posts[0].key);
  });
}

type PausedWindow = Window & { releaseCheckoutCommit?: () => void };
async function pauseAfterPersist(page: Page) {
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      if (this.name === "attempts" && value?.entry?.kind === "pending") {
        const invoke = this.transaction.oncomplete;
        this.transaction.oncomplete = function (event) {
          (window as PausedWindow).releaseCheckoutCommit = () => invoke?.call(this, event);
        };
      }
      return put.call(this, value, key);
    };
  });
}
function readJournal(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("figurzilla-checkout", 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise<{ entry: Record<string, unknown> }[]>(resolve => {
        const read = db.transaction("attempts").objectStore("attempts").getAll();
        read.onsuccess = () => resolve(read.result);
      });
    } finally { db.close(); }
  });
}

test("two tabs confirming the same cart cannot start two different bookings", async ({ page, context, baseURL }) => {
  const original = await fixture(context, page, baseURL!);
  const neighbor = await context.newPage();
  const other = await fixture(context, neighbor, baseURL!);
  await pauseAfterPersist(page);
  const posts: ReturnType<typeof requestSnapshot>[] = [];
  const book = async (route: Route) => {
    if (route.request().method() === "OPTIONS") return reply(route, undefined);
    posts.push(requestSnapshot(route));
    original.complete();
    other.complete();
    await reply(route, [101, 102]);
  };
  await page.route(apiUrl + "/order/BOOKED", book);
  await neighbor.route(apiUrl + "/order/BOOKED", book);
  await ready(neighbor);
  await ready(page);
  await submit(page).click();
  try {
    await expect.poll(() => page.evaluate(() => !!(window as PausedWindow).releaseCheckoutCommit)).toBe(true);
    await submit(neighbor).evaluate((button: HTMLButtonElement) => button.click());
    await expect(neighbor.getByText(/Оформление уже выполняется в другой вкладке/)).toBeVisible();
    expect(posts).toHaveLength(0);
  } finally {
    await page.evaluate(() => (window as PausedWindow).releaseCheckoutCommit?.());
  }
  await expect(page.getByRole("heading", { name: "Заказы оформлены!", exact: true })).toBeVisible();
  expect(posts).toHaveLength(1);
});

test("logout in another tab strips the committed snapshot before the paused POST", async ({ page, context, baseURL }) => {
  await fixture(context, page, baseURL!);
  await pauseAfterPersist(page);
  let posts = 0;
  await page.route(apiUrl + "/order/BOOKED", route => {
    if (route.request().method() !== "OPTIONS") posts++;
    return reply(route, [101, 102]);
  });
  const neighbor = await context.newPage();
  await fixture(context, neighbor, baseURL!);
  await neighbor.setViewportSize({ width: 393, height: 727 });
  await neighbor.goto("/dashboard/purchase", { waitUntil: "domcontentloaded" });
  await ready(page);
  await submit(page).click();
  await expect.poll(() => page.evaluate(() => !!(window as PausedWindow).releaseCheckoutCommit)).toBe(true);
  const pending = (await readJournal(page))[0].entry;
  expect(pending.kind).toBe("pending");
  const key = (pending.snapshot as { key: string }).key;
  await neighbor.bringToFront();
  await neighbor.getByRole("button", { name: "Открыть меню разделов профиля" }).click();
  await neighbor.getByRole("dialog").getByRole("button", { name: "Выйти", exact: true }).click();
  await expect(neighbor).toHaveURL(/\/auth\/login/);
  expect((await readJournal(page))[0].entry).toEqual({ kind: "review", reason: "logout", key });
  await page.evaluate(() => (window as PausedWindow).releaseCheckoutCommit?.());
  await expect(page.getByText(/Сессия изменилась в другой вкладке/)).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Адрес доставки или ПВЗ" })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Комментарий к заказу" })).toHaveCount(0);
  expect(posts).toBe(0);
  await context.addCookies([{ name: "access_token", value: checkoutFixtureToken(owner), url: baseURL! }]);
  await reloadForBuyer(page, owner);
  await expect(page.getByText(key)).toBeVisible();
  await expect(page.getByRole("button", { name: "Повторить исходную попытку" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Завершить сверку" })).toBeDisabled();
  await page.getByRole("checkbox", { name: "Поддержка подтвердила результат именно этой попытки" }).check();
  await page.getByRole("button", { name: "Завершить сверку" }).click();
  await expect(page.getByRole("heading", { name: "Оформление заказа" })).toBeVisible();
  expect(posts).toBe(0);
});

test("a new JWT owner in another tab cannot send the paused buyer's snapshot", async ({ page, context, baseURL }) => {
  const state = await fixture(context, page, baseURL!);
  await pauseAfterPersist(page);
  let posts = 0;
  await page.route(apiUrl + "/order/BOOKED", route => {
    if (route.request().method() !== "OPTIONS") posts++;
    return reply(route, [101, 102]);
  });
  const neighbor = await context.newPage();
  await fixture(context, neighbor, baseURL!);
  await ready(page);
  await submit(page).click();
  await expect.poll(() => page.evaluate(() => !!(window as PausedWindow).releaseCheckoutCommit)).toBe(true);
  await neighbor.context().addCookies([{ name: "access_token", value: checkoutFixtureToken(owner + 1), url: baseURL! }]);
  await page.evaluate(() => (window as PausedWindow).releaseCheckoutCommit?.());
  state.switchBuyer();
  await reloadForBuyer(page, owner + 1);
  await expect(page.getByRole("heading", { name: "Оформление заказа" })).toBeVisible();
  expect(posts).toBe(0);
  expect((await readJournal(page))[0].entry.kind).toBe("pending");
  await expect(page.getByRole("button", { name: "Повторить исходную попытку" })).toHaveCount(0);
});
test("BOOKED uses the applied code and promo rejection never triggers a full-price purchase", async ({ page, context, baseURL }) => {
  const state = await fixture(context, page, baseURL!);
  const promoted: { code?: string; items: { productId: number; count: number }[] }[] = [];
  let release!: () => void;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  await page.route(apiUrl + "/order/promo/preview", async route => {
    if (route.request().method() === "OPTIONS") return reply(route, undefined);
    const input = route.request().postDataJSON() as typeof promoted[number];
    promoted.push(input);
    const response = checkoutPreviewResponse(route, cart);
    if (!input.code) return reply(route, response);
    if (input.code === "slow") await delayed;
    Object.assign(response, { code: input.code.toUpperCase(), sellerId: 10, currency: "RUB",
      eligibleGoodsAmount: "2000.00", discountAmount: "500.00", quote: "promo-" + input.code });
    Object.assign(response.items[0], { discountAmount: "500.00", goodsAmount: "1500.00" });
    try { await reply(route, response); } catch { /* The browser may cancel the obsolete request. */ }
  });
  const posts: ReturnType<typeof requestSnapshot>[] = [];
  await page.route(apiUrl + "/order/BOOKED", async route => {
    if (route.request().method() === "OPTIONS") return reply(route, undefined);
    posts.push(requestSnapshot(route));
    if (posts.length === 1) return reply(route, { code: "PROMO_CODE_DISABLED", message: "Промокод отключён" }, 400);
    state.complete();
    await reply(route, [101, 102]);
  });
  await ready(page);
  const field = page.getByRole("textbox", { name: "Промокод" });
  await field.fill("slow");
  await expect(submit(page)).toBeDisabled();
  expect(promoted.filter(request => request.code)).toHaveLength(0);
  await page.getByRole("button", { name: "Применить", exact: true }).click();
  await expect.poll(() => promoted.some(request => request.code === "slow")).toBe(true);
  await field.fill("figure500");
  await page.getByRole("button", { name: "Применить", exact: true }).click();
  await expect(page.getByText("Промокод FIGURE500 применён")).toBeVisible();
  release();
  await expect(page.getByText("Промокод SLOW применён")).toHaveCount(0);
  expect(promoted.find(request => request.code === "figure500")?.items).toEqual([{productId: 1, count: 1}, {productId: 2, count: 1}]);
  await expect(page.getByTestId("checkout-summary-discount")).toHaveText("500 ₽");
  await page.getByRole("button", { name: "Убрать" }).click();
  await expect(page.getByTestId("checkout-summary-discount")).toHaveCount(0);
  await expect(submit(page)).toBeEnabled();
  await field.fill("figure500");
  await page.getByRole("button", { name: "Применить", exact: true }).click();
  await submit(page).click();
  await expect(page.getByText("Промокод отключён.")).toBeVisible();
  await expect(field).toHaveValue("figure500");
  await expect(submit(page)).toBeDisabled();
  expect(posts).toHaveLength(1);
  expect(posts[0]).toMatchObject({ code: "FIGURE500", quote: "promo-figure500" });
  await page.getByRole("button", { name: "Убрать" }).click();
  await expect(submit(page)).toBeEnabled();
  expect(posts).toHaveLength(1);
  await submit(page).click();
  await expect(page.getByRole("heading", { name: "Заказы оформлены!", exact: true })).toBeVisible();
  expect(posts[1].code).toBeUndefined();
  expect(posts[1].key).not.toBe(posts[0].key);
});

test("a pending promo preview cannot become ready after the buyer changes", async ({ page, context, baseURL }) => {
  const state = await fixture(context, page, baseURL!);
  const neighbor = await context.newPage();
  await page.bringToFront();
  let release!: () => void;
  let sent = false;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route(apiUrl + "/order/promo/preview", async route => {
    if (route.request().method() === "OPTIONS") return reply(route, undefined);
    const response = checkoutPreviewResponse(route, cart);
    if (route.request().postDataJSON().code) {
      sent = true;
      await gate;
      Object.assign(response, { code: "FIGURE500", sellerId: 10, currency: "RUB",
        eligibleGoodsAmount: "2000.00", discountAmount: "500.00", quote: "old-session-quote" });
      Object.assign(response.items[0], { discountAmount: "500.00", goodsAmount: "1500.00" });
    }
    await reply(route, response);
  });
  let posts = 0;
  await page.route(apiUrl + "/order/BOOKED", route => {
    if (route.request().method() !== "OPTIONS") posts++;
    return reply(route, [101, 102]);
  });
  await ready(page);
  await page.getByRole("textbox", { name: "Промокод" }).fill("figure500");
  await page.getByRole("button", { name: "Применить", exact: true }).click();
  await expect.poll(() => sent).toBe(true);
  try {
    await neighbor.context().addCookies([{ name: "access_token", value: checkoutFixtureToken(owner + 1), url: baseURL! }]);
    const response = page.waitForResponse(res => res.url() === apiUrl + "/order/promo/preview" && res.request().method() === "POST");
    release();
    await (await response).finished();
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await expect(page.getByText("Промокод FIGURE500 применён")).toHaveCount(0);
    await expect(page.getByText(/Сессия изменилась в другой вкладке/)).toBeVisible();
    await expect(submit(page)).toHaveCount(0);
    expect(posts).toBe(0);
  } finally {
    release();
  }
  state.switchBuyer();
  await ready(page);
  await expect(page.getByRole("textbox", { name: "Промокод" })).toHaveValue("");
});

test("refresh in the same account preserves the exact protected request", async ({ page, context, baseURL }) => {
  const state = await fixture(context, page, baseURL!);
  await context.addCookies([{ name: "refresh_token", value: "fixture-refresh", url: baseURL! }]);
  const posts: ReturnType<typeof requestSnapshot>[] = [];
  const tokens: string[] = [];
  let refreshes = 0;
  await page.route(apiUrl + "/auth/refresh", route => {
    if (route.request().method() === "OPTIONS") return reply(route, undefined);
    refreshes++;
    return reply(route, checkoutFixtureToken(owner) + "-refreshed");
  });
  await page.route(apiUrl + "/order/BOOKED", route => {
    if (route.request().method() === "OPTIONS") return reply(route, undefined);
    posts.push(requestSnapshot(route));
    tokens.push(route.request().headers().authorization);
    if (posts.length === 1) return reply(route, { code: "TOKEN_INVALID_OR_EXPIRED", message: "Истёк токен" }, 401);
    state.complete();
    return reply(route, [101, 102]);
  });
  await ready(page);
  await submit(page).click();
  await expect(page.getByRole("heading", { name: "Заказы оформлены!", exact: true })).toBeVisible();
  expect(refreshes).toBe(1);
  expect(posts).toHaveLength(2);
  expect(posts[0]).toEqual(posts[1]);
  expect(tokens[1]).toBe(tokens[0] + "-refreshed");
});
test("a rounded fractional order ID keeps the original attempt recoverable", async ({ page, context, baseURL }) => {
  await fixture(context, page, baseURL!);
  let posts = 0;
  await page.route(apiUrl + "/order/BOOKED", route => {
    if (route.request().method() === "OPTIONS") return reply(route, undefined);
    posts++;
    return route.fulfill({ contentType: "application/json", body: "[101.00000000000000001,102]",
      headers: { "access-control-allow-origin": "*" } });
  });
  await ready(page);
  await submit(page).click();
  await expect(page.getByRole("button", { name: "Повторить исходную попытку" })).toBeVisible();
  expect(posts).toBe(1);
  expect((await readJournal(page))[0].entry.kind).toBe("pending");
});

test("a tab that missed the journal event must reread the cart before quoting a settled revision", async ({ page, context, baseURL }) => {
  const first = await fixture(context, page, baseURL!);
  const other = await context.newPage();
  await other.addInitScript(() => {
    window.addEventListener("storage", event => {
      if (event.key === "figurzilla:checkout-changed") event.stopImmediatePropagation();
    }, true);
  });
  await fixture(context, other, baseURL!);
  let booked = false;
  let otherReads = 0;
  let release!: () => void;
  const readGate = new Promise<void>(resolve => { release = resolve; });
  await other.route(apiUrl + "/basket/find", async route => {
    if (route.request().method() === "OPTIONS") return reply(route, undefined);
    if (!booked) return reply(route, cart);
    otherReads++;
    await readGate;
    return reply(route, []);
  });
  let secondPosts = 0;
  await other.route(apiUrl + "/order/BOOKED", route => {
    if (route.request().method() !== "OPTIONS") secondPosts++;
    return reply(route, [103, 104]);
  });
  await page.route(apiUrl + "/order/BOOKED", route => {
    if (route.request().method() === "OPTIONS") return reply(route, undefined);
    booked = true;
    first.complete();
    return reply(route, [101, 102]);
  });
  await ready(other);
  await ready(page);
  await submit(page).click();
  await expect(page.getByRole("heading", { name: "Заказы оформлены!", exact: true })).toBeVisible();
  try {
    await other.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect.poll(() => otherReads).toBe(1);
    await expect(submit(other)).toBeDisabled();
    expect(secondPosts).toBe(0);
  } finally {
    release();
  }
  await expect(other.getByRole("heading", { name: "Корзина пуста" })).toBeVisible();
});

test("a late checkout refresh cannot restore cookies after logout in another tab", async ({ page, context, baseURL }) => {
  await fixture(context, page, baseURL!);
  const neighbor = await context.newPage();
  await fixture(context, neighbor, baseURL!);
  await context.addCookies([{ name: "refresh_token", value: "review-refresh", url: baseURL! }]);
  await neighbor.setViewportSize({ width: 393, height: 727 });
  await neighbor.goto("/dashboard/purchase", { waitUntil: "domcontentloaded" });
  let refreshStarted = 0;
  let posts = 0;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route(apiUrl + "/auth/refresh", async route => {
    if (route.request().method() === "OPTIONS") return reply(route, undefined);
    refreshStarted++;
    await gate;
    await reply(route, checkoutFixtureToken(owner) + "-late");
  });
  await page.route(apiUrl + "/order/BOOKED", route => {
    if (route.request().method() === "OPTIONS") return reply(route, undefined);
    posts++;
    return reply(route, { code: "TOKEN_INVALID_OR_EXPIRED", message: "Истёк токен" }, 401);
  });
  await ready(page);
  await submit(page).click();
  await expect.poll(() => refreshStarted).toBe(1);
  try {
    await neighbor.bringToFront();
    await neighbor.getByRole("button", { name: "Открыть меню разделов профиля" }).click();
    await neighbor.getByRole("dialog").getByRole("button", { name: "Выйти", exact: true }).click();
    await expect(neighbor).toHaveURL(/\/auth\/login/);
    const response = page.waitForResponse(res => res.url() === apiUrl + "/auth/refresh" && res.request().method() === "POST");
    release();
    await (await response).finished();
    await page.bringToFront();
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    expect((await context.cookies()).filter(cookie => ["access_token", "refresh_token"].includes(cookie.name))).toEqual([]);
    expect(posts).toBe(1);
    expect((await readJournal(page))[0].entry).toMatchObject({ kind: "review", reason: "logout" });
  } finally {
    release();
  }
});
test("failed IndexedDB read blocks checkout until the pending attempt can be read", async ({ page, context, baseURL }) => {
  const state = await fixture(context, page, baseURL!);
  const posts: ReturnType<typeof requestSnapshot>[] = [];
  await page.route(apiUrl + "/order/BOOKED", route => {
    if (route.request().method() === "OPTIONS") return reply(route, undefined);
    posts.push(requestSnapshot(route));
    if (posts.length === 1) return route.abort("failed");
    state.complete();
    return reply(route, [101, 102]);
  });
  await ready(page);
  await submit(page).click();
  const retry = page.getByRole("button", { name: "Повторить исходную попытку" });
  await expect(retry).toBeVisible();

  await page.addInitScript(() => {
    const get = IDBObjectStore.prototype.get;
    let abortOnce = true;
    IDBObjectStore.prototype.get = function (query) {
      const request = get.call(this, query);
      if (abortOnce && this.name === "attempts" && this.transaction.mode === "readonly") {
        abortOnce = false;
        this.transaction.abort();
      }
      return request;
    };
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByText(/Не удалось открыть или обновить сохранённую попытку/)).toBeVisible();
  await expect(retry).toHaveCount(0);
  await expect(submit(page)).toBeDisabled();
  expect(posts).toHaveLength(1);
  await page.getByRole("button", { name: "Проверить", exact: true }).click();
  await expect(retry).toBeVisible();
  expect(posts).toHaveLength(1);
  await retry.click();
  await expect(page.getByRole("heading", { name: "Заказы оформлены!", exact: true })).toBeVisible();
  expect(posts).toEqual([posts[0], posts[0]]);
});

test("aborted IndexedDB reserve blocks every BOOKED until a successful write", async ({ page, context, baseURL }) => {
  const state = await fixture(context, page, baseURL!);
  await page.addInitScript(() => {
    const original = IDBObjectStore.prototype.put;
    let abortOnce = true;
    IDBObjectStore.prototype.put = function (value, key) {
      if (abortOnce && this.name === "attempts" && value?.entry?.kind === "pending") {
        abortOnce = false;
        this.transaction.abort();
        return {} as IDBRequest<IDBValidKey>;
      }
      return original.call(this, value, key);
    };
  });
  let posts = 0;
  await page.route(apiUrl + "/order/BOOKED", route => {
    if (route.request().method() === "OPTIONS") return reply(route, undefined);
    posts++;
    state.complete();
    return reply(route, [101, 102]);
  });
  await ready(page);
  await submit(page).click();
  await expect(page.getByText(/Не удалось открыть или обновить сохранённую попытку/)).toBeVisible();
  expect(posts).toBe(0);
  expect(await readJournal(page)).toEqual([]);
  await submit(page).click();
  await expect(page.getByRole("heading", { name: "Заказы оформлены!", exact: true })).toBeVisible();
  expect(posts).toBe(1);
});

test("failed receipt cleanup cannot create a new UUID after reload", async ({ page, context, baseURL }) => {
  const state = await fixture(context, page, baseURL!);
  await page.addInitScript(() => {
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      if (this.name === "attempts" && value?.entry?.kind === "empty" && !sessionStorage.getItem("review-cleanup-failed")) {
        sessionStorage.setItem("review-cleanup-failed", "yes");
        this.transaction.abort();
        return {} as IDBRequest<IDBValidKey>;
      }
      return original.call(this, value, key);
    };
  });
  const posts: ReturnType<typeof requestSnapshot>[] = [];
  await page.route(apiUrl + "/order/BOOKED", route => {
    if (route.request().method() === "OPTIONS") return reply(route, undefined);
    posts.push(requestSnapshot(route));
    state.complete();
    return reply(route, [101, 102]);
  });
  await ready(page);
  await submit(page).click();
  await expect(page.getByTestId("checkout-success-count")).toHaveText("Оформлено заказов: 2");
  await expect(page.getByText("Заказы оформлены. Не удалось завершить запись о попытке в браузере.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Перейти к сверке" })).toBeVisible();
  expect((await readJournal(page))[0].entry.kind).toBe("pending");
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(submit(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Повторить исходную попытку" })).toBeVisible();
  expect(posts).toHaveLength(1);
  await page.getByRole("button", { name: "Повторить исходную попытку" }).click();
  await expect(page.getByTestId("checkout-success-count")).toHaveText("Оформлено заказов: 2");
  expect(posts).toEqual([posts[0], posts[0]]);
  expect((await readJournal(page))[0].entry).toEqual({ kind: "empty" });
});

test("C03 reads the new cart after journal completion and clears the previous promo", async ({ page, context, baseURL }) => {
  await fixture(context, page, baseURL!);
  const neighbor = await context.newPage();
  await fixture(context, neighbor, baseURL!);
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      if (this.name === "attempts" && value?.entry?.kind === "empty") {
        const invoke = this.transaction.oncomplete;
        this.transaction.oncomplete = function (event) {
          (window as PausedWindow).releaseCheckoutCommit = () => invoke?.call(this, event);
        };
      }
      return put.call(this, value, key);
    };
  });
  let serverCart = [...cart];
  let booked = false;
  let controlReads = 0;
  const previews: unknown[] = [];
  const posts: ReturnType<typeof requestSnapshot>[] = [];
  const concurrentWrites: string[] = [];
  await neighbor.route(apiUrl + "/basket?productId=*", route => {
    if (route.request().method() === "OPTIONS") return reply(route, undefined);
    const url = new URL(route.request().url());
    concurrentWrites.push(`${route.request().method()} ${url.search}`);
    const line = cart.find(item => item.product.id === Number(url.searchParams.get("productId")))!;
    serverCart = [...serverCart.filter(item => item.product.id !== line.product.id), { ...line, count: Number(url.searchParams.get("count")) }];
    return reply(route, null);
  });
  await neighbor.goto("/contacts", { waitUntil: "domcontentloaded" });
  await page.route(apiUrl + "/basket/find", route => {
    if (route.request().method() === "OPTIONS") return reply(route, undefined);
    if (booked) controlReads++;
    return reply(route, serverCart);
  });
  await page.route(apiUrl + "/order/promo/preview", route => {
    if (route.request().method() === "OPTIONS") return reply(route, undefined);
    const input = route.request().postDataJSON();
    previews.push(input);
    const result = checkoutPreviewResponse(route, serverCart);
    if (input.code) {
      Object.assign(result, { code: "FIGURE500", sellerId: 10, currency: "RUB", eligibleGoodsAmount: "2000.00", discountAmount: "500.00", quote: "promo-A" });
      Object.assign(result.items[0], { discountAmount: "500.00", goodsAmount: "1500.00" });
    }
    return reply(route, result);
  });
  await page.route(apiUrl + "/order/BOOKED", route => {
    if (route.request().method() === "OPTIONS") return reply(route, undefined);
    posts.push(requestSnapshot(route));
    booked = true;
    serverCart = [cart[0]];
    return reply(route, [101]);
  });
  await ready(page);
  await page.getByTestId("checkout-cart-item-2").getByRole("checkbox").uncheck();
  const code = page.getByRole("textbox", { name: "Промокод" });
  await code.fill("figure500");
  await page.getByRole("button", { name: "Применить", exact: true }).click();
  await expect(page.getByTestId("checkout-summary-discount")).toHaveText("500 ₽");
  await submit(page).click();
  try {
    await expect.poll(() => page.evaluate(() => !!(window as PausedWindow).releaseCheckoutCommit)).toBe(true);
    await expect(page.getByText("Обновляем корзину. Заказы уже подтверждены.")).toBeVisible();
    await expect(submit(page)).toHaveCount(0);
    // The booked product is re-added and an excluded product changes while the
    // original tab is still completing its journal transaction.
    const statuses = await neighbor.evaluate(async ({ apiUrl, token }) => {
      const headers = { Authorization: `Bearer ${token}` };
      const added = await fetch(`${apiUrl}/basket?productId=1&count=2`, { method: "POST", headers });
      const changed = await fetch(`${apiUrl}/basket?productId=2&count=3`, { method: "PUT", headers });
      return [added.status, changed.status];
    }, { apiUrl, token: checkoutFixtureToken(owner) });
    expect(statuses).toEqual([200, 200]);
    expect(concurrentWrites).toEqual(["POST ?productId=1&count=2", "PUT ?productId=2&count=3"]);
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({ code: "FIGURE500", quote: "promo-A" });
  } finally {
    await page.evaluate(() => (window as PausedWindow).releaseCheckoutCommit?.());
  }
  await expect(page.getByTestId("checkout-success")).toHaveCount(0);
  await expect(page.getByTestId("checkout-success-count")).toHaveText("Оформлено заказов: 1");
  await expect(page.getByTestId("checkout-cart-item-2").getByRole("checkbox")).not.toBeChecked();
  await expect(page.getByTestId("checkout-cart-item-2").getByRole("group", { name: /Количество товара/ })).toContainText("3");
  await expect(page.getByTestId("checkout-cart-item-1").getByRole("checkbox")).toBeChecked();
  await expect(code).toHaveValue("");
  await expect(page.getByTestId("checkout-summary-discount")).toHaveCount(0);
  await expect(page.getByTestId("checkout-summary-products-total")).toHaveText("4 000 ₽");
  await expect(submit(page)).toBeEnabled();
  expect(previews.at(-1)).toEqual({ items: [{ productId: 1, count: 2 }] });
  expect(controlReads).toBeGreaterThan(0);
  expect(posts).toHaveLength(1);

  // A later booking from the other tab has its own recovery flow.
  const nextPosts: ReturnType<typeof requestSnapshot>[] = [];
  await neighbor.route(apiUrl + "/basket/find", route => reply(route, serverCart));
  await neighbor.route(apiUrl + "/order/promo/preview", route => reply(route,
    route.request().method() === "OPTIONS" ? undefined : checkoutPreviewResponse(route, serverCart)));
  await neighbor.route(apiUrl + "/order/BOOKED", route => {
    if (route.request().method() === "OPTIONS") return reply(route, undefined);
    nextPosts.push(requestSnapshot(route));
    return route.abort("failed");
  });
  await ready(neighbor);
  await submit(neighbor).click();
  await expect(page.getByRole("heading", { name: "Результат оформления неизвестен" })).toBeVisible();
  await expect(page.getByTestId("checkout-success")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Повторить исходную попытку" })).toBeVisible();
  await expect(submit(page)).toHaveCount(0);
  expect(nextPosts).toHaveLength(1);
  expect(nextPosts[0].key).not.toBe(posts[0].key);
  expect(posts).toHaveLength(1);
});

test("C03 confirmed partial receipt with a failed journal stays blocked until local reconciliation", async ({ page, context, baseURL }) => {
  await fixture(context, page, baseURL!);
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    let fail = true;
    IDBObjectStore.prototype.put = function (value, key) {
      if (fail && this.name === "attempts" && value?.entry?.kind === "empty") {
        fail = false;
        this.transaction.abort();
        return {} as IDBRequest<IDBValidKey>;
      }
      return put.call(this, value, key);
    };
  });
  let serverCart = [...cart];
  const posts: ReturnType<typeof requestSnapshot>[] = [];
  await page.route(apiUrl + "/basket/find", route => reply(route, serverCart));
  await page.route(apiUrl + "/order/BOOKED", route => {
    if (route.request().method() === "OPTIONS") return reply(route, undefined);
    posts.push(requestSnapshot(route));
    serverCart = [cart[0]];
    return reply(route, [101]);
  });
  await ready(page);
  await page.getByTestId("checkout-cart-item-2").getByRole("checkbox").uncheck();
  await submit(page).click();
  await expect(page.getByText("Заказы оформлены. Не удалось завершить запись о попытке в браузере.")).toBeVisible();
  await expect(page.getByTestId("checkout-success")).toBeVisible();
  await expect(submit(page)).toHaveCount(0);
  expect((await readJournal(page))[0].entry.kind).toBe("pending");
  await page.getByRole("button", { name: "Перейти к сверке" }).click();
  await page.getByRole("button", { name: "Повторить исходную попытку" }).click();
  await expect(page.getByTestId("checkout-success")).toHaveCount(0);
  await expect(page.getByTestId("checkout-success-count")).toHaveText("Оформлено заказов: 1");
  await expect(page.getByTestId("checkout-cart-item-1")).toHaveCount(0);
  await expect(page.getByTestId("checkout-cart-item-2").getByRole("checkbox")).not.toBeChecked();
  expect(posts).toHaveLength(1);
  expect((await readJournal(page))[0].entry).toEqual({ kind: "empty" });
});

for (const timing of ["after control read", "during control read"] as const) {
test(`confirmed checkout result is cleared on remote logout and a different buyer login ${timing}`, async ({ page, context, baseURL }) => {
  const state = await fixture(context, page, baseURL!);
  const neighbor = await context.newPage();
  const neighborState = await fixture(context, neighbor, baseURL!);
  await neighbor.setViewportSize({ width: 393, height: 727 });
  await neighbor.goto("/dashboard/purchase", { waitUntil: "domcontentloaded" });
  let posts = 0;
  let controlReads = 0;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  if (timing === "during control read") {
    await page.route(apiUrl + "/basket/find", async route => {
      if (route.request().method() === "OPTIONS") return reply(route, undefined);
      if (!posts) return reply(route, cart);
      if (route.request().headers().authorization === `Bearer ${checkoutFixtureToken(owner)}`) {
        controlReads++;
        await gate;
        try { await reply(route, [cart[0]]); } catch { /* The ended scope can abort its request. */ }
        return;
      }
      return reply(route, []);
    });
  }
  await page.route(apiUrl + "/order/BOOKED", route => {
    if (route.request().method() === "OPTIONS") return reply(route, undefined);
    posts++;
    state.complete();
    return reply(route, [101, 102]);
  });
  await ready(page);
  await submit(page).click();
  await expect(page.getByTestId("checkout-success-count")).toHaveText("Оформлено заказов: 2");
  if (timing === "during control read") {
    await expect.poll(() => controlReads).toBeGreaterThan(0);
    await expect(page.getByText("Обновляем корзину. Заказы уже подтверждены.")).toBeVisible();
  } else {
    await expect(page.getByText("Обновляем корзину. Заказы уже подтверждены.")).toHaveCount(0);
  }
  const documentTime = await page.evaluate(() => performance.timeOrigin);
  await neighbor.bringToFront();
  await neighbor.getByRole("button", { name: "Открыть меню разделов профиля" }).click();
  await neighbor.getByRole("dialog").getByRole("button", { name: "Выйти", exact: true }).click();
  await expect(neighbor).toHaveURL(/\/auth\/login/);
  await expect(page.getByTestId("checkout-success")).toHaveCount(0);
  state.switchBuyer();
  neighborState.switchBuyer();
  await neighbor.route(apiUrl + "/auth/login", route => reply(route, { access_token: checkoutFixtureToken(owner + 1), refresh_token: "next-buyer-refresh" }));
  const profile = page.waitForResponse(response => response.url() === apiUrl + "/auth/profile" &&
    response.request().headers().authorization === `Bearer ${checkoutFixtureToken(owner + 1)}`);
  await neighbor.getByLabel(/^Email/).fill("buyer-b@example.test");
  await neighbor.getByLabel(/^Пароль/).fill("fixture-password");
  await neighbor.getByRole("button", { name: "Войти", exact: true }).click();
  expect(await (await profile).json()).toMatchObject({ id: owner + 1 });
  release();
  await expect(page.getByRole("heading", { name: "Корзина пуста" })).toBeVisible();
  await expect(page.getByTestId("checkout-cart-item-2")).toHaveCount(0);
  await expect(page.getByTestId("checkout-success")).toHaveCount(0);
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentTime);
  expect(posts).toBe(1);
});
}

test("lost snapshot retains its reference for manual verification without a booking replay", async ({ page, context, baseURL }) => {
  await fixture(context, page, baseURL!);
  let posts = 0;
  await page.route(apiUrl + "/order/BOOKED", route => {
    if (route.request().method() === "OPTIONS") return reply(route, undefined);
    posts++;
    return route.abort("failed");
  });
  await ready(page);
  await submit(page).click();
  await expect(page.getByRole("button", { name: "Повторить исходную попытку" })).toBeVisible();
  const entry = (await readJournal(page))[0].entry;
  const key = entry.key as string;
  expect(key).toBeTruthy();
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("figurzilla-checkout", 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction("attempts", "readwrite");
        const request = tx.objectStore("attempts").openCursor();
        request.onsuccess = () => {
          const row = request.result!;
          const entry = row.value;
          delete entry.entry.snapshot;
          row.update(entry);
        };
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
      });
    } finally { db.close(); }
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByText(key, { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Повторить исходную попытку" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Завершить сверку" })).toBeDisabled();
  expect(posts).toBe(1);
});
test("checkout confirms the latest A calculation when selection goes A to B to A", async ({ page, context, baseURL }) => {
  const state = await fixture(context, page, baseURL!);
  let armed = false;
  let fullRequests = 0;
  const posts: ReturnType<typeof requestSnapshot>[] = [];
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route(apiUrl + "/order/promo/preview", async route => {
    if (route.request().method() === "OPTIONS") return reply(route, undefined);
    const result = checkoutPreviewResponse(route, cart);
    if (armed && result.items.length === 2) {
      const number = ++fullRequests;
      if (number === 1) await gate;
      result.quote = "quote-for-A-" + number;
    }
    try { await reply(route, result); } catch { /* Browser may abort the old request. */ }
  });
  await page.route(apiUrl + "/order/BOOKED", route => {
    if (route.request().method() === "OPTIONS") return reply(route, undefined);
    posts.push(requestSnapshot(route));
    state.complete();
    return reply(route, [101, 102]);
  });
  await ready(page);
  armed = true;
  const selectedB = page.getByTestId("checkout-cart-item-2").getByRole("checkbox");
  await selectedB.uncheck();
  await expect(submit(page)).toBeEnabled();
  await selectedB.check();
  try {
    await expect.poll(() => fullRequests).toBe(1);
    await expect(submit(page)).toBeDisabled();
    await selectedB.uncheck();
    await expect(submit(page)).toBeEnabled();
    await selectedB.check();
    await expect.poll(() => fullRequests).toBe(2);
    await expect(submit(page)).toBeEnabled();
  } finally { release(); }
  await submit(page).click();
  await expect(page.getByRole("heading", { name: "Заказы оформлены!", exact: true })).toBeVisible();
  expect(posts.map(post => post.quote)).toEqual(["quote-for-A-2"]);
});

test("a successful response arriving after logout cannot replace the blocking marker", async ({ page, context, baseURL }) => {
  await fixture(context, page, baseURL!);
  const neighbor = await context.newPage();
  await fixture(context, neighbor, baseURL!);
  await neighbor.setViewportSize({ width: 393, height: 727 });
  await neighbor.goto("/dashboard/purchase", { waitUntil: "domcontentloaded" });
  let posts = 0;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route(apiUrl + "/order/BOOKED", async route => {
    if (route.request().method() === "OPTIONS") return reply(route, undefined);
    posts++;
    await gate;
    try { await reply(route, [101, 102]); } catch { /* The request may already be cancelled. */ }
  });
  await ready(page);
  await submit(page).click();
  await expect.poll(() => posts).toBe(1);
  try {
    const pending = (await readJournal(page))[0].entry;
    await neighbor.bringToFront();
    await neighbor.getByRole("button", { name: "Открыть меню разделов профиля" }).click();
    await neighbor.getByRole("dialog").getByRole("button", { name: "Выйти", exact: true }).click();
    await expect(neighbor).toHaveURL(/\/auth\/login/);
    release();
    await expect(page.getByText(/Сессия изменилась в другой вкладке/)).toBeVisible();
    await expect(page.getByTestId("checkout-success")).toHaveCount(0);
    await expect(page.getByTestId("checkout-result-title")).toHaveCount(0);
    expect((await readJournal(page))[0].entry).toEqual({ kind: "review", reason: "logout", key: pending.key });
    expect(posts).toBe(1);
  } finally { release(); }
});
for (const code of ["CHECKOUT_REQUEST_KEY_CONFLICT", "CHECKOUT_REQUEST_KEY_REQUIRED"] as const) {
  test(`${code} does not silently make another BOOKED request`, async ({ page, context, baseURL }) => {
    await fixture(context, page, baseURL!);
    const conflict = code === "CHECKOUT_REQUEST_KEY_CONFLICT";
    const posts: ReturnType<typeof requestSnapshot>[] = [];
    await page.route(apiUrl + "/order/BOOKED", route => {
      if (route.request().method() === "OPTIONS") return reply(route, undefined);
      posts.push(requestSnapshot(route));
      return reply(route, { code, message: "Test rejection" }, conflict ? 409 : 400);
    });
    await ready(page);
    await submit(page).click();
    if (conflict) {
      await expect(page.getByRole("heading", { name: "Конфликт ключа оформления" })).toBeVisible();
      await expect(page.getByText(posts[0].key)).toBeVisible();
      await expect(page.getByRole("button", { name: "Завершить сверку" })).toBeDisabled();
      await expect(page.getByRole("button", { name: "Повторить исходную попытку" })).toHaveCount(0);
      expect((await readJournal(page))[0].entry).toEqual({ kind: "review", reason: "conflict", key: posts[0].key });
    } else {
      await expect(page.getByTestId("checkout-result-dialog")).toContainText("без обязательного ключа оформления");
      expect((await readJournal(page))[0].entry).toEqual({ kind: "empty" });
    }
    expect(posts).toHaveLength(1);
  });
}
