import { expect, test, type Page } from "@playwright/test";
import type { PromoCode } from "../../src/entities/promo-code";
import { setupAdmin } from "./helpers/admin";
import { fulfillJson } from "./helpers/mobileAccount";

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
    details: 0, holdList: (_status: string | null) => Promise.resolve(), holdWrite: Promise.resolve(), loseCreateResponse: false,
    createError: null as { code: string; status: number } | null, deny: false };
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
      return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" } });
    }
    if (!item) throw new Error("Unknown fixture promo");
    item.enabled = body.enabled;
    item.status = body.enabled ? "ACTIVE" : "DISABLED";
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
  const list = page.getByRole("list", { name: "Список промокодов" });
  const firstRow = list.getByRole("listitem").filter({ hasText: "FIGURE-1" });
  const secondRow = list.getByRole("listitem").filter({ hasText: "FIGURE-2" });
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
