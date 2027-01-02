import { expect, test, type Page, type TestInfo } from "@playwright/test";
import type { PromoCode } from "../../src/entities/promo-code";
import { setupAdmin } from "./helpers/admin";
import { expectNoOverflow, fulfillJson } from "./helpers/mobileAccount";

const path = "/admin/promocodes";
const api = "http://127.0.0.1:9";
const expires = "2099-02-01T00:00:00+03:00";
const promo = (id: number, status: PromoCode["status"] = "ACTIVE"): PromoCode => ({
  id, code: `FIGURE-${id}`, sellerId: 18, currency: "RUB", minGoodsAmount: "4000.00",
  discountAmount: "500.00", expiresAt: expires, enabled: status !== "DISABLED", status,
});

function gate() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => { release = resolve; });
  return { promise, release };
}

async function setup(page: Page, baseURL: string | undefined, rows: PromoCode[] = [promo(1)], role = "ADMIN") {
  const admin = await setupAdmin(page, baseURL, role);
  const state = { admin, rows, lists: [] as string[], writes: [] as { method: string; body: unknown }[],
    details: 0, holdList: (_status: string | null) => Promise.resolve(), holdWrite: Promise.resolve(), loseCreateResponse: false, loseStatusResponse: false, loseDeleteResponse: false,
    createError: null as { code: string; status: number } | null, deny: false, listError: false };
  await page.route(api + "/participants/find", async (route) => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    return fulfillJson(route, [{ id: 77, login: "other" }, { id: 18, login: "regular-seller" }]);
  });
  await page.route((url) => url.origin === api && url.pathname.startsWith(path), async (route) => {
    const method = route.request().method();
    if (method === "OPTIONS") return route.fulfill({ status: 204, headers: {
      "access-control-allow-origin": "*", "access-control-allow-methods": "GET, POST, PATCH, DELETE, OPTIONS",
      "access-control-allow-headers": "authorization, content-type",
    } });
    if (state.deny || admin.role !== "ADMIN") return fulfillJson(route, { code: "ACCESS_DENIED", message: "Forbidden" }, 403);
    const url = new URL(route.request().url());
    const id = Number(url.pathname.split("/")[3]);
    const item = state.rows.find((row) => row.id === id);
    if (method === "GET") {
      if (id) {
        state.details++;
        return item ? fulfillJson(route, item) : fulfillJson(route, { code: "PROMO_CODE_NOT_FOUND", message: "Missing" }, 404);
      }
      state.lists.push(url.search);
      if (state.listError) return fulfillJson(route, { code: "READ_FAILED", message: "Список недоступен" }, 500);
      const status = url.searchParams.get("status"), seller = url.searchParams.get("sellerId");
      const start = Number(url.searchParams.get("page")) * Number(url.searchParams.get("size"));
      const result = state.rows.filter((row) => (!status || row.status === status) && (!seller || row.sellerId === Number(seller)))
        .slice(start, start + Number(url.searchParams.get("size")));
      await state.holdList(status);
      return fulfillJson(route, result).catch(() => {});
    }
    const body = route.request().postDataJSON();
    state.writes.push({ method, body });
    await state.holdWrite;
    if (method === "POST") {
      if (state.createError) return fulfillJson(route, { code: state.createError.code, message: "Refused" }, state.createError.status);
      const created = { ...promo(101), ...body };
      state.rows.unshift(created);
      if (state.loseCreateResponse) return route.abort("connectionreset").catch(() => {});
      return fulfillJson(route, created, 201);
    }
    if (method === "DELETE") {
      state.rows = state.rows.filter((row) => row.id !== id);
      if (state.loseDeleteResponse) return route.abort("connectionreset").catch(() => {});
      return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" } });
    }
    if (!item) throw new Error("Unknown fixture promo");
    item.enabled = body.enabled;
    item.status = body.enabled ? "ACTIVE" : "DISABLED";
    if (state.loseStatusResponse) return route.abort("connectionreset").catch(() => {});
    return fulfillJson(route, item);
  });
  return state;
}

async function fillCreate(page: Page) {
  await page.getByRole("button", { name: "Создать промокод" }).click();
  const form = page.getByRole("dialog", { name: "Создать промокод" });
  await form.getByLabel("Код", { exact: true }).fill(" figure-test ");
  await form.getByLabel("ID продавца").fill("18");
  await form.getByRole("button", { name: "Найти продавца" }).click();
  await expect(form.getByText("Выбран продавец", { exact: false })).toHaveCount(0);
  await form.getByRole("button", { name: "Выбрать regular-seller (ID 18)" }).click();
  await expect(form.getByText("Выбран продавец regular-seller (ID 18)")).toBeVisible();
  await form.getByLabel("Валюта").selectOption("GBP");
  await form.getByLabel("Минимальная сумма товаров").fill("99999999999999999.99");
  await form.getByLabel("Фиксированная скидка").fill("0,01");
  await form.getByLabel(/Окончание действия/).fill("2099-02-01T00:00");
  return form;
}

test("creates with exact decimal strings and Moscow time, reuses the receipt, blocks double submit", async ({ page, baseURL }) => {
  const state = await setup(page, baseURL);
  const hold = gate();
  state.holdWrite = hold.promise;
  await page.goto(path);
  const form = await fillCreate(page);
  await form.getByLabel("Фиксированная скидка").fill("0.001");
  await form.getByRole("button", { name: "Создать", exact: true }).click();
  await expect(form.getByText(/Больше 0/)).toBeVisible();
  expect(state.writes).toHaveLength(0);
  await form.getByLabel("Фиксированная скидка").fill("0,01");
  await form.getByRole("button", { name: "Создать", exact: true }).dblclick({ delay: 5 });
  await expect.poll(() => state.writes.length).toBe(1);
  await expect(form.getByRole("button", { name: "Создаём…" })).toBeDisabled();
  expect(state.writes[0]).toEqual({ method: "POST", body: { code: "FIGURE-TEST", sellerId: 18,
    currency: "GBP", minGoodsAmount: "99999999999999999.99", discountAmount: "0.01", expiresAt: "2099-01-31T21:00:00.000Z" } });
  hold.release();
  await expect(page.getByRole("dialog", { name: "FIGURE-TEST" })).toBeVisible();
  await page.getByRole("button", { name: "Закрыть" }).click();
  await expect(page.getByRole("button", { name: "Открыть промокод FIGURE-TEST" })).toBeVisible();
});

test("duplicate is inline, uncertain POST keeps the draft and is never replayed", async ({ page, baseURL }) => {
  const state = await setup(page, baseURL);
  state.createError = { code: "PROMO_CODE_DUPLICATE", status: 409 };
  await page.goto(path);
  await page.getByLabel("Статус", { exact: true }).selectOption("EXPIRED");
  const form = await fillCreate(page);
  const submit = form.getByRole("button", { name: "Создать", exact: true });
  await submit.click();
  await expect(form.getByText("Промокод с таким кодом уже существует")).toBeVisible();
  expect(state.writes).toHaveLength(1);
  state.createError = null;
  state.loseCreateResponse = true;
  await form.getByLabel("Код", { exact: true }).fill("different-code");
  await submit.click();
  await expect(form.getByText(/Результат создания неизвестен/)).toBeVisible();
  await form.getByRole("button", { name: "Проверить список" }).click();
  await expect(form).toBeHidden();
  await expect(page.locator("form").filter({ has: page.getByRole("button", { name: "Применить продавца" }) }).getByLabel("ID продавца")).toHaveValue("18");
  await expect(page.getByRole("button", { name: "Открыть промокод DIFFERENT-CODE" })).toBeVisible();
  await page.getByRole("button", { name: "Создать промокод" }).click();
  await expect(form.getByLabel("Код", { exact: true })).toHaveValue("different-code");
  await expect(form.getByText("Выбран продавец regular-seller (ID 18)")).toBeVisible();
  await expect(form.getByLabel("Валюта")).toHaveValue("GBP");
  await expect(form.getByLabel("Минимальная сумма товаров")).toHaveValue("99999999999999999.99");
  await expect(form.getByLabel("Фиксированная скидка")).toHaveValue("0,01");
  await expect(form.getByLabel("Окончание действия (МСК, UTC+03:00)", { exact: true })).toHaveValue("2099-02-01T00:00");
  expect(state.writes).toHaveLength(2);
});

test("keeps the form when the backend rejects an ID absent from public search", async ({ page, baseURL }) => {
  const state = await setup(page, baseURL);
  state.createError = { code: "PARTICIPANT_NOT_FOUND", status: 404 };
  await page.goto(path);
  const form = await fillCreate(page);
  await form.getByLabel("ID продавца").fill("1234");
  await form.getByRole("button", { name: "Найти продавца" }).click();
  await form.getByRole("button", { name: "Использовать ID 1234" }).click();
  await form.getByRole("button", { name: "Создать", exact: true }).click();
  await expect(form.getByText("Продавец не найден. Проверьте ID")).toBeVisible();
  await expect(form.getByLabel("Код", { exact: true })).toHaveValue(" figure-test ");
  expect(state.writes[0]?.body).toMatchObject({ sellerId: 1234 });
});

test("guest reaches sign-in without a promo API request", async ({ page }) => {
  let requests = 0;
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.origin === api && url.pathname === path) requests++;
  });
  await page.goto(path);
  await expect(page).toHaveURL(/\/auth\/login/);
  expect(requests).toBe(0);
});

test("ignores a delayed old filter and synchronizes status changes with the active filter", async ({ page, baseURL }) => {
  const state = await setup(page, baseURL, [promo(1), promo(2, "DISABLED")]);
  await page.goto(path);
  const status = page.getByLabel("Статус", { exact: true });
  const hold = gate();
  state.holdList = (value) => value === "ACTIVE" ? hold.promise : Promise.resolve();
  await status.selectOption("ACTIVE");
  await expect.poll(() => state.lists.some((query) => query.includes("status=ACTIVE"))).toBe(true);
  await status.selectOption("DISABLED");
  await expect(page.getByRole("button", { name: "Открыть промокод FIGURE-2" })).toBeVisible();
  hold.release();
  await expect(page.getByRole("button", { name: "Открыть промокод FIGURE-1" })).toHaveCount(0);
  await page.getByRole("button", { name: "Открыть промокод FIGURE-2" }).click();
  await page.getByRole("button", { name: "Включить", exact: true }).click();
  await expect(page.getByRole("dialog").getByText("Активен", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Отключить", exact: true }).click();
  await expect(page.getByRole("dialog").getByText("Отключён", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Включить", exact: true }).click();
  await expect(page.getByRole("dialog").getByText("Активен", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Закрыть" }).click();
  await expect(page.getByText("Промокоды не найдены.")).toBeVisible();
  expect(state.writes.map((call) => call.body)).toEqual([{ enabled: true }, { enabled: false }, { enabled: true }]);
});

test("deletes only after confirmation, returns from the last page, handles a speculative empty page", async ({ page, baseURL }) => {
  const state = await setup(page, baseURL, Array.from({ length: 21 }, (_row, index) => promo(index + 1)));
  await page.goto(path);
  await page.getByRole("button", { name: "Далее" }).click();
  await page.getByRole("button", { name: "Открыть промокод FIGURE-21" }).click();
  await page.getByRole("button", { name: "Удалить", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Удалить промокод FIGURE-21?" })).toBeVisible();
  expect(state.writes).toHaveLength(0);
  await page.getByRole("button", { name: "Отмена" }).click();
  await page.getByRole("button", { name: "Удалить", exact: true }).click();
  await page.getByRole("button", { name: "Подтвердить удаление" }).click();
  await expect(page.getByText("Страница 1")).toBeVisible();
  await expect(page.getByText("Промокод FIGURE-21 удалён.")).toBeVisible();
  await page.getByRole("button", { name: "Далее" }).click();
  await expect(page.getByText(/Вернитесь на предыдущую/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Далее" })).toBeDisabled();
  expect(state.writes.map((write) => write.method)).toEqual(["DELETE"]);
});

test("refreshes the list and the open card when expiry passes", async ({ page, baseURL }) => {
  const now = Date.now(), expiry = new Date(now + 60_000).toISOString();
  const row = { ...promo(1, "DISABLED"), expiresAt: expiry };
  const later = { ...promo(2), expiresAt: new Date(now + 120_000).toISOString() };
  const state = await setup(page, baseURL, [row, later]);
  await page.clock.install({ time: now });
  await page.goto(path);
  await page.getByRole("button", { name: "Открыть промокод FIGURE-1" }).click();
  await expect(page.getByRole("button", { name: "Включить" })).toBeVisible();
  row.status = "EXPIRED";
  const reads = state.details;
  await page.clock.fastForward(61_000);
  await expect(page.getByRole("dialog").getByText("Истёк", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Включить" })).toHaveCount(0);
  await page.getByRole("button", { name: "Закрыть" }).click();
  const list = page.getByRole("table", { name: "Список промокодов" });
  const firstRow = list.getByRole("row").filter({ hasText: "FIGURE-1" });
  const secondRow = list.getByRole("row").filter({ hasText: "FIGURE-2" });
  await expect(firstRow.getByText("Истёк", { exact: true })).toBeVisible();
  await expect(secondRow.getByText("Активен", { exact: true })).toBeVisible();
  later.status = "EXPIRED";
  await page.clock.fastForward(60_000);
  await expect(secondRow.getByText("Истёк", { exact: true })).toBeVisible();
  expect(state.details).toBeGreaterThan(reads);
  expect(state.writes).toHaveLength(0);
});

test("protects private data on permission loss and after signing in with another account", async ({ page, baseURL }) => {
  const state = await setup(page, baseURL);
  await page.goto(path);
  await expect(page.getByRole("button", { name: "Открыть промокод FIGURE-1" })).toBeVisible();
  state.deny = true;
  await page.getByRole("button", { name: "Обновить список" }).click();
  await expect(page.getByText("Доступ к промокодам запрещён.")).toBeVisible();
  await expect(page.getByText("FIGURE-1", { exact: true })).toHaveCount(0);
  state.deny = false;
  await page.getByRole("button", { name: "Проверить доступ" }).click();
  await expect(page.getByRole("button", { name: "Открыть промокод FIGURE-1" })).toBeVisible();
  const hold = gate();
  state.holdList = () => hold.promise;
  const reads = state.lists.length;
  await page.getByRole("button", { name: "Обновить список" }).click();
  await expect.poll(() => state.lists.length).toBeGreaterThan(reads);
  await page.getByRole("button", { name: "Выйти" }).click();
  await expect(page).toHaveURL(/auth\/login/);
  state.admin.role = "USER";
  await page.route(api + "/auth/login", (route) => fulfillJson(route, { access_token: "user-b", refresh_token: "refresh-b" }));
  await page.goto(`/auth/login?redirect=${encodeURIComponent(path)}`);
  await expect.poll(() => page.getByRole("button", { name: "Войти", exact: true }).evaluate((button) =>
    Object.keys(button).some((key) => key.startsWith("__reactProps$")))).toBe(true);
  await page.getByLabel(/^Email/).fill("user@example.test");
  await page.getByLabel(/^Пароль/).fill("pass1234");
  await page.getByRole("button", { name: "Войти", exact: true }).click();
  hold.release();
  await expect(page.getByText("Доступ разрешён только администратору.")).toBeVisible();
  await expect(page.getByText("FIGURE-1", { exact: true })).toHaveCount(0);
  expect(state.lists.length).toBe(reads + 1);
});

test("mobile menu and details fit the viewport", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await setup(page, baseURL, [{ ...promo(1, "EXPIRED"), code: "LONG_CODE_".repeat(6) }]);
  await page.goto(path);
  await page.getByRole("button", { name: "Открыть меню админки" }).click();
  await expect(page.getByRole("link", { name: "Промокоды" })).toBeVisible();
  await page.getByRole("link", { name: "Промокоды" }).click();
  await page.getByRole("button", { name: /Открыть промокод/ }).click();
  await expect(page.getByRole("dialog").getByText("Истёк")).toBeVisible();
  await expect(page.getByRole("button", { name: "Включить" })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
});

const visualPromos = (): PromoCode[] => [
  { ...promo(12), code: "WELCOME500", sellerId: 12, minGoodsAmount: "3000.00", expiresAt: "2027-01-31T23:59:37+03:00" },
  { ...promo(13), code: "FIGURE1000", sellerId: 12, currency: "USD", discountAmount: "1000.25", minGoodsAmount: "5000.00", expiresAt: "2027-02-15T18:00:00+03:00" },
  { ...promo(18, "DISABLED"), code: "ANIME20", currency: "EUR", discountAmount: "800.00", expiresAt: "2027-02-20T12:00:00+03:00" },
  { ...promo(21, "EXPIRED"), code: "NEWYEAR", sellerId: 12, currency: "JPY", discountAmount: "1500.00", minGoodsAmount: "6000.00", expiresAt: "2027-01-01T00:00:00+03:00" },
  { ...promo(24, "EXPIRED"), code: "BF2026", currency: "CNY", discountAmount: "1000.00", minGoodsAmount: "4500.00", expiresAt: "2026-11-28T12:00:00+03:00" },
  { ...promo(25), code: "FIGURZILLA700", sellerId: 12, currency: "GBP", discountAmount: "700.00", minGoodsAmount: "99999999999999999.99", expiresAt: "2027-03-10T23:59:00+03:00" },
  { ...promo(26), code: "LONG_CODE_" + "A".repeat(54), currency: "RUB", minGoodsAmount: "3500.00", expiresAt: "2027-03-11T12:00:00+03:00" },
];
async function promoScreenshot(page: Page, info: TestInfo, file: string) {
  await expectNoOverflow(page);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ animations: "disabled", path: info.outputPath(file + ".png") });
}
test("C07-D1 responsive promo workspace exact amounts, clipboard, focus and network invariance", async ({ page, context, baseURL }, info) => {
  test.setTimeout(60_000);
  const state = await setup(page, baseURL, visualPromos());
  await page.clock.setFixedTime(new Date("2027-01-01T12:00:00Z"));
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: baseURL! });
  let sellerLookups = 0;
  page.on("request", request => { if (new URL(request.url()).pathname === "/participants/find" && request.method() !== "OPTIONS") sellerLookups++; });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(path);
  const table = page.getByRole("table", { name: "Список промокодов" });
  await expect(table.getByRole("row")).toHaveCount(8);
  await expect(table.getByRole("columnheader", { name: "Промокод" })).toBeVisible();
  await expect(page.getByTestId("admin-promo-row-12").locator(".promo-expiry")).toHaveText("31.01.2027, 23:59", { useInnerText: true });
  await expect(page.getByTestId("admin-promo-row-25").getByText("99 999 999 999 999 999,99 £", { exact: true })).toBeVisible();
  for (const [id, value] of [[12, "500 ₽"], [13, "1 000,25 $"], [18, "800 €"], [21, "1 500 ¥"], [24, "1 000 CN¥"], [25, "700 £"]] as const)
    await expect(page.getByTestId(`admin-promo-row-${id}`).getByText(value, { exact: true })).toBeVisible();
  const longCode = state.rows[6].code;
  expect(longCode).toHaveLength(64);
  await expect(table.getByText(longCode, { exact: true })).toBeVisible();
  const reads = [...state.lists], adminReads = [...state.admin.reads];
  await promoScreenshot(page, info, "desktop-1440");
  await page.setViewportSize({ width: 1280, height: 900 });
  await promoScreenshot(page, info, "desktop-1280-expanded");
  await page.getByRole("button", { name: "Свернуть боковую панель" }).click();
  await expect.poll(async () => (await page.getByTestId("admin-sidebar").boundingBox())?.width).toBe(64);
  await promoScreenshot(page, info, "desktop-1280-collapsed");
  await page.getByRole("button", { name: "Развернуть боковую панель" }).click();
  await expect.poll(async () => (await page.getByTestId("admin-sidebar").boundingBox())?.width).toBe(232);
  for (const width of [1024, 768, 320, 393]) {
    await page.setViewportSize({ width, height: 727 });
    await expectNoOverflow(page);
    await expect(page.getByTestId("admin-promo-row-26").getByText(longCode, { exact: true })).toBeVisible();
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  await promoScreenshot(page, info, "mobile-393");
  await expect(page.getByRole("group", { name: "Быстрые очереди" }).getByRole("button")).toHaveCount(4);
  expect(state.lists).toEqual(reads); expect(state.admin.reads).toEqual(adminReads); expect(state.details).toBe(0);
  expect(sellerLookups).toBe(0); expect(state.writes).toEqual([]);
  const copy = page.getByRole("button", { name: "Копировать промокод WELCOME500" });
  await copy.click(); await expect(page.getByText("Код промокода скопирован", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("WELCOME500");
  await page.evaluate(() => { Object.defineProperty(navigator.clipboard, "writeText", { configurable: true, value: () => Promise.reject(new Error("Denied")) }); });
  await copy.click(); await expect(page.getByText("Не удалось скопировать код промокода", { exact: true })).toBeVisible();
  const open = page.getByRole("button", { name: "Открыть промокод WELCOME500" });
  await open.click(); await expect(page.getByRole("dialog", { name: "WELCOME500" })).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.getByRole("dialog", { name: "WELCOME500" })).toBeVisible();
  await page.getByRole("button", { name: "Закрыть" }).click();
  await expect(open).toBeFocused();
  expect(state.details).toBe(1); expect(state.lists).toEqual(reads); expect(state.writes).toEqual([]);
});

test("C07-D1 queues synchronize with server seller filters and pagination; loading error and empty are distinct", async ({ page, baseURL }, info) => {
  const rows = [...visualPromos(), ...Array.from({ length: 20 }, (_, index) => ({ ...promo(100 + index), sellerId: 12 }))];
  const state = await setup(page, baseURL, rows);
  await page.clock.setFixedTime(new Date("2027-01-01T12:00:00Z"));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(path);
  const status = page.getByLabel("Статус", { exact: true });
  const queue = (label: string) => page.getByRole("group", { name: "Быстрые очереди" }).getByRole("button", { name: label, exact: true });
  await expect(queue("Все")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("admin-promo-row-12")).toBeVisible();
  expect(Object.fromEntries(new URLSearchParams(state.lists.at(-1)))).toEqual({ page: "0", size: "20" });
  await page.getByRole("button", { name: "Далее", exact: true }).click();
  await expect(page.getByText("Страница 2", { exact: true })).toBeVisible();
  await expect(page.getByTestId("admin-promo-row-119")).toBeVisible();
  await queue("Активные").click(); await expect(status).toHaveValue("ACTIVE");
  await expect(page.getByText("Страница 1", { exact: true })).toBeVisible();
  await expect(page.getByTestId("admin-promo-row-12")).toBeVisible();
  expect(new URLSearchParams(state.lists.at(-1)).get("page")).toBe("0");
  expect(new URLSearchParams(state.lists.at(-1)).get("status")).toBe("ACTIVE");
  const seller = page.getByLabel("ID продавца", { exact: true });
  const previous = state.lists.length;
  await seller.fill("12"); expect(state.lists).toHaveLength(previous);
  await page.getByRole("button", { name: "Применить продавца" }).click();
  await expect.poll(() => new URLSearchParams(state.lists.at(-1)).get("sellerId")).toBe("12");
  await expect(page.getByTestId("admin-promo-row-12")).toBeVisible();
  await status.selectOption("DISABLED");
  await expect(queue("Отключённые")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("Промокоды не найдены.", { exact: true })).toBeVisible();
  await promoScreenshot(page, info, "empty-filter");
  await status.selectOption("EXPIRED");
  await expect(queue("Истёкшие")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("admin-promo-row-21")).toBeVisible();
  expect(new URLSearchParams(state.lists.at(-1)).get("sellerId")).toBe("12");
  expect(new URLSearchParams(state.lists.at(-1)).get("status")).toBe("EXPIRED");
  await promoScreenshot(page, info, "selected-queue");
  await page.getByRole("button", { name: "Сбросить фильтры" }).click();
  await expect(status).toHaveValue(""); await expect(seller).toHaveValue("");
  await expect(queue("Все")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("admin-promo-row-12")).toBeVisible();
  const resetReads = state.lists.length;
  await page.getByRole("button", { name: "Обновить список" }).click();
  await expect.poll(() => state.lists.length).toBeGreaterThan(resetReads);
  expect(new URLSearchParams(state.lists.at(-1)).has("sellerId")).toBe(false);
  expect(new URLSearchParams(state.lists.at(-1)).has("status")).toBe(false);
  const hold = gate(); state.holdList = () => hold.promise;
  await queue("Отключённые").click();
  await expect(page.getByRole("progressbar", { name: "Загрузка данных" })).toBeVisible();
  await expect(page.getByText("Промокоды не найдены.", { exact: true })).toHaveCount(0);
  hold.release();
  await expect(page.getByTestId("admin-promo-row-18")).toBeVisible();
  state.listError = true;
  await page.getByRole("button", { name: "Обновить список" }).click();
  await expect(page.getByText("Список недоступен", { exact: true })).toBeVisible();
  await expect(page.getByText("Промокоды не найдены.", { exact: true })).toHaveCount(0);
  state.listError = false; await page.getByRole("button", { name: "Повторить" }).click();
  await expect(page.getByTestId("admin-promo-row-18")).toBeVisible();
  expect(state.writes).toEqual([]);
});

test("C07-D1 ADMIN account revision discards old promo list and open details", async ({ page, context, baseURL }) => {
  const state = await setup(page, baseURL, [promo(1)]);
  await page.goto(path);
  await page.getByRole("button", { name: "Открыть промокод FIGURE-1" }).click();
  await expect(page.getByRole("dialog", { name: "FIGURE-1" })).toBeVisible();
  const neighbor = await context.newPage();
  try {
    await neighbor.goto(`${baseURL}/api/config`);
    state.rows = [{ ...promo(2), code: "OTHER-ADMIN" }];
    await context.addCookies([{ name: "access_token", value: "other-admin-session", url: baseURL! }]);
    await neighbor.evaluate(() => localStorage.setItem("figurzilla:auth-generation", "c07-d1-other-admin"));
    await expect(page.getByRole("dialog", { name: "FIGURE-1" })).toHaveCount(0);
    await expect(page.getByText("FIGURE-1", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Открыть промокод OTHER-ADMIN" })).toBeVisible();
    expect(state.writes).toEqual([]);
  } finally { await neighbor.close(); }
});

test("C07-D1 lost status and deletion responses recover through detail reads only", async ({ page, baseURL }) => {
  const state = await setup(page, baseURL);
  await page.goto(path);
  await page.getByRole("button", { name: "Открыть промокод FIGURE-1" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Активен", { exact: true })).toBeVisible();
  state.loseStatusResponse = true;
  await dialog.getByRole("button", { name: "Отключить", exact: true }).click();
  await expect(dialog.getByText(/Результат операции неизвестен/)).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Отключить", exact: true })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Удалить", exact: true })).toBeDisabled();
  await dialog.getByRole("button", { name: "Проверить данные" }).click();
  await expect(dialog.getByText("Отключён", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Включить", exact: true })).toBeEnabled();
  expect(state.writes.map(write => write.method)).toEqual(["PATCH"]);
  state.loseDeleteResponse = true;
  await dialog.getByRole("button", { name: "Удалить", exact: true }).click();
  await dialog.getByRole("button", { name: "Подтвердить удаление" }).click();
  await expect(dialog.getByText(/Результат операции неизвестен/)).toBeVisible();
  await dialog.getByRole("button", { name: "Проверить данные" }).click();
  await expect(dialog.getByText("Промокод не найден.", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Закрыть" }).click();
  await expect(page.getByText("Промокоды не найдены.", { exact: true })).toBeVisible();
  expect(state.writes.map(write => write.method)).toEqual(["PATCH", "DELETE"]);
});

test("C07-D1 pending creation retains the draft and single POST across viewport changes", async ({ page, baseURL }) => {
  const state = await setup(page, baseURL);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(path);
  const form = await fillCreate(page);
  await page.setViewportSize({ width: 393, height: 727 });
  await expect(form.getByLabel("Код", { exact: true })).toHaveValue(" figure-test ");
  await expect(form.getByLabel("Минимальная сумма товаров")).toHaveValue("99999999999999999.99");
  const reads = [...state.lists], detailReads = state.details;
  const hold = gate(); state.holdWrite = hold.promise;
  try {
    await form.getByRole("button", { name: "Создать", exact: true }).click();
    await expect.poll(() => state.writes.length).toBe(1);
    for (const width of [1280, 320, 393]) {
      await page.setViewportSize({ width, height: 727 });
      await expect(form.getByLabel("Код", { exact: true })).toHaveValue(" figure-test ");
      await expect(form.getByRole("button", { name: "Создаём…" })).toBeDisabled();
      await expectNoOverflow(page);
    }
    expect(state.writes).toHaveLength(1);
    expect(state.lists).toEqual(reads); expect(state.details).toBe(detailReads);
  } finally { hold.release(); }
  await expect(page.getByRole("dialog", { name: "FIGURE-TEST" })).toBeVisible();
  expect(state.writes).toHaveLength(1);
});
