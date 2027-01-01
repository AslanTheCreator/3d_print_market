import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { adminProductFixture, setupAdmin } from "./helpers/admin";
import { setupGiveawayConversion } from "./helpers/adminGiveawayConversion";
import { deferred } from "./helpers/adminGiveaway";
import { expectNoOverflow, fulfillJson, png } from "./helpers/mobileAccount";

const save = (page: Page) => page.getByRole("button", { name: "Сохранить изменения", exact: true });
const cancel = (page: Page) => page.getByRole("button", { name: "Отменить изменения", exact: true });
const photo = (page: Page, index: number) => page.getByRole("button", { name: `Открыть фотографию ${index}` });
const image = (page: Page, index: number) => page.getByRole("img", { name: `Фотография товара ${index}` });
const viewer = (page: Page) => page.getByRole("dialog", { name: "Полноэкранный просмотр фотографий товара" });

async function screenshot(page: Page, info: TestInfo, file: string) {
  await expectNoOverflow(page);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ animations: "disabled", path: info.outputPath(`${file}.png`) });
}

async function setupVisual(page: Page, baseURL?: string, status = "ACTIVE") {
  const state = await setupAdmin(page, baseURL);
  state.agents[0].login = "figure-studio";
  state.products = [{ ...adminProductFixture(5123), status, name: "Коллекционная фигурка дракона", description: "Детализированная коллекционная фигурка из премиальной серии. Высокое качество исполнения, выразительная проработка текстур и окраски. Подойдёт для коллекции и в подарок ценителям фэнтези.", price: 5900, prepaymentAmount: 1000, count: 12, externalUrl: "https://example.test/product/5123", createdAt: "2026-12-27T13:14:00Z", expirationDate: "2027-01-27T13:14:00Z" }];
  state.categories = [1, 2]; state.imageIds = [71, 72, 73];
  const photos = await Promise.all([1, 2, 3].map(id => readFile(path.resolve(`tests/e2e/helpers/fixtures/admin-order-thumbnails/${id}.jpg`))));
  const reads: { id: number; auth: string | undefined }[] = [];
  await page.route("**/categories", route => fulfillJson(route, [{ id: 1, name: "Фэнтези", childs: [] }, { id: 2, name: "Драконы", childs: [] }]));
  await page.route("**/images?**", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    if (route.request().method() !== "GET") return route.fallback();
    const ids = new URL(route.request().url()).searchParams.getAll("ids").map(Number);
    expect(ids).toHaveLength(1);
    const auth = route.request().headers().authorization;
    reads.push({ id: ids[0], auth });
    if (auth !== "Bearer admin-test-session") return fulfillJson(route, { message: "Нет доступа к фото" }, 403);
    const bytes = photos[ids[0] - 71];
    return fulfillJson(route, bytes ? [{ fileName: `${ids[0]}.jpg`, contentType: "image/jpeg", imageData: bytes.toString("base64") }] : []);
  });
  return { state, reads };
}

async function ready(page: Page) {
  await expect(save(page)).toBeEnabled();
  await expect.poll(() => page.getByRole("img", { name: /^Фотография товара \d+$/ }).evaluateAll(images => images.filter(img => (img as HTMLImageElement).complete && (img as HTMLImageElement).naturalWidth > 0).length)).toBe(3);
}

test("C07-C2 visual workspace, single form, responsive gallery and network invariance", async ({ page, baseURL }, info) => {
  const { state, reads } = await setupVisual(page, baseURL);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/admin/products/5123"); await ready(page);
  await expect(page.getByRole("heading", { name: "Редактирование товара №5123" })).toBeVisible();
  await expect(page.getByLabel("Название", { exact: true })).toHaveValue(state.products[0].name);
  await expect(page.getByRole("link", { name: "Открыть на сайте" })).toHaveAttribute("href", "/catalog/5123/detail");
  await expect(page.getByRole("link", { name: "Открыть источник" })).toHaveAttribute("href", state.products[0].externalUrl);
  await expect(page.getByText("Активен", { exact: true })).toBeVisible();
  expect(reads.map(item => item.id).sort()).toEqual([71, 72, 73]); expect(reads.every(item => item.auth === "Bearer admin-test-session")).toBe(true);
  const headings = ["Основная информация", "Фотографии товара", "Условия продажи", "Внешняя ссылка", "Публикация", "Дополнительные действия"];
  const heading = (name: string) => page.getByRole("heading", { name, exact: true });
  const sectionBounds = async (name: string) => (await heading(name).locator("xpath=ancestor::section[1]").boundingBox())!;
  await expect.poll(async () => {
    const [main, photos, sale, link, publication, extra] = await Promise.all(headings.map(sectionBounds));
    return [sale.y - main.y, photos.y - main.y - main.height, publication.y - sale.y - sale.height, link.y - photos.y - photos.height, extra.y - publication.y - publication.height].map((value, index) => Math.abs(value - (index === 0 ? 0 : 12)) <= 1 ? 0 : Math.round(value));
  }).toEqual([0, 0, 0, 0, 0]);
  const desktopSale = (await heading("Условия продажи").boundingBox())!;
  const desktopPublication = (await heading("Публикация").boundingBox())!;
  expect(desktopSale.y).toBeLessThan(desktopPublication.y);
  await screenshot(page, info, "desktop-1440-active");
  await page.setViewportSize({ width: 1280, height: 900 });
  await screenshot(page, info, "desktop-1280-expanded");
  await page.getByRole("button", { name: "Свернуть боковую панель" }).click();
  await expect.poll(async () => (await page.getByTestId("admin-sidebar").boundingBox())?.width).toBe(64);
  await screenshot(page, info, "desktop-1280-collapsed");
  await page.getByRole("button", { name: "Развернуть боковую панель" }).click();
  await expect.poll(async () => (await page.getByTestId("admin-sidebar").boundingBox())?.width).toBe(232);
  await page.setViewportSize({ width: 393, height: 727 });
  await expect(photo(page, 1)).toBeEnabled();
  await page.getByLabel("Название", { exact: true }).focus();
  const visited: string[] = [];
  for (let step = 0; step < 30; step++) {
    const section = await page.evaluate(() => { const active = document.activeElement; return active?.closest("section")?.querySelector("h2")?.textContent ?? (active?.closest("[data-testid=admin-product-save-panel]") ? "Панель сохранения" : ""); });
    if (section && section !== visited.at(-1)) visited.push(section);
    if (section === "Панель сохранения") break;
    await page.keyboard.press("Tab");
  }
  expect(visited).toEqual([...headings, "Панель сохранения"]);
  await page.setViewportSize({ width: 1280, height: 900 });
  const name = page.getByLabel("Название", { exact: true });
  const form = await name.evaluateHandle(input => input.closest("form"));
  await name.fill("Изменённая фигурка дракона");
  await expect(page.getByText("Есть несохранённые изменения", { exact: true })).toBeVisible();
  await screenshot(page, info, "dirty");
  const previous = [...state.reads], media = [...reads];
  for (const width of [1024, 768, 320, 393, 1440]) {
    await page.setViewportSize({ width, height: 727 }); await expectNoOverflow(page);
    expect(await form.evaluate(element => element?.isConnected)).toBe(true);
    await expect(name).toHaveValue("Изменённая фигурка дракона");
    await expect(page.locator("main form")).toHaveCount(1);
    for (const control of [save(page), cancel(page), photo(page, 1), page.getByRole("button", { name: "Убрать фото #71" })]) {
      const box = await control.boundingBox(); expect(box!.width).toBeGreaterThanOrEqual(44); expect(box!.height).toBeGreaterThanOrEqual(44);
    }
  }
  expect(state.reads).toEqual(previous); expect(reads).toEqual(media); expect(state.writes).toEqual([]);
  await page.setViewportSize({ width: 393, height: 727 });
  await page.evaluate(() => window.scrollTo(0, 0));
  const positions = await Promise.all(headings.map(async name => (await heading(name).boundingBox())!.y));
  expect(positions).toEqual([...positions].sort((a, b) => a - b));
  await screenshot(page, info, "mobile-393-top");
  await heading("Фотографии товара").evaluate(element => window.scrollTo(0, window.scrollY + element.getBoundingClientRect().top - 80));
  await screenshot(page, info, "mobile-gallery");
  await page.getByRole("heading", { name: "Дополнительные действия" }).scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await screenshot(page, info, "mobile-393-bottom");
  await page.setViewportSize({ width: 1440, height: 900 });
  await photo(page, 1).click(); await expect(viewer(page)).toBeVisible();
  await viewer(page).getByRole("button", { name: "Следующее изображение" }).click();
  await expect(viewer(page).getByText("2 / 3")).toBeVisible();
  await screenshot(page, info, "fullscreen-viewer");
  await page.setViewportSize({ width: 393, height: 727 }); await expect(viewer(page).getByText("2 / 3")).toBeVisible();
  await viewer(page).getByRole("button", { name: "Закрыть полноэкранную галерею" }).click();
  await expect(viewer(page)).toHaveCount(0); await expect(photo(page, 1)).toBeFocused();
  expect(reads).toEqual(media); expect(state.writes).toEqual([]);
  await form.dispose();
});

test("C07-C2 discard, validation, exact values and failed upload", async ({ page, baseURL }) => {
  const { state } = await setupVisual(page, baseURL);
  await page.goto("/admin/products/5123"); await ready(page);
  const name = page.getByLabel("Название", { exact: true });
  const price = page.getByLabel("Цена", { exact: true });
  const link = page.getByRole("link", { name: "К списку товаров" });
  await name.fill(""); await save(page).click(); await expect(page.getByText("Введите название")).toBeVisible();
  expect(state.writes).toEqual([]);
  await page.getByLabel("Внешняя ссылка", { exact: true }).fill("javascript:alert(1)");
  await expect(page.getByRole("link", { name: "Открыть источник" })).toHaveCount(0);
  page.once("dialog", dialog => dialog.dismiss()); await link.click(); await expect(page).toHaveURL(/\/admin\/products\/5123$/);
  page.once("dialog", dialog => dialog.dismiss()); await cancel(page).click(); await expect(name).toHaveValue("");
  page.once("dialog", dialog => dialog.accept()); await cancel(page).click(); await expect(name).toHaveValue(state.products[0].name);
  await expect(page.getByText("Введите название")).toHaveCount(0);
  await expect(cancel(page)).toBeDisabled();
  await page.route("**/images?**", route => route.request().method() === "POST" ? fulfillJson(route, { code: "IMAGE_UPLOAD_FAILED", message: "Ошибка загрузки фото" }, 500) : route.fallback());
  await page.locator('input[type="file"]').setInputFiles({ name: "new.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
  await expect(page.getByText(/Ошибка загрузки фото/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Убрать фото #71" })).toBeVisible();
  await price.fill("0"); await page.getByLabel("Предоплата", { exact: true }).fill("0");
  await page.getByLabel("Без ограничения количества").check();
  await page.getByRole("button", { name: "Убрать фото #72" }).click();
  await save(page).click(); await expect(page.getByText("Изменения сохранены", { exact: true })).toBeVisible();
  expect(state.writes[0].body).toMatchObject({ price: 0, prepaymentAmount: 0, count: null, imageIds: [71, 73] });
  await price.fill("8490.125"); await save(page).click(); await expect(page.getByText("Изменения сохранены", { exact: true })).toBeVisible();
  expect(state.writes[1].body).toMatchObject({ price: 8490.125 });
});

test("C07-C2 blocked product and unknown save recovery survive pending resize", async ({ page, baseURL }, info) => {
  const state = await setupGiveawayConversion(page, baseURL);
  state.product.status = "BLOCKED";
  const pictures = await Promise.all([1, 2].map(id => readFile(path.resolve(`tests/e2e/helpers/fixtures/admin-order-thumbnails/${id}.jpg`))));
  await page.route("**/images?**", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    if (route.request().method() !== "GET") return route.fallback();
    const id = Number(new URL(route.request().url()).searchParams.get("ids"));
    const bytes = pictures[id - 77];
    return fulfillJson(route, bytes ? [{ fileName: `${id}.jpg`, contentType: "image/jpeg", imageData: bytes.toString("base64") }] : []);
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/admin/products/101"); await expect(save(page)).toBeEnabled();
  await expect(page.getByText("Заблокирован", { exact: true })).toBeVisible();
  await expect.poll(() => page.getByRole("img", { name: /^Фотография товара \d+$/ }).evaluateAll(images => images.filter(img => (img as HTMLImageElement).complete && (img as HTMLImageElement).naturalWidth > 0).length)).toBe(2);
  await expect(page.getByRole("link", { name: "Открыть на сайте" })).toHaveCount(0);
  await screenshot(page, info, "blocked");
  await page.getByLabel("Название", { exact: true }).fill("Черновик неизвестной записи");
  const gate = deferred(); state.putGate = gate.promise; state.abort = true;
  await save(page).click(); await expect.poll(() => state.writes.length).toBe(1);
  try {
    const readsBeforeResize = [...state.reads];
    for (const width of [320, 393]) {
      await page.setViewportSize({ width, height: 727 });
      await expectNoOverflow(page);
      await expect(save(page)).toBeDisabled(); await expect(cancel(page)).toBeDisabled();
    }
    expect(state.reads).toEqual(readsBeforeResize);
    expect(state.writes).toHaveLength(1);
    await expect(page.getByLabel("Название", { exact: true })).toHaveValue("Черновик неизвестной записи");
  } finally { gate.resolve(); }
  await expect(page.getByText(/Результат PUT неизвестен/)).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await screenshot(page, info, "unknown-save-recovery");
  await page.getByRole("button", { name: "Проверить актуальные данные" }).click();
  await expect(save(page)).toBeDisabled(); await expect(cancel(page)).toBeDisabled();
  expect(state.writes).toHaveLength(1);
});

test("C07-C2 protected viewer closes and previous ADMIN photo bytes disappear on access change", async ({ page, context, baseURL }) => {
  const { state, reads } = await setupVisual(page, baseURL);
  await page.goto("/admin/products/5123"); await ready(page);
  await photo(page, 1).click(); await expect(viewer(page)).toBeVisible();
  state.profileStatus = 500;
  await page.evaluate(() => { window.dispatchEvent(new Event("offline")); window.dispatchEvent(new Event("online")); });
  await expect(page.getByText("Не удалось проверить доступ", { exact: true })).toBeVisible();
  await expect(viewer(page)).toHaveCount(0);
  await expect(page.locator('img[alt="Фотография товара 1"]')).toHaveCount(0);
  state.profileStatus = 200;
  await page.getByRole("dialog", { name: "Не удалось проверить доступ" }).getByRole("button", { name: "Повторить", exact: true }).click();
  await ready(page);
  await photo(page, 1).click(); await expect(viewer(page)).toBeVisible();
  const neighbor = await context.newPage();
  try {
    await neighbor.goto(`${baseURL}/api/config`);
    state.products[0].name = "Товар другого администратора";
    await context.addCookies([{ name: "access_token", value: "other-admin-session", url: baseURL! }]);
    await neighbor.evaluate(() => localStorage.setItem("figurzilla:auth-generation", "c07-c2-other-admin"));
    await expect(viewer(page)).toHaveCount(0);
    await expect(page.getByLabel("Название", { exact: true })).toHaveValue("Товар другого администратора");
    await expect(image(page, 1)).toHaveCount(0);
    await expect(page.getByText("Фото недоступно")).toHaveCount(3);
    expect(reads.some(item => item.auth === "Bearer other-admin-session")).toBe(true);
  } finally { await neighbor.close(); }
});


test("C07-C2 lost restoration response observes ACTIVE without repeating either PUT", async ({ page, baseURL }) => {
  const state = await setupAdmin(page, baseURL);
  state.products[0].status = "BLOCKED";
  let statusWrites = 0;
  await page.route("**/admin/actions/product/101?**", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    statusWrites++;
    state.products[0].status = "ACTIVE";
    return route.abort("connectionfailed");
  });
  await page.goto("/admin/products/101");
  await page.getByLabel("Название", { exact: true }).fill("Сохранено и восстановлено");
  await page.getByRole("button", { name: "Сохранить и восстановить" }).click();
  // The immediate control GET confirms ACTIVE; no retry or second status PUT is needed.
  await expect(page.getByText("Товар восстановлен", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Повторить восстановление" })).toHaveCount(0);
  await expect(save(page)).toBeEnabled();
  expect(state.writes).toHaveLength(1);
  expect(statusWrites).toBe(1);
});

for (const [status, action, result, method, endpoint] of [
  ["ACTIVE", "Заблокировать", "Заблокирован", "PUT", "/admin/actions/product/101"],
  ["BLOCKED", "Восстановить", "Активен", "PUT", "/admin/actions/product/101"],
  ["TIME_EXPIRED", "Продлить", "Активен", "POST", "/admin/actions/agents/2/products/101/extend"],
] as const) test(`C07-C2 publication ${action} uses existing status operation`, async ({ page, baseURL }) => {
  const state = await setupAdmin(page, baseURL);
  state.products[0].status = status;
  await page.goto("/admin/products/101");
  await page.getByRole("button", { name: action, exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Подтвердить" }).click();
  await expect(page.getByText("Статус товара обновлён", { exact: true })).toBeVisible();
  await expect(page.getByText(result, { exact: true })).toBeVisible();
  expect(state.writes).toHaveLength(1);
  expect(state.writes[0]).toMatchObject({ method, path: endpoint });
  if (method === "PUT") expect(state.writes[0].search).toBe(`?productStatus=${status === "ACTIVE" ? "BLOCKED" : "ACTIVE"}`);
});

test("C07-C2 lost compound save response retains restore intention", async ({ page, baseURL }) => {
  const state = await setupGiveawayConversion(page, baseURL);
  state.product.status = "BLOCKED";
  state.abort = true; state.applyOnAbort = true;
  let restorations = 0;
  await page.route("**/admin/actions/product/101?**", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    expect(new URL(route.request().url()).searchParams.get("productStatus")).toBe("ACTIVE");
    restorations++;
    state.product.status = "ACTIVE";
    return fulfillJson(route, null);
  });
  await page.goto("/admin/products/101");
  await page.getByLabel("Название", { exact: true }).fill("Сохранено при потерянном ответе");
  await page.getByRole("button", { name: "Сохранить и восстановить" }).click();
  await expect(page.getByText("Товар восстановлен", { exact: true })).toBeVisible();
  expect(state.writes).toHaveLength(1);
  expect(restorations).toBe(1);
});

for (const outcome of ["lost", "500"] as const) test(`C07-C2 CR-01 unknown restoration (${outcome}) stays locked at BLOCKED and resolves by ACTIVE control read`, async ({ page, baseURL }) => {
  const state = await setupAdmin(page, baseURL);
  state.products[0].status = "BLOCKED";
  let statusWrites = 0;
  let readsAtWrite = 0;
  await page.route("**/admin/actions/product/101?**", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    statusWrites++;
    readsAtWrite = state.reads.filter(value => value === "/admin/actions/products/101").length;
    return outcome === "lost" ? route.abort("connectionfailed") : fulfillJson(route, { message: "Неизвестный результат" }, 500);
  });
  await page.goto("/admin/products/101");
  await page.getByLabel("Название", { exact: true }).fill("Подтверждённое сохранение");
  await page.getByRole("button", { name: "Сохранить и восстановить" }).click();
  await expect(page.getByText(/Статус BLOCKED не доказывает отказ записи/)).toBeVisible();
  expect(state.reads.filter(value => value === "/admin/actions/products/101").length).toBeGreaterThan(readsAtWrite);
  await expect(page.getByRole("button", { name: "Повторить восстановление" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Отменить восстановление", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Восстановить", exact: true })).toBeDisabled();
  await expect(save(page)).toBeDisabled();
  if (outcome === "lost") {
    page.once("dialog", dialog => dialog.accept());
    await page.getByRole("link", { name: "К списку товаров" }).click();
    const row = page.getByTestId("admin-product-row-101");
    await row.getByRole("button", { name: "Действия товара #101" }).click();
    await expect(page.getByRole("menuitem", { name: "Восстановить" })).toBeDisabled();
    await page.keyboard.press("Escape");
    await row.getByRole("link", { name: "Редактировать" }).click();
    await expect(page.getByText(/Статус BLOCKED не доказывает отказ записи/)).toBeVisible();
    await expect(save(page)).toBeDisabled();
  }
  const check = page.getByRole("button", { name: "Проверить актуальные данные" });
  const before = state.reads.filter(value => value === "/admin/actions/products/101").length;
  await check.click();
  await expect.poll(() => state.reads.filter(value => value === "/admin/actions/products/101").length).toBeGreaterThan(before);
  await expect(check).toBeEnabled();
  expect(statusWrites).toBe(1); expect(state.writes).toHaveLength(1);
  await expect(save(page)).toBeDisabled();
  state.products[0].status = "ACTIVE";
  await check.click();
  await expect(page.getByText("Товар восстановлен", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Название", { exact: true })).toHaveValue("Подтверждённое сохранение");
  await expect(save(page)).toBeEnabled();
  expect(statusWrites).toBe(1); expect(state.writes).toHaveLength(1);
});

test("C07-C2 CR-01 changed owner after product PUT cannot start restoration", async ({ page, baseURL }) => {
  const state = await setupAdmin(page, baseURL);
  state.products[0].status = "BLOCKED";
  await page.route("**/admin/actions/products/101", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    if (state.writes.length) state.products[0].participantId = 3;
    return route.fallback();
  });
  await page.goto("/admin/products/101");
  await page.getByLabel("Название", { exact: true }).fill("Сохранено у исходного владельца");
  await page.getByRole("button", { name: "Сохранить и восстановить" }).click();
  await expect(page.getByText(/Владелец, тип, статус или сохранённые данные товара изменились/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Повторить восстановление" })).toBeDisabled();
  await page.getByRole("button", { name: "Проверить актуальные данные" }).click();
  await expect(page.getByRole("button", { name: "Повторить восстановление" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Отменить восстановление", exact: true })).toBeEnabled();
  expect(state.writes.map(write => write.path)).toEqual(["/admin/actions/agents/2/products/101"]);
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button", { name: "Отменить восстановление", exact: true }).click();
  await expect(page.getByRole("button", { name: "Перечитать форму" })).toBeEnabled();
  await expect(save(page)).toBeDisabled();
  expect(state.writes).toHaveLength(1);
});

for (const changed of ["owner", "content"] as const) test(`C07-C2 CR-01 ${changed} conflict after known refusal blocks retry until explicit matching read`, async ({ page, baseURL }) => {
  const state = await setupAdmin(page, baseURL);
  state.products[0].status = "BLOCKED";
  state.restoreStatus = 400;
  await page.goto("/admin/products/101");
  await page.getByLabel("Название", { exact: true }).fill("Сохранённое название");
  await page.getByRole("button", { name: "Сохранить и восстановить" }).click();
  const retry = page.getByRole("button", { name: "Повторить восстановление" });
  const check = page.getByRole("button", { name: "Проверить актуальные данные" });
  await expect(retry).toBeEnabled();
  expect(state.writes).toHaveLength(2);
  if (changed === "owner") state.products[0].participantId = 3;
  else state.products[0].name = "Конкурирующее изменение";
  state.restoreStatus = 200;
  // Retry itself must preflight even if no background conflict has been observed yet.
  await retry.click();
  await expect(page.getByText(/Владелец, тип, статус или сохранённые данные товара изменились/)).toBeVisible();
  await expect(retry).toBeDisabled();
  await expect(page.getByLabel("Название", { exact: true })).toHaveValue("Сохранённое название");
  expect(state.writes).toHaveLength(2);
  await check.click();
  await expect(check).toBeEnabled(); await expect(retry).toBeDisabled();
  expect(state.writes).toHaveLength(2);
  state.products[0].participantId = 2; state.products[0].name = "Сохранённое название";
  await check.click(); await expect(retry).toBeEnabled();
  await retry.click(); await expect(page.getByText("Товар восстановлен", { exact: true })).toBeVisible();
  expect(state.writes.map(write => write.path)).toEqual(["/admin/actions/agents/2/products/101", "/admin/actions/product/101", "/admin/actions/product/101"]);
});

test("C07-C2 CR-02 gallery preserves selection on identical reconnect and discards changed or undecodable bytes", async ({ page, baseURL }) => {
  const { state } = await setupVisual(page, baseURL);
  const pictures = await Promise.all([1, 2, 3].map(id => readFile(path.resolve(`tests/e2e/helpers/fixtures/admin-order-thumbnails/${id}.jpg`))));
  let mode = "initial";
  let reads = 0;
  const gate = deferred();
  await page.route("**/images?**", async route => {
    if (route.request().method() !== "GET") return route.fallback();
    const id = Number(new URL(route.request().url()).searchParams.get("ids"));
    reads++;
    if (mode === "held") await gate.promise;
    if (mode === "denied" && id === 71) return fulfillJson(route, { message: "Forbidden" }, 403);
    const bytes = id === 71 && mode === "broken" ? Buffer.from("invalid image") : id === 71 && mode === "changed" ? pictures[1] : pictures[id - 71];
    return fulfillJson(route, [{ fileName: `${id}.jpg`, contentType: "image/jpeg", imageData: bytes.toString("base64") }]);
  });
  async function reconnect() {
    const previous = reads;
    await page.clock.setFixedTime(new Date(await page.evaluate(() => Date.now()) + 180_000));
    await page.evaluate(() => { window.dispatchEvent(new Event("offline")); window.dispatchEvent(new Event("online")); });
    await expect.poll(() => reads).toBe(previous + 3);
  }
  await page.goto("/admin/products/5123"); await ready(page);
  await photo(page, 1).click();
  await viewer(page).getByRole("button", { name: "Следующее изображение" }).click();
  await expect(viewer(page).getByText("2 / 3")).toBeVisible();
  mode = "held";
  const responses = [71, 72, 73].map(id => page.waitForResponse(response => response.request().method() === "GET" && new URL(response.url()).pathname === "/images" && new URL(response.url()).searchParams.get("ids") === String(id)));
  try { await reconnect(); await expect(viewer(page).getByText("2 / 3")).toBeVisible(); } finally { gate.resolve(); }
  await Promise.all(responses.map(async response => (await response).finished()));
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await expect(viewer(page).getByText("2 / 3")).toBeVisible();
  await page.keyboard.press("Escape"); await expect(photo(page, 1)).toBeFocused();
  await photo(page, 1).click(); mode = "changed"; await reconnect();
  await expect(viewer(page)).toHaveCount(0); await expect(photo(page, 1)).toBeEnabled();
  await expect(image(page, 1)).toHaveAttribute("src", `data:image/jpeg;base64,${pictures[1].toString("base64")}`);
  await photo(page, 1).click(); mode = "broken"; await reconnect();
  await expect(viewer(page)).toHaveCount(0); await expect(photo(page, 1)).toBeDisabled();
  await expect(page.getByText("Фото недоступно")).toBeVisible(); await expect(photo(page, 2)).toBeEnabled();
  await photo(page, 2).click(); await expect(viewer(page).getByText("1 / 2")).toBeVisible();
  await reconnect(); await expect(viewer(page).getByText("1 / 2")).toBeVisible();
  await page.keyboard.press("Escape"); await expect(photo(page, 2)).toBeFocused();
  mode = "initial"; await page.getByRole("button", { name: "Повторить", exact: true }).click();
  await expect(photo(page, 1)).toBeEnabled();
  await photo(page, 1).click(); mode = "denied"; await reconnect();
  await expect(viewer(page)).toHaveCount(0); await expect(image(page, 1)).toHaveCount(0); await expect(photo(page, 1)).toBeDisabled();
  mode = "initial"; await page.getByRole("button", { name: "Повторить", exact: true }).click();
  await expect(photo(page, 1)).toBeEnabled();
  await photo(page, 2).click();
  state.imageIds = [71, 72];
  await reconnect();
  // A background product conflict intentionally preserves the draft. Explicit adoption changes its composition.
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Перечитать форму" })).toBeEnabled();
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button", { name: "Перечитать форму" }).click();
  await expect(photo(page, 3)).toHaveCount(0); await expect(viewer(page)).toHaveCount(0);
});

test("C07-C2 CR-01 incompatible type preserves known recovery until explicit safe cancellation", async ({ page, baseURL }) => {
  const state = await setupAdmin(page, baseURL);
  state.products[0].status = "BLOCKED";
  state.restoreStatus = 400;
  await page.goto("/admin/products/101");
  await page.getByLabel("Название", { exact: true }).fill("Сохранено до смены типа");
  await page.getByRole("button", { name: "Сохранить и восстановить" }).click();
  const retry = page.getByRole("button", { name: "Повторить восстановление" });
  await expect(retry).toBeEnabled();
  state.products[0].availability = "PURCHASABLE";
  await page.evaluate(() => { window.dispatchEvent(new Event("offline")); window.dispatchEvent(new Event("online")); });
  await expect(page.getByText("Этот тип товара недоступен в редакторе бота.")).toBeVisible();
  await expect(page.getByText(/Ожидающее восстановление сохранено/)).toBeVisible();
  await expect(retry).toHaveCount(0);
  await expect(page.getByLabel("Название", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Проверить актуальные данные" }).click();
  await expect(page.getByText(/Не удалось проверить детали, связи или доступ/)).toBeVisible();
  expect(state.writes).toHaveLength(2);
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button", { name: "Отменить восстановление", exact: true }).click();
  await expect(page.getByText(/Ожидающее восстановление сохранено/)).toHaveCount(0);
  expect(state.writes).toHaveLength(2);
});

test("C07-C2 CR-02 gallery composition change during upload closes an open viewer", async ({ page, baseURL }) => {
  const { state } = await setupVisual(page, baseURL);
  const bytes = await readFile(path.resolve("tests/e2e/helpers/fixtures/admin-order-thumbnails/1.jpg"));
  const gate = deferred();
  let uploads = 0;
  await page.route("**/images?**", async route => {
    if (route.request().method() === "POST") {
      uploads++; await gate.promise; return fulfillJson(route, [74]);
    }
    if (route.request().method() === "GET" && new URL(route.request().url()).searchParams.get("ids") === "74")
      return fulfillJson(route, [{ fileName: "74.jpg", contentType: "image/jpeg", imageData: bytes.toString("base64") }]);
    return route.fallback();
  });
  await page.goto("/admin/products/5123"); await ready(page);
  await page.locator('input[type="file"]').setInputFiles({ name: "photo.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
  try {
    await expect.poll(() => uploads).toBe(1);
    await expect(save(page)).toBeDisabled();
    await photo(page, 2).click(); await expect(viewer(page).getByText("2 / 3")).toBeVisible();
    await page.setViewportSize({ width: 393, height: 727 }); await expect(viewer(page).getByText("2 / 3")).toBeVisible();
  } finally { gate.resolve(); }
  await expect(viewer(page)).toHaveCount(0);
  await expect(photo(page, 4)).toBeEnabled();
  await expect(save(page)).toBeEnabled();
  expect(uploads).toBe(1); expect(state.writes).toEqual([]);
});

test("C07-C2 CR-01 accepted status with unavailable control GET recovers through reading only", async ({ page, baseURL }) => {
  const state = await setupAdmin(page, baseURL);
  state.products[0].status = "BLOCKED";
  let statusWrites = 0;
  let readFailed = false;
  await page.route("**/admin/actions/products/101", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    if (readFailed) return fulfillJson(route, { message: "Детали недоступны" }, 500);
    return route.fallback();
  });
  await page.route("**/admin/actions/product/101?**", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    statusWrites++; state.products[0].status = "ACTIVE"; readFailed = true;
    return fulfillJson(route, null);
  });
  await page.goto("/admin/products/101");
  await page.getByLabel("Название", { exact: true }).fill("Подтверждённое сохранение");
  await page.getByRole("button", { name: "Сохранить и восстановить" }).click();
  await expect(page.getByText(/Не удалось проверить восстановление; повторите только чтение/)).toBeVisible();
  await expect(save(page)).toBeDisabled();
  await expect(page.getByRole("button", { name: "Повторить восстановление" })).toHaveCount(0);
  readFailed = false;
  await page.getByRole("button", { name: "Проверить актуальные данные" }).click();
  await expect(page.getByText("Товар восстановлен", { exact: true })).toBeVisible();
  await expect(save(page)).toBeEnabled();
  expect(state.writes).toHaveLength(1); expect(statusWrites).toBe(1);
});

test("C07-C2 CR-01 contradictory product identity retains read-only recovery", async ({ page, baseURL }) => {
  const state = await setupAdmin(page, baseURL);
  state.products[0].status = "BLOCKED";
  state.restoreStatus = 400;
  let mismatch = false;
  await page.route("**/admin/actions/products/101", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    if (mismatch) return fulfillJson(route, { ...state.products[0], id: 999 });
    return route.fallback();
  });
  await page.goto("/admin/products/101");
  await page.getByLabel("Название", { exact: true }).fill("Сохранено у исходной сущности");
  await page.getByRole("button", { name: "Сохранить и восстановить" }).click();
  const retry = page.getByRole("button", { name: "Повторить восстановление" });
  const check = page.getByRole("button", { name: "Проверить актуальные данные" });
  await expect(retry).toBeEnabled();
  mismatch = true;
  await retry.click();
  await expect(page.getByText(/Загруженный товар не соответствует ID страницы/)).toBeVisible();
  await expect(page.getByText(/Ожидающее восстановление сохранено/)).toBeVisible();
  await expect(retry).toHaveCount(0);
  await expect(page.getByLabel("Название", { exact: true })).toHaveCount(0);
  await expect(check).toBeEnabled();
  expect(state.writes).toHaveLength(2);
  mismatch = false; state.restoreStatus = 200;
  await check.click();
  await expect(retry).toBeEnabled();
  await expect(page.getByLabel("Название", { exact: true })).toHaveValue("Сохранено у исходной сущности");
  await retry.click(); await expect(page.getByText("Товар восстановлен", { exact: true })).toBeVisible();
  expect(state.writes.map(write => write.path)).toEqual(["/admin/actions/agents/2/products/101", "/admin/actions/product/101", "/admin/actions/product/101"]);
});
