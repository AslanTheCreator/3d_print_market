import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { adminProductFixture, setupAdmin } from "./helpers/admin";
import { expectNoOverflow, fulfillJson, image } from "./helpers/mobileAccount";

const row = (page: Page, id: number) => page.getByTestId(`admin-product-row-${id}`);
const rows = (page: Page) => page.getByTestId(/^admin-product-row-\d+$/);
const queue = (page: Page, name: string) => page.getByRole("group", { name: "Быстрые очереди товаров" }).getByRole("button", { name, exact: true });
const status = (page: Page) => page.getByRole("combobox", { name: "Статус товара" });
const search = (page: Page) => page.getByRole("textbox", { name: "Поиск по названию или ID" });
const trigger = (page: Page, id: number) => row(page, id).getByRole("button", { name: `Действия товара #${id}` });
const menu = (page: Page, id: number) => page.getByRole("menu", { name: `Действия товара #${id}` });
const dialog = (page: Page) => page.getByRole("dialog");
const confirm = (page: Page) => dialog(page).getByRole("button", { name: "Подтвердить" });

async function screenshot(page: Page, info: TestInfo, file: string) {
  await expectNoOverflow(page);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ animations: "disabled", path: info.outputPath(`${file}.png`) });
}

async function setupVisual(page: Page, baseURL: string | undefined) {
  const state = await setupAdmin(page, baseURL);
  state.agents[0].login = "figure-studio";
  state.agents[1].login = "bot-three";
  const samples = [
    ["Коллекционная фигурка дракона", "ACTIVE", 12, 5900],
    ["Фигурка аниме «Рейна»", "BLOCKED", 5, 12990],
    ["Миниатюра рыцаря", "TIME_EXPIRED", 3, 8490.125],
    ["Фигурка самурая «Такэо»", "AWAITING_GIVEAWAY", null, 0],
    ["Фигурка «Лисичка Мико»", "ACTIVE", 0, 11990],
    ["Бюст средневекового охотника", "DELETED", null, 7490],
    ["Фигурка певицы Хикари", "ACTIVE", 17, 6990],
    ["Фигурка «Лесной дракон»", "BLOCKED", 6, 9990],
    ["Коллекционная фигурка с очень длинным названием серии «Хранитель северного королевства»", "ACTIVE", 4, 7290],
    ["Миниатюра мага", "ACTIVE", null, 3800],
    ["Фигурка путешественника", "TIME_EXPIRED", 2, 5000],
    ["Лимитированная фигурка мечника", "ACTIVE", 1, 150.25],
  ] as const;
  state.products = samples.map(([name, status, count, price], index) => ({
    ...adminProductFixture(5123 - index, index % 2 ? 3 : 2), name, status, count, price,
    currency: index === 11 ? "USD" : "RUB",
    availability: status === "AWAITING_GIVEAWAY" ? "GIVEAWAY" : "EXTERNAL_PRODUCT",
    createdAt: `2026-12-${String(27 - index).padStart(2, "0")}T13:14:00Z`,
    ...(status === "AWAITING_GIVEAWAY" && { giveawayEnabled: true }),
  }));
  const files = await Promise.all(Array.from({ length: 9 }, (_, i) => readFile(path.resolve(`tests/e2e/helpers/fixtures/admin-order-thumbnails/${i + 1}.jpg`))));
  const relationReads: number[] = [], metadataReads: number[] = [], variantReads: number[] = [];
  let forbidden = false;
  await page.route(/http:\/\/127\.0\.0\.1:9\/(?:product\/\d+|admin\/actions\/giveaways\/\d+)$/, route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    expect(route.request().headers().authorization).toBe("Bearer admin-test-session");
    const id = Number(new URL(route.request().url()).pathname.split("/").pop());
    const product = state.products.find(item => item.id === id);
    relationReads.push(id);
    if (!product || product.status === "DELETED") return fulfillJson(route, { message: "Товар недоступен" }, 404);
    const index = 5123 - id;
    const relations = { categories: [{ id: 1 }], imageIds: index === 9 ? [] : [9000 + index] };
    return fulfillJson(route, product.availability === "GIVEAWAY" ? { product, ...relations } : { ...product, ...relations });
  });
  await page.route("**/images/metadata?**", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    expect(route.request().headers().authorization).toBe("Bearer admin-test-session");
    const ids = new URL(route.request().url()).searchParams.get("ids")!.split(",").map(Number);
    metadataReads.push(...ids);
    return fulfillJson(route, ids.map(id => {
      const url = `http://127.0.0.1:9/images/${id}/thumbnail`;
      return { ...image, id, contentType: "image/jpeg", width: 96, height: 96, originalUrl: url, mediumUrl: url, thumbnailUrl: url };
    }));
  });
  await page.route(/http:\/\/127\.0\.0\.1:9\/images\/\d+\/thumbnail$/, async route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    expect(route.request().headers().authorization).toBe("Bearer admin-test-session");
    const id = Number(new URL(route.request().url()).pathname.split("/").at(-2));
    variantReads.push(id);
    if (forbidden) return fulfillJson(route, { message: "Изображение недоступно" }, 403);
    return route.fulfill({ contentType: "image/jpeg", body: files[(id - 9000) % files.length], headers: { "Access-Control-Allow-Origin": "*" } });
  });
  return { state, relationReads, metadataReads, variantReads, denyMedia: () => { forbidden = true; } };
}

test("C07-C1 workspace visual states, protected images and no extra resize reads", async ({ page, baseURL }, info) => {
  const { state, relationReads, metadataReads, variantReads } = await setupVisual(page, baseURL);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/admin/products");
  await expect(rows(page)).toHaveCount(12);
  await expect(queue(page, "Все")).toHaveAttribute("aria-pressed", "true");
  for (const [id, label] of [[5123, "Активен"], [5122, "Заблокирован"], [5121, "Истёк"], [5120, "Запланирован розыгрыш"], [5118, "Удалён"]] as const) {
    await expect(row(page, id).getByText(label, { exact: true })).toBeVisible();
  }
  await expect(row(page, 5121)).toContainText("8 490,125 ₽");
  await expect(row(page, 5112)).toContainText("150,25 $");
  await expect(row(page, 5123).locator(".product-created")).toContainText("27.12.2026");
  await expect(row(page, 5119).locator(".product-stock")).toHaveText(/0$/);
  await expect(row(page, 5114)).toContainText("Без ограничения");
  await expect(row(page, 5120).locator(".product-price")).toContainText("Розыгрыш");
  await expect(row(page, 5120).locator(".product-stock")).toContainText("—");
  await expect(row(page, 5123).getByRole("link").first()).toHaveAttribute("href", "/catalog/5123/detail");
  await expect(row(page, 5123).getByRole("link").first()).toHaveAttribute("target", "_blank");
  await expect(row(page, 5123).getByRole("link").first()).toHaveAttribute("rel", "noopener noreferrer");
  await expect(row(page, 5120).getByRole("link").first()).toHaveAttribute("href", "/giveaways/5120");
  await expect(row(page, 5122).locator('a[href^="/catalog/"]')).toHaveCount(0);
  await expect(row(page, 5121).locator('a[href^="/catalog/"]')).toHaveCount(0);
  await expect(row(page, 5118).getByRole("link")).toHaveCount(0);
  await expect(row(page, 5118).getByRole("img", { name: "Превью недоступно" })).toBeVisible();
  await expect.poll(() => page.locator('[data-testid="admin-product-preview"] img').evaluateAll(images => images.filter(img => (img as HTMLImageElement).complete && (img as HTMLImageElement).naturalWidth > 0).length)).toBe(10);
  expect(relationReads).toHaveLength(12); expect(new Set(relationReads).size).toBe(12);
  expect(metadataReads).toHaveLength(10); expect(variantReads).toHaveLength(10);
  const apiReads = [...state.reads], media = [...variantReads];
  await expect(page.getByRole("table", { name: "Товары ботов" }).getByRole("columnheader")).toHaveCount(7);
  await expect.poll(async () => Math.abs((await row(page, 5123).getByRole("link", { name: "Редактировать" }).boundingBox())!.y - (await trigger(page, 5123).boundingBox())!.y)).toBeLessThan(3);
  await screenshot(page, info, "desktop-1440-expanded");
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(page.getByRole("columnheader", { name: "Действия" })).toBeVisible();
  await expect.poll(async () => Math.abs((await row(page, 5123).getByRole("link", { name: "Редактировать" }).boundingBox())!.y - (await trigger(page, 5123).boundingBox())!.y)).toBeLessThan(3);
  await screenshot(page, info, "desktop-1280-expanded");
  await page.getByRole("button", { name: "Свернуть боковую панель" }).click();
  await expect.poll(async () => (await page.getByTestId("admin-sidebar").boundingBox())?.width).toBe(64);
  await screenshot(page, info, "desktop-1280-collapsed");
  await page.getByRole("button", { name: "Развернуть боковую панель" }).click();
  await expect.poll(async () => (await page.getByTestId("admin-sidebar").boundingBox())?.width).toBe(232);
  for (const width of [1024, 768, 320, 393]) {
    await page.setViewportSize({ width, height: 727 });
    await expectNoOverflow(page);
    await expect(rows(page)).toHaveCount(12);
    for (const locator of [trigger(page, 5123), queue(page, "Все"), search(page), status(page)]) {
      const bounds = await locator.boundingBox(); expect(bounds!.width, `${width}: ${locator}`).toBeGreaterThanOrEqual(44); expect(bounds!.height, `${width}: ${locator}`).toBeGreaterThanOrEqual(44);
    }
  }
  await expect(row(page, 5123)).toBeVisible();
  await screenshot(page, info, "mobile-393");
  expect(state.reads).toEqual(apiReads); expect(variantReads).toEqual(media); expect(relationReads).toHaveLength(12); expect(metadataReads).toHaveLength(10);
  await trigger(page, 5123).click();
  await expect(menu(page, 5123).getByRole("menuitem", { name: "Заблокировать" })).toBeVisible();
  await page.keyboard.press("Escape"); await expect(trigger(page, 5123)).toBeFocused();
  await page.setViewportSize({ width: 1440, height: 900 });
  await trigger(page, 5123).click();
  await expect(menu(page, 5123).getByRole("menuitem", { name: "Открыть на сайте" })).toHaveAttribute("href", "/catalog/5123/detail");
  await screenshot(page, info, "context-menu");
  await expect(menu(page, 5123).getByRole("menuitem", { name: "Копировать ID" })).toBeVisible();
  await page.keyboard.press("Escape");
  await trigger(page, 5120).click(); await expect(menu(page, 5120).getByRole("menuitem")).toHaveCount(2); await page.keyboard.press("Escape");
  await trigger(page, 5118).click(); await expect(menu(page, 5118).getByRole("menuitem")).toHaveCount(1); await page.keyboard.press("Escape");
  await queue(page, "Активные").click(); await expect(rows(page)).toHaveCount(6);
  await expect(queue(page, "Активные")).toHaveAttribute("aria-pressed", "true");
  await screenshot(page, info, "active-queue");
  await search(page).fill("Отсутствующий товар"); await search(page).press("Enter");
  await expect(page.getByText("Товары не найдены")).toBeVisible();
  await screenshot(page, info, "empty-queue");
  expect(state.writes).toEqual([]);
});

test("C07-C1 filters apply before pagination, reset and editor return including fixed bot", async ({ page, baseURL }) => {
  const state = await setupAdmin(page, baseURL);
  state.products = Array.from({ length: 43 }, (_, index) => ({ ...adminProductFixture(100 + index, index < 41 ? 2 : 3), status: index === 0 ? "DELETED" : index === 1 ? "AWAITING_GIVEAWAY" : index === 2 ? "BLOCKED" : index === 3 ? "TIME_EXPIRED" : "ACTIVE" }));
  await page.goto("/admin/products");
  await expect(rows(page)).toHaveCount(20);
  await expect(row(page, 142)).toBeVisible();
  await expect.poll(() => state.reads.filter(value => /^\/product\/\d+$/.test(value)).length).toBe(20);
  expect(state.reads).not.toContain("/product/104");
  const listReads = state.reads.filter(value => /\/agents\/\d+\/products$/.test(value));
  await page.getByRole("button", { name: "Далее" }).click(); await expect(page).toHaveURL(url => url.searchParams.get("page") === "1");
  await expect(row(page, 122)).toBeVisible();
  await page.getByRole("button", { name: "Далее" }).click();
  await expect(rows(page)).toHaveCount(3);
  await status(page).click(); await page.getByRole("option", { name: "Удалённые" }).click();
  await expect(rows(page)).toHaveCount(1); await expect(row(page, 100)).toBeVisible();
  await expect(queue(page, "Все")).toHaveAttribute("aria-pressed", "false");
  await expect(page).toHaveURL(url => url.searchParams.get("status") === "DELETED" && url.searchParams.get("page") === "0");
  await queue(page, "Истёкшие").click(); await expect(row(page, 103)).toBeVisible();
  await expect(status(page)).toContainText("Истёкшие");
  await queue(page, "Все").click();
  await page.getByRole("combobox", { name: "Бот" }).click(); await page.getByRole("option", { name: "bot-two" }).click();
  await search(page).fill("104"); await search(page).press("Enter");
  await expect(rows(page)).toHaveCount(1); await expect(row(page, 104)).toBeVisible();
  expect(state.reads.filter(value => /\/agents\/\d+\/products$/.test(value))).toEqual(listReads);
  const back = new URL(page.url()).pathname + new URL(page.url()).search;
  const editor = row(page, 104).getByRole("link", { name: "Редактировать" });
  expect(new URL((await editor.getAttribute("href"))!, baseURL).searchParams.get("returnTo")).toBe(back);
  await editor.click();
  await page.getByRole("link", { name: "К списку товаров", exact: true }).click();
  await expect(search(page)).toHaveValue("104"); await expect(rows(page)).toHaveCount(1);
  await page.reload(); await expect(search(page)).toHaveValue("104"); await expect(rows(page)).toHaveCount(1);
  await search(page).fill("ещё не отправлено"); await page.getByRole("button", { name: "Сбросить" }).click();
  await expect(search(page)).toHaveValue(""); await expect(rows(page)).toHaveCount(20);
  await expect(queue(page, "Все")).toHaveAttribute("aria-pressed", "true");
  state.reads.length = 0;
  await page.goto("/admin/agents/2?tab=products&agent=3");
  await expect(rows(page)).toHaveCount(20); await expect(row(page, 140)).toBeVisible(); await expect(row(page, 142)).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Бот" })).toHaveCount(0);
  expect(state.reads.filter(value => /\/agents\/\d+\/products$/.test(value))).toEqual(["/admin/actions/agents/2/products"]);
  await queue(page, "Заблокированные").click(); await expect(row(page, 102)).toBeVisible();
  await expect(page).toHaveURL(url => url.pathname === "/admin/agents/2" && url.searchParams.get("tab") === "products" && url.searchParams.get("status") === "BLOCKED");
  await row(page, 102).getByRole("link", { name: "Редактировать" }).click();
  await page.getByRole("link", { name: "К списку товаров", exact: true }).click();
  await expect(row(page, 102)).toBeVisible(); await expect(page).toHaveURL(/tab=products/);
  expect(state.writes).toEqual([]);
});

test("C07-C1 status menu confirmation, error, retained operation and all allowed actions", async ({ page, baseURL }) => {
  const state = await setupAdmin(page, baseURL);
  state.products = [adminProductFixture(101), { ...adminProductFixture(102), status: "BLOCKED" }, { ...adminProductFixture(103), status: "TIME_EXPIRED" }];
  let gate = Promise.resolve();
  let release!: () => void;
  let putStatus = 500;
  await page.route("**/admin/actions/product/101?**", async route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    expect(route.request().method()).toBe("PUT"); expect(route.request().headers().authorization).toBe("Bearer admin-test-session");
    const url = new URL(route.request().url()); state.writes.push({ path: url.pathname, method: "PUT", search: url.search, body: null });
    await gate;
    if (putStatus === 200) state.products[0].status = url.searchParams.get("productStatus")!;
    return fulfillJson(route, putStatus === 200 ? null : { message: "Статус не изменён" }, putStatus);
  });
  await page.route("**/admin/actions/agents/2/products/103/extend", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    expect(route.request().method()).toBe("POST");
    state.writes.push({ path: new URL(route.request().url()).pathname, method: "POST", search: "", body: null });
    state.products[2].status = "ACTIVE"; return fulfillJson(route, null);
  });
  await page.goto("/admin/products?status=ACTIVE");
  await trigger(page, 101).click(); await menu(page, 101).getByRole("menuitem", { name: "Заблокировать" }).click();
  await expect(dialog(page)).toContainText("Заблокировать товар?");
  expect(state.writes).toEqual([]);
  await dialog(page).getByRole("button", { name: "Отмена" }).click(); await expect(dialog(page)).toHaveCount(0); await expect(trigger(page, 101)).toBeFocused();
  await trigger(page, 101).click(); await menu(page, 101).getByRole("menuitem", { name: "Заблокировать" }).click();
  await confirm(page).click(); await expect(dialog(page).getByRole("alert")).toBeVisible(); await expect(confirm(page)).toBeEnabled();
  expect(state.writes).toHaveLength(1);
  putStatus = 200; gate = new Promise(resolve => { release = resolve; });
  try {
    await confirm(page).click(); await expect.poll(() => state.writes.length).toBe(2);
    await expect(confirm(page)).toBeDisabled(); await expect(dialog(page).getByRole("button", { name: "Отмена" })).toBeDisabled();
    await page.setViewportSize({ width: 393, height: 727 });
    await expect(dialog(page)).toBeVisible();
    await page.evaluate(() => history.replaceState(null, "", "/admin/products?status=BLOCKED"));
    await expect(row(page, 101)).toHaveCount(0); await expect(dialog(page)).toBeVisible(); await expect(confirm(page)).toBeDisabled();
  } finally { release(); }
  await expect(dialog(page)).toHaveCount(0); await expect(page.getByText("Статус товара обновлён")).toBeVisible();
  await expect(row(page, 101)).toContainText("Заблокирован");
  expect(state.writes.map(write => [write.path, write.search])).toEqual([["/admin/actions/product/101", "?productStatus=BLOCKED"], ["/admin/actions/product/101", "?productStatus=BLOCKED"]]);
  await trigger(page, 102).click(); await menu(page, 102).getByRole("menuitem", { name: "Восстановить" }).click(); await confirm(page).click();
  await expect(row(page, 102)).toHaveCount(0); await queue(page, "Истёкшие").click();
  await trigger(page, 103).click(); await menu(page, 103).getByRole("menuitem", { name: "Продлить" }).click(); await confirm(page).click();
  await expect(row(page, 103)).toHaveCount(0); await expect(dialog(page)).toHaveCount(0);
  expect(state.writes.slice(2).map(write => [write.method, write.path, write.search])).toEqual([["PUT", "/admin/actions/product/102", "?productStatus=ACTIVE"], ["POST", "/admin/actions/agents/2/products/103/extend", ""]]);
});

test("C07-C1 partial and unavailable catalogue keeps addressed retry and accurate empty states", async ({ page, baseURL }) => {
  const state = await setupAdmin(page, baseURL);
  state.products = [adminProductFixture(101), { ...adminProductFixture(102, 3), price: null as unknown as number }, { ...adminProductFixture(103, 3), price: 10.123, currency: "XTS", count: null }];
  state.agentsStatus = 500;
  await page.goto("/admin/products");
  await expect(page.getByRole("alert")).toBeVisible(); await expect(rows(page)).toHaveCount(0);
  await expect(page.getByText("Товаров пока нет")).toHaveCount(0);
  state.agentsStatus = 200; state.failedAgent = 3;
  await page.getByRole("button", { name: "Повторить" }).click();
  await expect(row(page, 101)).toBeVisible(); await expect(page.getByText(/Неполная выдача/)).toBeVisible();
  await expect(row(page, 102)).toHaveCount(0);
  state.failedAgent = 0; const prior = state.reads.filter(path => path.endsWith("/agents/2/products")).length;
  await page.getByRole("button", { name: "Повторить" }).click(); await expect(row(page, 102)).toBeVisible();
  await expect(row(page, 102).locator(".product-price")).toContainText("Не указана");
  await expect(row(page, 103)).toContainText("10.123 XTS");
  expect(state.reads.filter(path => path.endsWith("/agents/2/products"))).toHaveLength(prior);
  state.products = [];
  await page.getByRole("button", { name: "Обновить" }).click(); await expect(page.getByText("Товаров пока нет")).toBeVisible();
  expect(state.writes).toEqual([]);
});

test("C07-C1 protected preview fails closed on forbidden variant and ADMIN access loss", async ({ page, baseURL }) => {
  const { state, denyMedia, variantReads } = await setupVisual(page, baseURL);
  await page.goto("/admin/products");
  await expect(row(page, 5123).locator("img")).toBeVisible();
  const initial = variantReads.length;
  denyMedia();
  await page.clock.setFixedTime(new Date(await page.evaluate(() => Date.now()) + 180_000));
  await page.evaluate(() => { window.dispatchEvent(new Event("offline")); window.dispatchEvent(new Event("online")); });
  await expect.poll(() => variantReads.length).toBeGreaterThan(initial);
  await expect(row(page, 5123).getByRole("img", { name: "Превью недоступно" })).toBeVisible();
  await expect(row(page, 5123).locator("img")).toHaveCount(0);
  state.role = "USER";
  await page.clock.setFixedTime(new Date(await page.evaluate(() => Date.now()) + 180_000));
  await page.evaluate(() => { window.dispatchEvent(new Event("offline")); window.dispatchEvent(new Event("online")); });
  await expect(page.getByText("Доступ разрешён только администратору.")).toBeVisible();
  await expect(rows(page)).toHaveCount(0);
  expect(state.writes).toEqual([]);
});

test("C07-C1 owner guard and account switch cancel stale preflight and isolate previews", async ({ page, context, baseURL }) => {
  const state = await setupAdmin(page, baseURL);
  const oldToken = "admin-test-session", newToken = "c07-c1-second-admin";
  const picture = await readFile(path.resolve("tests/e2e/helpers/fixtures/admin-order-thumbnails/1.jpg"));
  let mismatched = true;
  let entered = false;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const imageReads: string[] = [];
  await page.route("**/auth/profile", route => fulfillJson(route, { id: route.request().headers().authorization === `Bearer ${newToken}` ? 42 : 1, role: "ADMIN", login: "admin", imageId: null, exp: 0, type: "access" }));
  await page.route("**/images/metadata?**", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    const url = "http://127.0.0.1:9/images/77/thumbnail";
    return fulfillJson(route, [{ ...image, originalUrl: url, mediumUrl: url, thumbnailUrl: url, contentType: "image/jpeg" }]);
  });
  await page.route("**/images/77/thumbnail", async route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    const bearer = route.request().headers().authorization!;
    imageReads.push(bearer);
    if (bearer !== `Bearer ${oldToken}`) return fulfillJson(route, { message: "Недоступно" }, 403);
    return route.fulfill({ contentType: "image/jpeg", body: picture, headers: { "Access-Control-Allow-Origin": "*" } });
  });
  await page.route("**/admin/actions/products/101", async route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    expect(route.request().headers().authorization).toBe(`Bearer ${oldToken}`);
    const product = { ...state.products[0] };
    if (mismatched) return fulfillJson(route, { ...product, participantId: 3 });
    entered = true; await gate; return fulfillJson(route, product).catch(() => undefined);
  });
  await page.goto("/admin/products");
  await expect(row(page, 101).locator("img")).toBeVisible();
  await trigger(page, 101).click(); await menu(page, 101).getByRole("menuitem", { name: "Заблокировать" }).click(); await confirm(page).click();
  await expect(dialog(page).getByText(/владелец.*изменились/)).toBeVisible();
  expect(state.writes).toEqual([]);
  await dialog(page).getByRole("button", { name: "Отмена" }).click();
  mismatched = false;
  await trigger(page, 101).click(); await menu(page, 101).getByRole("menuitem", { name: "Заблокировать" }).click(); await confirm(page).click();
  await expect.poll(() => entered).toBe(true);
  const neighbor = await context.newPage();
  try {
    await neighbor.route("**/api/config", route => fulfillJson(route, { apiUrl: "http://127.0.0.1:9" }));
    await neighbor.goto(`${baseURL}/api/config`);
    state.products = [{ ...adminProductFixture(101), name: "Товар другого ADMIN" }];
    await context.addCookies([{ name: "access_token", value: newToken, url: baseURL! }]);
    await neighbor.evaluate(() => localStorage.setItem("figurzilla:auth-generation", "c07-c1-other-admin"));
    await expect(dialog(page)).toHaveCount(0);
    release();
    await expect(row(page, 101).getByText("Товар другого ADMIN")).toBeVisible();
    await expect(row(page, 101).getByRole("img", { name: "Превью недоступно" })).toBeVisible();
    await expect(row(page, 101).locator("img")).toHaveCount(0);
    expect(imageReads).toContain(`Bearer ${oldToken}`); expect(imageReads).toContain(`Bearer ${newToken}`);
    expect(state.writes).toEqual([]);
  } finally { release(); await neighbor.close(); }
});

test("C07-C1 CR-01 mismatched owner is excluded before identity confirmation and retry is addressed", async ({ page, baseURL }) => {
  const state = await setupAdmin(page, baseURL);
  const own = adminProductFixture(101);
  const actual = { ...adminProductFixture(102, 3), name: "Подтверждённый товар" };
  state.products = [own, actual];
  let corrupted = true;
  const reads: number[] = [];
  await page.route(/\/admin\/actions\/agents\/[23]\/products$/, route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    const id = Number(new URL(route.request().url()).pathname.split("/").at(-2));
    reads.push(id);
    return fulfillJson(route, id === 2 ? [own, ...(corrupted ? [{ ...actual, name: "Чужая противоречивая запись" }] : [])] : [actual]);
  });
  await page.goto("/admin/products");
  await expect(rows(page)).toHaveCount(2);
  await expect(row(page, 102)).toHaveCount(1);
  await expect(row(page, 102)).toContainText(actual.name);
  await expect(page.getByText("Чужая противоречивая запись")).toHaveCount(0);
  await expect(page.getByText(/Неполная выдача: в списках товаров/)).toBeVisible();
  await trigger(page, 102).click();
  await expect(menu(page, 102).getByRole("menuitem", { name: "Заблокировать" })).toBeEnabled();
  await page.keyboard.press("Escape");
  corrupted = false;
  await page.getByRole("button", { name: "Повторить чтение" }).click();
  await expect(page.getByText(/Неполная выдача/)).toHaveCount(0);
  await expect(rows(page)).toHaveCount(2);
  expect(reads.filter(id => id === 2)).toHaveLength(2);
  expect(reads.filter(id => id === 3)).toHaveLength(1);
  expect(state.writes).toEqual([]);
});

test("C07-C1 CR-01 identical duplicates deduplicate and conflicting identities wait for clean reads", async ({ page, baseURL }) => {
  const state = await setupAdmin(page, baseURL);
  const own = adminProductFixture(101);
  const conflict = adminProductFixture(102);
  const other = adminProductFixture(103, 3);
  const crossOwner = adminProductFixture(104, 3);
  state.products = [own, conflict, other, crossOwner];
  let corrupted = true;
  const reads: number[] = [];
  await page.route(/\/admin\/actions\/agents\/[23]\/products$/, route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    const id = Number(new URL(route.request().url()).pathname.split("/").at(-2));
    reads.push(id);
    return fulfillJson(route, id === 2 ? [own, { ...own }, conflict, ...(corrupted ? [{ ...conflict, price: 9999 }, { ...conflict }, { ...crossOwner, participantId: 2 }] : [])]
      : [other, crossOwner]);
  });
  await page.goto("/admin/products");
  await expect(rows(page)).toHaveCount(2);
  await expect(row(page, 101)).toHaveCount(1);
  await expect(row(page, 103)).toBeVisible();
  await expect(row(page, 102)).toHaveCount(0);
  await expect(row(page, 104)).toHaveCount(0);
  await expect(page.getByText(/Неполная выдача: в списках товаров/)).toBeVisible();
  await search(page).fill("102"); await search(page).press("Enter");
  await expect(rows(page)).toHaveCount(0);
  await expect(page.getByText("Товары не найдены")).toHaveCount(0);
  await expect(page.getByText(/Неполная выдача/)).toBeVisible();
  corrupted = false;
  await page.getByRole("button", { name: "Повторить чтение" }).click();
  await expect(row(page, 102)).toHaveCount(1);
  await expect(page.getByText(/Неполная выдача/)).toHaveCount(0);
  await trigger(page, 102).click();
  await expect(menu(page, 102).getByRole("menuitem", { name: "Заблокировать" })).toBeEnabled();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Сбросить" }).click();
  await expect(rows(page)).toHaveCount(4);
  await expect(row(page, 104)).toBeVisible();
  expect(reads.filter(id => id === 2)).toHaveLength(2);
  expect(reads.filter(id => id === 3)).toHaveLength(2);
  expect(state.writes).toEqual([]);
});
