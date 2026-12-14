import { expect, test } from "@playwright/test";
import { adminProductFixture, setupAdmin } from "./helpers/admin";
import { botGiveawayFixture, setupGiveawayConversion } from "./helpers/adminGiveawayConversion";
import { fulfillJson } from "./helpers/mobileAccount";

const api = "http://127.0.0.1:9";
const card = "/catalog/9403/detail";
const fixture = process.env.PLAYWRIGHT_FIXTURE_API_URL ??
  `http://127.0.0.1:${process.env.PLAYWRIGHT_FIXTURE_API_PORT ?? Number(process.env.PLAYWRIGHT_PORT ?? 3000) + 1}`;
const ordinary = { id: 46, name: "Scale Figure", childs: [] };
const adult = { id: 131, name: "NSFW (18+)", childs: [] };

test.skip(!!process.env.TEST_BASE_URL && !process.env.PLAYWRIGHT_FIXTURE_API_URL, "Requires the SSR API fixture");

for (const [role, owner, width, expected, status] of [
  ["ADMIN", 77, 393, true, 200], ["USER", 77, 1280, false, 200],
  ["guest", 77, 1280, false, 200], ["ADMIN", 12, 1280, false, 200],
  ["ADMIN", 77, 1280, false, 403],
] as const) {
  test(`entry for ${role}, owner ${owner}, width ${width}, HTTP ${status}`, async ({ page, baseURL }) => {
    const state = await setupAdmin(page, baseURL, role);
    let deniedReads = 0;
    if (role === "guest") await page.context().clearCookies({ name: "access_token" });
    state.products = [adminProductFixture(902, owner)];
    state.agents.push({ id: 77, login: "fixture", status: "ACTIVE" });
    if (status === 403) await page.route(api + "/admin/actions/products/902", route => {
      if (route.request().method() === "GET") deniedReads++;
      return fulfillJson(route, { code: "ACCESS_DENIED", message: "Доступ запрещён" }, 403);
    });
    await page.setViewportSize({ width, height: 850 });
    await page.goto("/catalog/902/detail");
    await expect(page.getByRole("heading", { name: "Внешняя фигурка без ограничения остатка" })).toBeVisible();
    const edit = page.getByRole("link", { name: "Редактировать", exact: true });
    if (expected) {
      await expect(edit).toHaveAttribute("href", "/admin/products/902?returnTo=%2Fcatalog%2F902%2Fdetail");
      state.role = "USER";
      await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
      await expect(edit).toHaveCount(0);
    } else {
      if (role !== "guest") await expect.poll(() => state.reads.includes("/auth/profile")).toBe(true);
      if (role === "ADMIN" && status === 200) await expect.poll(() => state.reads.includes("/admin/actions/products/902")).toBe(true);
      if (status === 403) await expect.poll(() => deniedReads).toBeGreaterThan(0);
      await expect(edit).toHaveCount(0);
      if (role !== "ADMIN") expect(state.reads.some(path => path.startsWith("/admin/actions/"))).toBe(false);
    }
  });
}

test("card editor confirms category writes, returns to the card and respects 18+ in both directions", async ({ page, request, baseURL }) => {
  const state = await setupAdmin(page, baseURL);
  const product = adminProductFixture(9403);
  state.products = [product];
  let category = ordinary;
  let adultAllowed = true;
  let controlReads = 0;
  const toggle = async (restricted: boolean) => {
    expect((await request.post(`${fixture}/__test/admin-product-category?adult=${restricted}`)).ok()).toBe(true);
  };
  await toggle(false);
  await page.route(api + "/categories", route => fulfillJson(route, [ordinary, adult]));
  await page.route(api + "/product/9403", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    expect(route.request().headers().authorization).toBe("Bearer admin-test-session");
    if (category.id === adult.id && !adultAllowed) {
      return fulfillJson(route, { code: "ADULT_CONTENT_RESTRICTED", message: "Age verification required" }, 403);
    }
    if (state.writes.length) controlReads++;
    return fulfillJson(route, { ...product, categories: [category], imageIds: [], reviews: [], sellerLogin: "bot-two" });
  });
  await page.route(api + "/admin/actions/agents/2/products/9403", async route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    expect(route.request().method()).toBe("PUT");
    expect(route.request().headers().authorization).toBe("Bearer admin-test-session");
    const body = route.request().postDataJSON();
    state.writes.push({ method: "PUT", body, path: "/admin/actions/agents/2/products/9403", search: "" });
    category = body.categoryIds.includes(adult.id) ? adult : ordinary;
    expect(body.categoryIds).toEqual([category.id]);
    await toggle(category.id === adult.id);
    return fulfillJson(route, null);
  });
  const edit = page.getByRole("link", { name: "Редактировать", exact: true });
  const save = page.getByRole("button", { name: "Сохранить изменения", exact: true });
  const select = page.getByRole("combobox", { name: "Категории" });
  const categoryOption = (name: string) => page.getByRole("option", { name, exact: true });
  async function changeCategory(from: string, to: string) {
    await expect(save).toBeEnabled();
    await select.click();
    await categoryOption(from).click();
    await categoryOption(to).click();
    await page.keyboard.press("Escape");
    await save.click();
    await expect(page.getByText("Изменения сохранены", { exact: true })).toBeVisible();
  }
  try {
    await page.goto(card);
    await edit.click();
    await changeCategory(ordinary.name, adult.name);
    await page.getByRole("link", { name: /К карточке/ }).click();
    await expect(page.getByRole("heading", { name: product.name })).toBeVisible();
    await expect(page.getByRole("button", { name: adult.name })).toBeVisible();
    const guest = await request.get(card);
    expect(await guest.text()).not.toContain(product.name);
    adultAllowed = false;
    await page.reload();
    await expect(page.getByRole("heading", { name: "Товар доступен только с 18 лет" })).toBeVisible();
    await expect(edit).toHaveCount(0);
    adultAllowed = true;
    await page.reload();
    await edit.click();
    await changeCategory(adult.name, ordinary.name);
    await page.getByRole("link", { name: /К карточке/ }).click();
    await expect(page.getByRole("button", { name: ordinary.name })).toBeVisible();
    expect(state.writes).toHaveLength(2);
    expect(controlReads).toBeGreaterThanOrEqual(4);
    await page.goto("/admin/products/9403?returnTo=https%3A%2F%2Fexample.test");
    await expect(page.getByRole("link", { name: /К списку/ })).toHaveAttribute("href", "/admin/products");
  } finally {
    await toggle(false);
  }
});

test("public bot giveaway opens its existing editor and returns to the same giveaway", async ({ page, baseURL }) => {
  const state = await setupGiveawayConversion(page, baseURL);
  state.product = botGiveawayFixture();
  await page.goto("/giveaways/101");
  await expect(page.getByRole("heading", { name: state.product.name, exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Редактировать", exact: true }).click();
  await expect(page.getByRole("button", { name: "Сохранить изменения", exact: true })).toBeEnabled();
  await page.getByRole("link", { name: /К карточке/ }).click();
  await expect(page).toHaveURL(/\/giveaways\/101$/);
  await expect(page.getByRole("heading", { name: state.product.name, exact: true })).toBeVisible();
});
