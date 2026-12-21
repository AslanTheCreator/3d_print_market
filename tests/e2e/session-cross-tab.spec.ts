import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { buyerOrderFixture, fulfillJson, orderFixture, setupMobileAccount } from "./helpers/mobileAccount";
import { setupSettingsAccount } from "./helpers/settingsAccount";

const api = "http://127.0.0.1:9";
const accountA = orderFixture(101, "AWAITING_PREPAYMENT", 1);
const accountB = orderFixture(201, "BOOKED", 2);
const regular = { ...accountB.product, name: "Общая фигурка" };
const adult = { ...accountA.product, name: "Фигурка только для взрослых", categories: [{ id: 131, name: "18+" }] };

async function setup(context: BrowserContext) {
  await context.route("**/api/config", route => fulfillJson(route, { apiUrl: api }));
  await context.route(`${api}/**`, async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === "OPTIONS") return fulfillJson(route, null);
    if (path === "/auth/login") {
      const owner = request.postDataJSON().mail.startsWith("a@") ? "A" : "B";
      return fulfillJson(route, { access_token: `access-${owner}`, refresh_token: `refresh-${owner}` });
    }
    const token = request.headers().authorization;
    const isA = token?.startsWith("Bearer access-A");
    if (path === "/participant" || path === "/auth/profile") {
      if (!token) return fulfillJson(route, null, 401);
      return fulfillJson(route, {
        id: isA ? 101 : 201, login: isA ? "account-A" : "account-B",
        fullName: isA ? "Account A" : "Account B", role: isA ? "ADMIN" : "USER",
        mail: "fixture@example.test", email: "fixture@example.test", imageId: null,
        image: [], status: "ACTIVE", sellerStatus: "DEFAULT", addresses: [], accounts: [],
        transfers: [], socialNetworks: [], phoneNumber: "", exp: 0, type: "access",
      });
    }
    if (path === "/basket/find") return fulfillJson(route, isA ? [
      { product: accountA.product, count: 1, availableCount: 2, enoughStock: true },
    ] : token ? [{ product: accountB.product, count: 1, availableCount: 2, enoughStock: true },
      { product: { ...accountB.product, id: 202 }, count: 1, availableCount: 2, enoughStock: true }] : []);
    if (path === "/favorites/find") return fulfillJson(route, isA ? [accountA.product] : []);
    if (path === "/order/customer") return fulfillJson(route, isA ? [accountA] : []);
    if (path === "/products/find") return fulfillJson(route, isA ? [regular, adult] : [regular]);
    return fulfillJson(route, []);
  });
}

async function login(page: Page, owner: "a" | "b") {
  await page.getByLabel(/^Email/).fill(`${owner}@example.test`);
  await page.getByLabel(/^Пароль/).fill("fixture-password");
  await page.getByRole("button", { name: "Войти", exact: true }).click();
  await expect(page.getByRole("link", { name: "Профиль", exact: true })).toHaveAttribute("href", "/dashboard");
  await expect(page).not.toHaveURL(/\/auth\/login/);
}

const badge = (page: Page, name: string) => page.getByRole("navigation", { name: "Действия в шапке сайта" })
  .getByRole("link", { name, exact: true }).locator(".MuiBadge-badge");

async function openSession(page: Page, context: BrowserContext) {
  await setup(context);
  await page.goto("/auth/login?redirect=%2Fdashboard");
  await login(page, "a");
  await expect(page.getByText("account-A", { exact: true }).first()).toBeVisible();
  const neighbor = await context.newPage();
  await neighbor.goto("/dashboard");
  await expect(neighbor.getByText("account-A", { exact: true }).first()).toBeVisible();
  return neighbor;
}

test("QA-02 profile follows A → guest → B in another tab without document reload", async ({ page, context }) => {
  const neighbor = await openSession(page, context);
  const documentTime = await page.evaluate(() => performance.timeOrigin);
  await neighbor.getByRole("button", { name: "Выход", exact: true }).click();
  await expect(neighbor).toHaveURL(/\/auth\/login/);
  await expect(page.getByText("account-A", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Профиль", exact: true })).toHaveAttribute("href", "/auth/login");
  await login(neighbor, "b");
  await expect(page.getByText("account-B", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("account-A", { exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentTime);
});

test("QA-02 all header counters clear on remote logout and reflect a different account", async ({ page, context }) => {
  const neighbor = await openSession(page, context);
  await page.goto("/about");
  await expect(badge(page, "Корзина")).toHaveText("1");
  await expect(badge(page, "Избранное")).toHaveText("1");
  await expect(badge(page, "Профиль")).toHaveText("1");
  const documentTime = await page.evaluate(() => performance.timeOrigin);
  await neighbor.getByRole("button", { name: "Выход", exact: true }).click();
  await expect(neighbor).toHaveURL(/\/auth\/login/);
  for (const name of ["Корзина", "Избранное", "Профиль"]) await expect(badge(page, name)).toHaveCount(0);
  await login(neighbor, "b");
  await expect(badge(page, "Корзина")).toHaveText("2");
  await expect(badge(page, "Избранное")).toHaveCount(0);
  await expect(badge(page, "Профиль")).toHaveCount(0);
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentTime);
});

test("QA-02 guest receives login and a repeated login of the same account has a fresh scope", async ({ page, context }) => {
  await setup(context);
  await page.goto("/about");
  await page.evaluate(() => {
    const observed = window as Window & { qa02Generations?: string[] };
    observed.qa02Generations = [];
    window.addEventListener("storage", event => {
      if (event.key === "figurzilla:auth-generation" && event.newValue) observed.qa02Generations?.push(event.newValue);
    });
  });
  const neighbor = await context.newPage();
  await neighbor.goto("/auth/login?redirect=%2Fdashboard");
  const documentTime = await page.evaluate(() => performance.timeOrigin);
  await login(neighbor, "a");
  await expect(badge(page, "Корзина")).toHaveText("1");
  await page.getByRole("link", { name: "Профиль", exact: true }).click();
  await expect(page.getByText("account-A", { exact: true }).first()).toBeVisible();
  await neighbor.getByRole("button", { name: "Выход", exact: true }).click();
  await expect(neighbor).toHaveURL(/\/auth\/login/);
  await expect(page.getByText("account-A", { exact: true })).toHaveCount(0);
  const profileRead = page.waitForRequest(request => request.url() === api + "/participant" && request.headers().authorization === "Bearer access-A");
  await login(neighbor, "a");
  await profileRead;
  await expect(page.getByText("account-A", { exact: true }).first()).toBeVisible();
  const generations = await page.evaluate(() => (window as Window & { qa02Generations?: string[] }).qa02Generations);
  expect(generations).toHaveLength(3);
  expect(new Set(generations).size).toBe(3);
  expect(generations?.every(generation => /^[0-9a-f]{32}$/.test(generation))).toBe(true);
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentTime);
});

test("QA-02 adult to minor updates the open search and hides protected results", async ({ page, context }) => {
  const neighbor = await openSession(page, context);
  await page.goto("/catalog/search?query=fixture");
  await expect(page.getByText(adult.name, { exact: true })).toBeVisible();
  const documentTime = await page.evaluate(() => performance.timeOrigin);
  await neighbor.getByRole("button", { name: "Выход", exact: true }).click();
  await expect(neighbor).toHaveURL(/\/auth\/login/);
  await expect(page.getByText(adult.name, { exact: true })).toHaveCount(0);
  await login(neighbor, "b");
  await expect(page.getByRole("link", { name: "Профиль", exact: true })).toHaveAttribute("href", "/dashboard");
  await expect(page.getByText(regular.name, { exact: true })).toBeVisible();
  await expect(page.getByText(adult.name, { exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentTime);
});

test("QA-02 ADMIN to USER revokes the already open administrative page", async ({ page, context }) => {
  const neighbor = await openSession(page, context);
  await page.goto("/admin");
  await expect(page.getByText("Панель администратора", { exact: true })).toBeVisible();
  const documentTime = await page.evaluate(() => performance.timeOrigin);
  await neighbor.goto("/dashboard");
  await neighbor.getByRole("button", { name: "Выход", exact: true }).click();
  await expect(neighbor).toHaveURL(/\/auth\/login/);
  await expect(page.getByText("Панель администратора", { exact: true })).toHaveCount(0);
  await login(neighbor, "b");
  await expect(page.getByText("Доступ разрешён только администратору.")).toBeVisible();
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentTime);
});

test("F18 delayed group cancellation response stays in the source account", async ({ page, context }) => {
  const neighbor = await openSession(page, context);
  const promotion = { code: "PRIVATE-F18", originalGoodsAmount: "4500.00", discountAmount: "500.00",
    checkoutId: "2a957f1c-ec13-4c35-aaa2-ff758b175e87" };
  const orders = [ { ...buyerOrderFixture(101, "BOOKED", 20), promotion }, { ...buyerOrderFixture(102, "BOOKED", 19), promotion } ];
  const current = { ...buyerOrderFixture(201, "BOOKED", 20), product: { ...accountB.product, sellerId: 10 } };
  await page.route(api + "/order/customer", route => fulfillJson(route,
    route.request().headers().authorization === "Bearer access-A" ? orders : [current]));
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let writes = 0;
  let finished = false;
  await page.route("**/order/101/CANCELLED", async route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    writes++;
    if (!route.request().postDataJSON().cancelPromoGroup) return fulfillJson(route, { code: "ORDER_PROMO_GROUP_REQUIRED", message: "Группа" }, 409);
    await gate;
    await fulfillJson(route, 101).catch(() => {});
    finished = true;
  });
  try {
    await page.goto("/dashboard/purchase");
    await page.getByRole("button", { name: "Отменить", exact: true }).first().click();
    const form = page.getByRole("dialog");
    await form.getByLabel("Причина отмены").fill("Отмена F18");
    await form.getByRole("button", { name: "Отменить заказ", exact: true }).click();
    await form.getByRole("button", { name: "Отменить всю группу" }).click();
    await expect.poll(() => writes).toBe(2);
    await neighbor.getByRole("button", { name: "Выход", exact: true }).click();
    await expect(neighbor).toHaveURL(/\/auth\/login/);
    await login(neighbor, "b");
    await expect(page.getByRole("link", { name: "Профиль", exact: true })).toHaveAttribute("href", "/dashboard");
    release();
    await expect.poll(() => finished).toBe(true);
    await expect(page.getByText(/PRIVATE-F18|Группа заказов отменена/)).toHaveCount(0);
    expect(writes).toBe(2);
  } finally { release(); }
});

test("F17 delayed private promotion snapshot cannot appear in another account", async ({page, context}) => {
  const neighbor = await openSession(page, context);
  const oldOrder = { ...accountA, promotion: {
    code: "PRIVATE-HISTORICAL-PROMO", originalGoodsAmount: "4500.00", discountAmount: "500.00", checkoutId: null,
  } };
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let started = false;
  let finished = false;
  await page.route(api + "/order/customer", async route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    if (route.request().headers().authorization !== "Bearer access-A") return fulfillJson(route, [accountB]);
    started = true;
    await gate;
    await fulfillJson(route, [oldOrder]).catch(() => {});
    finished = true;
  });
  try {
    await page.goto("/dashboard/purchase");
    const time = await page.evaluate(() => performance.timeOrigin);
    await expect.poll(() => started).toBe(true);
    await neighbor.getByRole("button", { name: "Выход", exact: true }).click();
    await expect(neighbor).toHaveURL(/\/auth\/login/);
    await login(neighbor, "b");
    await expect(page.getByRole("link", { name: "Профиль", exact: true })).toHaveAttribute("href", "/dashboard");
    release();
    await expect.poll(() => finished).toBe(true);
    await expect(page.getByText(/PRIVATE-HISTORICAL-PROMO/)).toHaveCount(0);
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(time);
    if (new URL(page.url()).pathname !== "/dashboard/purchase") {
      await page.getByRole("link", { name: "Профиль", exact: true }).click();
      await page.getByRole("link", { name: "Покупки", exact: true }).first().click();
    }
    await expect(page.getByRole("button", { name: "Подробнее о заказе №201" }).first()).toBeVisible();
    await expect(page.getByTestId("order-promotion")).toHaveCount(0);
  } finally { release(); }
});

for (const status of [200, 401]) test(`QA-02 delayed A refresh (${status}) and private read cannot affect B`, async ({ page, context }) => {
  const neighbor = await openSession(page, context);
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  let refreshStarted = false;
  let favoritesStarted = false;
  let refreshFinished = false;
  let favoritesFinished = false;
  await page.route(api + "/auth/refresh", async route => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: {
      "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "x-refresh-token",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
    } });
    refreshStarted = true;
    await pending;
    await fulfillJson(route, status === 200 ? "late-access-A" : { message: "Expired" }, status).catch(() => {});
    refreshFinished = true;
  });
  await page.route(api + "/basket/find", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    return route.request().headers().authorization === "Bearer access-A"
      ? fulfillJson(route, { code: "TOKEN_INVALID_OR_EXPIRED" }, 401)
      : fulfillJson(route, [{ product: accountB.product, count: 1, availableCount: 2, enoughStock: true }]);
  });
  await page.route(api + "/favorites/find", async route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    if (route.request().headers().authorization !== "Bearer access-A") return fulfillJson(route, []);
    favoritesStarted = true;
    await pending;
    await fulfillJson(route, [accountA.product]).catch(() => {});
    favoritesFinished = true;
  });
  try {
    await page.goto("/about");
    await expect.poll(() => refreshStarted && favoritesStarted).toBe(true);
    await neighbor.getByRole("button", { name: "Выход", exact: true }).click();
    await expect(neighbor).toHaveURL(/\/auth\/login/);
    await login(neighbor, "b");
    await expect(badge(page, "Корзина")).toHaveText("1");
    await expect(badge(page, "Избранное")).toHaveCount(0);
  } finally { release(); }
  await expect.poll(() => refreshFinished && favoritesFinished).toBe(true);
  await expect(page.getByRole("link", { name: "Профиль", exact: true })).toHaveAttribute("href", "/dashboard");
  await expect(badge(page, "Избранное")).toHaveCount(0);
  await page.getByRole("link", { name: "Профиль", exact: true }).click();
  await expect(page.getByText("account-B", { exact: true }).first()).toBeVisible();
  const cookies = Object.fromEntries((await context.cookies()).map(cookie => [cookie.name, cookie.value]));
  expect(cookies.access_token).toBe("access-B");
  expect(cookies.refresh_token).toBe("refresh-B");
});

test("QA-02 denied localStorage uses the generation notification without writing private data", async ({ page, context }) => {
  await context.addInitScript(() => {
    const deny = () => { throw new DOMException("Denied", "SecurityError"); };
    Object.defineProperty(window, "localStorage", { get: deny });
  });
  const neighbor = await openSession(page, context);
  await neighbor.getByRole("button", { name: "Выход", exact: true }).click();
  await expect(neighbor).toHaveURL(/\/auth\/login/);
  await expect(page.getByText("account-A", { exact: true })).toHaveCount(0);
  await login(neighbor, "b");
  await expect(page.getByText("account-B", { exact: true }).first()).toBeVisible();
});

test("QA-02 refresh in a neighboring tab preserves an unsaved form and the session generation", async ({ page, context }) => {
  const neighbor = await openSession(page, context);
  await page.goto("/dashboard/products/new");
  const name = page.getByRole("textbox", { name: "Название товара" });
  await name.fill("Несохранённый ввод A");
  await name.evaluate(element => { (window as Window & { qa02Field?: Element }).qa02Field = element; });
  const epoch = await page.evaluate(() => localStorage.getItem("figurzilla:auth-generation"));
  let refreshes = 0;
  await neighbor.route(api + "/basket/find", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    return route.request().headers().authorization === "Bearer access-A"
      ? fulfillJson(route, { code: "TOKEN_INVALID_OR_EXPIRED" }, 401)
      : fulfillJson(route, []);
  });
  await neighbor.route(api + "/auth/refresh", route => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: {
      "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "x-refresh-token",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
    } });
    refreshes++;
    return fulfillJson(route, "access-A-refreshed");
  });
  await neighbor.goto("/about");
  await expect.poll(() => refreshes).toBe(1);
  await expect.poll(async () => (await context.cookies()).find(cookie => cookie.name === "access_token")?.value).toBe("access-A-refreshed");
  await page.bringToFront();
  await expect(name).toHaveValue("Несохранённый ввод A");
  expect(await name.evaluate(element => (window as Window & { qa02Field?: Element }).qa02Field === element)).toBe(true);
  expect(await page.evaluate(() => localStorage.getItem("figurzilla:auth-generation"))).toBe(epoch);
});

test("QA-02 a delayed login in one tab cannot replace the completed login of another tab", async ({ page, context }) => {
  await setup(context);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let started = false;
  let finished = false;
  await page.route(api + "/auth/login", async route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    started = true;
    await gate;
    await fulfillJson(route, { access_token: "late-access-A", refresh_token: "late-refresh-A" }).catch(() => {});
    finished = true;
  });
  await page.goto("/auth/login?redirect=%2Fdashboard");
  const neighbor = await context.newPage();
  await neighbor.goto("/auth/login?redirect=%2Fdashboard");
  await page.getByLabel(/^Email/).fill("a@example.test");
  await page.getByLabel(/^Пароль/).fill("fixture-password");
  await page.getByRole("button", { name: "Войти", exact: true }).click();
  try {
    await expect.poll(() => started).toBe(true);
    await login(neighbor, "b");
    await expect(page.getByRole("link", { name: "Профиль", exact: true })).toHaveAttribute("href", "/dashboard");
  } finally { release(); }
  await expect.poll(() => finished).toBe(true);
  await expect(page).toHaveURL(/\/auth\/login/);
  await page.getByRole("link", { name: "Профиль", exact: true }).click();
  await expect(page.getByText("account-B", { exact: true }).first()).toBeVisible();
  expect((await context.cookies()).find(cookie => cookie.name === "refresh_token")?.value).toBe("refresh-B");
});

test("QA-02 old settings save cannot continue queued writes or reconcile under B", async ({ page, context, baseURL }) => {
  const state = await setupSettingsAccount(page, baseURL);
  const neighbor = await context.newPage();
  await setupMobileAccount(neighbor, baseURL);
  await neighbor.route(api + "/auth/login", route => fulfillJson(route, { access_token: "access-B", refresh_token: "refresh-B" }));
  const readsB: string[] = [];
  await page.route(api + "/accounts", route => {
    if (route.request().method() === "GET" && route.request().headers().authorization === "Bearer access-B") {
      readsB.push(route.request().method());
      return fulfillJson(route, [{ id: 41, participantId: 2, transferMoney: "BANK_CARD", username: "Получатель B", entityValue: "4000000000005678", comment: "" }]);
    }
    return route.fallback();
  });
  let release!: () => void;
  state.writeGate = new Promise<void>(resolve => { release = resolve; });
  await neighbor.goto("/dashboard");
  await page.goto("/dashboard/settings?tab=payment");
  await page.getByRole("textbox", { name: "Имя получателя" }).first().fill("Старый ввод A");
  await page.getByRole("checkbox", { name: "Включить раздел «Перевод по СБП»" }).check();
  await page.getByRole("textbox", { name: "Имя получателя" }).last().fill("Получатель A для СБП");
  await page.getByRole("textbox", { name: "Номер телефона" }).fill("+79990000123");
  await page.getByRole("button", { name: "Сохранить", exact: true }).click();
  try {
    await expect.poll(() => state.writes.length).toBe(1);
    await neighbor.getByRole("button", { name: "Выход", exact: true }).click();
    await expect(neighbor).toHaveURL(/\/auth\/login/);
    await expect(page.getByRole("textbox", { name: "Номер телефона" })).toHaveCount(0);
    await login(neighbor, "b");
    await expect(page.getByRole("textbox", { name: "Имя получателя" })).toHaveValue("Получатель B");
  } finally { release(); }
  await expect.poll(() => state.records["/accounts"][0].username).toBe("Старый ввод A");
  await expect(page.getByRole("textbox", { name: "Имя получателя" })).toHaveValue("Получатель B");
  expect(state.writes).toHaveLength(1);
  expect(readsB).toHaveLength(1);
});

test("QA-02 cookie commit waits for the browser-wide session lock", async ({ page, context }) => {
  const neighbor = await openSession(page, context);
  await page.evaluate(() => {
    const state = window as Window & { qa02ReleaseLock?: () => void };
    void navigator.locks.request("figurzilla:auth-generation", () => new Promise<void>(resolve => {
      state.qa02ReleaseLock = resolve;
    }));
  });
  await expect.poll(() => page.evaluate(() => Boolean((window as Window & { qa02ReleaseLock?: () => void }).qa02ReleaseLock))).toBe(true);
  try {
    await neighbor.getByRole("button", { name: "Выход", exact: true }).click();
    await expect.poll(() => page.evaluate(async () => (await navigator.locks.query()).pending?.some(lock => lock.name === "figurzilla:auth-generation"))).toBe(true);
    expect((await context.cookies()).find(cookie => cookie.name === "access_token")?.value).toBe("access-A");
  } finally {
    await page.evaluate(() => (window as Window & { qa02ReleaseLock?: () => void }).qa02ReleaseLock?.());
  }
  await expect(neighbor).toHaveURL(/\/auth\/login/);
  await expect(page.getByText("account-A", { exact: true })).toHaveCount(0);
  await expect.poll(async () => (await context.cookies()).find(cookie => cookie.name === "access_token")).toBeUndefined();
});
