import { expect, test } from "@playwright/test";
import { categories, fulfillJson, image, png, setupMobileAccount } from "./helpers/mobileAccount";

const product = { id: 42, participantId: 1, name: "Товар владельца", description: "Описание", price: 1250, count: 2, prepaymentAmount: 0, currency: "RUB", originality: "ORIGINAL", availability: "PURCHASABLE", categories: [{ id: 2, name: "Аниме" }], imageIds: [77], reviews: [], status: "ACTIVE", externalUrl: null };

for (const role of ["USER", "ADMIN"]) test(`${role}: foreign product cannot initialize editor or image actions`, async ({ page, baseURL }) => {
  await setupMobileAccount(page, baseURL);
  await page.route("**/auth/profile", route => fulfillJson(route, { id: 1, login: "mobile-user", fullName: "Тестовый пользователь", role, email: "user@example.com", imageId: null, exp: 0, type: "access" }));
  const writes: string[] = [];
  const reads: (string | undefined)[] = [];
  let metadata = 0;
  await page.route("**/product/42", route => {
    if (route.request().method() === "GET") reads.push(route.request().headers().authorization);
    if (route.request().method() === "PUT") writes.push("PUT");
    return fulfillJson(route, { ...product, participantId: 2 });
  });
  await page.route("**/images/metadata?*", route => {
    if (route.request().method() === "GET") metadata++;
    return fulfillJson(route, [image]);
  });
  await page.route("**/images?*", route => {
    if (["POST", "DELETE"].includes(route.request().method())) writes.push(route.request().method());
    return fulfillJson(route, null);
  });
  await page.goto("/dashboard/products/42/edit");
  await expect(page.getByText("Нет доступа к редактированию товара", { exact: true })).toBeVisible();
  await expect(page.getByRole("form", { name: "Форма товара" })).toHaveCount(0);
  await expect(page.locator('input[type="file"]')).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Сохранить изменения" })).toHaveCount(0);
  expect(metadata).toBe(0);
  expect(reads).toEqual(["Bearer mobile-account-test"]);
  expect(writes).toEqual([]);
});

test("adult owner can reopen a protected product using authenticated details and metadata", async ({ page, baseURL }) => {
  await setupMobileAccount(page, baseURL);
  const protectedCategory = { id: 131, name: "NSFW (18+)", childs: [] };
  await page.route("**/categories", route => fulfillJson(route, [...categories, protectedCategory]));
  let saved = { ...product };
  const reads: string[] = [];
  const previewReads: string[] = [];
  const writes: number[][] = [];
  const restricted = { code: "ADULT_CONTENT_RESTRICTED", message: "Restricted", status: 403 };
  await page.route("**/product/42", route => {
    if (route.request().method() === "PUT") {
      const body = route.request().postDataJSON();
      writes.push(body.categoryIds);
      saved = { ...saved, categories: body.categoryIds.map((id: number) => id === 131 ? protectedCategory : product.categories[0]) };
      return fulfillJson(route, null);
    }
    if (route.request().method() !== "GET") return fulfillJson(route, null);
    const authorized = !!route.request().headers().authorization;
    reads.push(authorized ? "auth-detail" : "public-detail");
    const denied = saved.categories.some(category => category.id === 131) && !authorized;
    return fulfillJson(route, denied ? restricted : saved, denied ? 403 : 200);
  });
  await page.route("**/images/metadata?*", route => {
    if (route.request().method() !== "GET") return fulfillJson(route, null);
    const authorized = !!route.request().headers().authorization;
    reads.push(authorized ? "auth-metadata" : "public-metadata");
    const denied = saved.categories.some(category => category.id === 131) && !authorized;
    return fulfillJson(route, denied ? restricted : [{ ...image, mediumUrl: "http://127.0.0.1:9/images/77/medium" }], denied ? 403 : 200);
  });
  await page.route("**/images/77/medium", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    const authorization = route.request().headers().authorization;
    if (!authorization) return fulfillJson(route, restricted, 403);
    previewReads.push(authorization);
    return route.fulfill({ contentType: "image/png", body: Buffer.from(png, "base64"), headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" } });
  });
  // Start with an already protected product to exercise reopening, then change both ways.
  saved.categories = [protectedCategory];
  await page.goto("/dashboard/products/42/edit");
  await expect(page.getByRole("form", { name: "Форма товара" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Название товара" })).toHaveValue(product.name);
  await expect(page.getByRole("img", { name: "Изображение 1" })).toHaveAttribute("src", /^blob:/);
  expect(previewReads).toEqual(["Bearer mobile-account-test"]);
  expect(reads).toEqual(["auth-detail", "auth-metadata"]);
  for (const [from, to, destination] of [["NSFW (18+)", "Аниме", 2], ["Аниме", "NSFW (18+)", 131]] as const) {
    const picker = page.getByRole("combobox", { name: "Категория" });
    await expect(picker).toContainText(from);
    await picker.click();
    await page.getByRole("option", { name: from }).click();
    await page.getByRole("option", { name: to }).click();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Сохранить изменения" }).click();
    await expect(page).toHaveURL(/\/dashboard\/products$/);
    expect(writes.at(-1)).toEqual([destination]);
    await page.goto("/dashboard/products/42/edit");
    await expect(picker).toContainText(to);
    await expect(page.getByRole("img", { name: "Изображение 1" })).toHaveAttribute("src", /^blob:/);
  }
  expect(writes).toEqual([[2], [131]]);
  expect(reads.every(read => read.startsWith("auth-"))).toBe(true);
});

for (const scenario of ["401", "403", "minor", "404", "network"] as const) {
  test(`editor blocks all actions after ${scenario} and retries a network failure`, async ({ page, baseURL }) => {
    await setupMobileAccount(page, baseURL);
    let restored = false;
    let writes = 0;
    let metadata = 0;
    await page.route("**/product/42", route => {
      if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
      if (route.request().method() !== "GET") writes++;
      if (restored) return fulfillJson(route, product);
      if (scenario === "network") return route.abort("failed");
      return fulfillJson(route, { code: scenario === "minor" ? "ADULT_CONTENT_RESTRICTED" : "DENIED", message: "Denied" }, scenario === "minor" ? 403 : Number(scenario));
    });
    await page.route("**/images/metadata?*", route => {
      if (route.request().method() === "GET") metadata++;
      return fulfillJson(route, [image]);
    });
    await page.goto("/dashboard/products/42/edit");
    const message = scenario === "network" ? "Не удалось загрузить товар" : scenario === "404" ? "Товар не найден" : scenario === "401" ? "Не удалось подтвердить авторизацию для редактирования товара" : "Нет доступа к редактированию товара";
    await expect(page.getByText(message, { exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("form", { name: "Форма товара" })).toHaveCount(0);
    await expect(page.locator('input[type="file"]')).toHaveCount(0);
    expect(writes).toBe(0);
    expect(metadata).toBe(0);
    if (scenario === "network") {
      restored = true;
      await page.getByRole("button", { name: "Повторить", exact: true }).click();
      await expect(page.getByRole("textbox", { name: "Название товара" })).toHaveValue(product.name);
    }
  });
}

for (const delayed of [false, true]) {
  test(`remote logout and login B discard ${delayed ? "late A response" : "dirty A editor"}`, async ({ page, context }) => {
    const api = "http://127.0.0.1:9";
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let aReads = 0;
    const writes: string[] = [];
    await context.route("**/api/config", route => fulfillJson(route, { apiUrl: api }));
    await context.route(api + "/**", async route => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      const token = request.headers().authorization;
      const isA = token === "Bearer edit-access-A";
      if (request.method() === "OPTIONS") return fulfillJson(route, null);
      if (path === "/auth/login") {
        const a = request.postDataJSON().mail === "a@example.test";
        return fulfillJson(route, { access_token: a ? "edit-access-A" : "edit-access-B", refresh_token: a ? "refresh-A" : "refresh-B" });
      }
      if (path === "/auth/profile" || path === "/participant") {
        return fulfillJson(route, { id: isA ? 1 : 2, login: isA ? "Account-A" : "Account-B", fullName: isA ? "Account A" : "Account B", role: "USER", mail: "fixture@example.test", imageId: null, image: [], status: "ACTIVE", sellerStatus: "DEFAULT", addresses: [], accounts: [], transfers: [], socialNetworks: [], phoneNumber: "", type: "access" });
      }
      if (path === "/product/42" && request.method() === "GET") {
        if (isA) { aReads++; if (delayed) await gate; }
        return fulfillJson(route, product).catch(() => undefined);
      }
      if (path === "/categories") return fulfillJson(route, categories);
      if (path === "/images/metadata") return fulfillJson(route, [image]);
      if (path === "/product/42" || path === "/images") writes.push(`${request.method()} ${path}`);
      return fulfillJson(route, []);
    });
    const login = async (target: typeof page, owner: "a" | "b") => {
      await target.getByLabel(/^Email/).fill(`${owner}@example.test`);
      await target.getByLabel(/^Пароль/).fill("fixture-password");
      await target.getByRole("button", { name: "Войти", exact: true }).click();
      await expect(target.getByRole("link", { name: "Профиль", exact: true })).toHaveAttribute("href", "/dashboard");
      await expect(target).not.toHaveURL(/\/auth\/login/);
    };
    try {
      await page.goto("/auth/login?redirect=%2Fdashboard");
      await login(page, "a");
      const neighbor = await context.newPage();
      await neighbor.goto("/dashboard");
      await expect(neighbor.getByText("Account-A", { exact: true }).first()).toBeVisible();
      await page.goto("/dashboard/products/42/edit");
      await expect.poll(() => aReads).toBe(1);
      if (!delayed) await page.getByRole("textbox", { name: "Название товара" }).fill("Несохранённые данные A");
      else await expect(page.getByText("Загружаем товар для редактирования...")).toBeVisible();
      await neighbor.getByRole("button", { name: "Выход", exact: true }).click();
      await expect(neighbor).toHaveURL(/\/auth\/login/);
      await expect(page.getByRole("form", { name: "Форма товара" })).toHaveCount(0);
      await login(neighbor, "b");
      release();
      await expect(page.getByRole("form", { name: "Форма товара" })).toHaveCount(0);
      await page.goto("/dashboard/products/42/edit");
      await expect(page.getByText("Нет доступа к редактированию товара", { exact: true })).toBeVisible();
      await expect(page.getByRole("textbox", { name: "Название товара" })).toHaveCount(0);
      expect(writes).toEqual([]);
    } finally { release(); }
  });
}
