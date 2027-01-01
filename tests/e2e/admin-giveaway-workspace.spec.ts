import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { adminGiveawayFixture, setupAdminGiveaway } from "./helpers/adminGiveaway";
import { fillGiveawayCreation, giveawayImageFile, setupGiveawayCreation } from "./helpers/adminGiveawayCreate";
import { expectNoOverflow, fulfillJson } from "./helpers/mobileAccount";

test.setTimeout(90_000);
test.use({ locale: "ru-RU" });

const save = (page: Page) => page.getByRole("button", { name: "Сохранить настройки", exact: true });
const create = (page: Page) => page.getByRole("button", { name: "Создать розыгрыш", exact: true });
const rules = (page: Page) => page.getByRole("textbox", { name: "Правила участия", exact: true });

async function screenshot(page: Page, info: TestInfo, file: string) {
  await expectNoOverflow(page);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ animations: "disabled", path: info.outputPath(file + ".png") });
}
async function captureLayouts(page: Page, info: TestInfo, prefix: string) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await screenshot(page, info, prefix + "-1440");
  await page.setViewportSize({ width: 1280, height: 900 });
  await screenshot(page, info, prefix + "-1280-expanded");
  await page.getByRole("button", { name: "Свернуть боковую панель" }).click();
  await expect.poll(async () => (await page.getByTestId("admin-sidebar").boundingBox())?.width).toBe(64);
  await screenshot(page, info, prefix + "-1280-collapsed");
  await page.getByRole("button", { name: "Развернуть боковую панель" }).click();
  await expect.poll(async () => (await page.getByTestId("admin-sidebar").boundingBox())?.width).toBe(232);
  for (const width of [768, 320, 393]) {
    await page.setViewportSize({ width, height: 727 });
    await expectNoOverflow(page);
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  await screenshot(page, info, prefix + "-393");
}
async function sectionOrder(page: Page, expected: string[]) {
  const sections = page.locator("main form section");
  await expect(sections.locator("h2")).toHaveText(expected);
  const positions = await sections.evaluateAll(items => items.map(item => item.getBoundingClientRect().top));
  expect(positions).toEqual([...positions].sort((a, b) => a - b));
  await sections.first().locator("a[href], button:not([disabled]), input:not([type=hidden]):not([disabled])").first().focus();
  const visited: string[] = [];
  let reachedSubmit = false;
  for (let step = 0; step < 80; step++) {
    const active = await page.evaluate(() => {
      const element = document.activeElement;
      return { section: element?.closest("section")?.querySelector("h2")?.textContent ?? "", submit: element?.getAttribute("type") === "submit" };
    });
    if (active.section && active.section !== visited.at(-1)) visited.push(active.section);
    if (active.submit) { reachedSubmit = true; break; }
    await page.keyboard.press("Tab");
  }
  expect(visited).toEqual(expected);
  expect(reachedSubmit).toBe(true);
}
async function images(page: Page) {
  const photos = await Promise.all([1, 2, 3].map(id => readFile(`tests/e2e/helpers/fixtures/admin-order-thumbnails/${id}.jpg`)));
  const reads: number[] = [];
  await page.route("**/images?**", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    if (route.request().method() !== "GET") return route.fallback();
    const ids = new URL(route.request().url()).searchParams.getAll("ids").map(Number);
    expect(ids).toHaveLength(1);
    expect(route.request().headers().authorization).toBe("Bearer admin-test-session");
    reads.push(ids[0]);
    const photo = photos[ids[0] - 71] ?? photos[0];
    return fulfillJson(route, [{ fileName: "prize.jpg", contentType: "image/jpeg", imageData: photo.toString("base64") }]);
  });
  return reads;
}
function visualProducts() {
  return [
    adminGiveawayFixture(5120, { name: "Коллекционная фигурка дракона", description: "Детализированная коллекционная фигурка из премиальной серии. Выразительная проработка текстур и окраски.", giveawayStartAt: "2027-06-05T09:00:00Z", giveawayEndAt: "2027-06-12T15:00:00Z", giveawayRules: "1. Подписаться на наш Telegram-канал.\n2. Нажать кнопку «Участвовать».\n3. Дождаться окончания розыгрыша.", giveawayHomeText: "Розыгрыш коллекционной фигурки дракона из премиальной серии.", giveawayWinnersCount: 3, status: "AWAITING_GIVEAWAY" }),
    adminGiveawayFixture(5112, { name: "Фигурка Рэйны", participantId: 3, giveawayWinnersCount: 1 }),
    adminGiveawayFixture(5108, { name: "Миниатюра рыцаря", giveawayStartAt: null, status: "TIME_EXPIRED", giveawayEnabled: false }),
    adminGiveawayFixture(5094, { name: "Лисичка Мико", participantId: 42, giveawayStartAt: "2027-05-01T10:00:00Z", giveawayEndAt: "2027-05-05T10:00:00Z", status: "BLOCKED", giveawayEnabled: null }),
    adminGiveawayFixture(5081, { name: null, participantId: 1, giveawayStartAt: null, giveawayEndAt: null, giveawayWinnersCount: null, status: null }),
  ];
}

test("C07-C3 list has independent states, reliable owners, sparse rows and no per-row reads", async ({ page, baseURL }, info) => {
  const state = await setupAdminGiveaway(page, baseURL);
  state.products = visualProducts(); state.admin.agents[0].login = "figure-studio";
  let lookups = 0;
  await page.route("**/participants/find", route => { if (route.request().method() === "OPTIONS") return fulfillJson(route, null); lookups++; return fulfillJson(route, [{ id: 42, login: "exact-owner" }]); });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/admin/giveaways");
  await expect(page.getByRole("link", { name: "figure-studio", exact: true }).first()).toHaveAttribute("href", "/admin/agents/2");
  await expect(page.getByText("#42", { exact: true })).toBeVisible();
  await expect(page.getByText("Розыгрыш #5081", { exact: true })).toBeVisible();
  for (const state of ["Запланирован", "Проходит", "Период завершён", "Запланирован розыгрыш", "Заблокирован", "Выключен"]) await expect(page.getByText(state, { exact: true }).first()).toBeVisible();
  const previous = [...state.reads], adminReads = [...state.admin.reads];
  await captureLayouts(page, info, "list");
  expect(state.reads).toEqual(previous); expect(state.admin.reads).toEqual(adminReads); expect(lookups).toBe(0);
  expect(state.reads).toEqual(["/admin/actions/giveaways/history?page=0&size=50"]);
  await page.getByRole("link", { name: "Настройки розыгрыша #5094" }).click();
  await expect(page.getByText("exact-owner", { exact: true })).toBeVisible();
  expect(lookups).toBe(1);
  await expect(page.getByRole("link", { name: "Публичная страница" })).toHaveAttribute("href", "/giveaways/5094");
  await expect(save(page)).toBeDisabled();
  await page.getByRole("link", { name: "← К истории розыгрышей" }).click();
  state.products = [...Array.from({ length: 50 }, (_, index) => adminGiveawayFixture(7000 + index)), ...visualProducts()];
  await page.getByRole("button", { name: "Обновить историю" }).click();
  await expect(page.getByRole("button", { name: "Далее" })).toBeEnabled();
  await page.getByRole("button", { name: "Далее" }).click();
  await expect(page.getByText("Страница 2", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Настройки розыгрыша #5120" }).click();
  await expect(save(page)).toBeEnabled();
  await page.getByRole("link", { name: "← К истории розыгрышей" }).click();
  await expect(page).toHaveURL(/\/admin\/giveaways\?page=1$/);
  state.historyStatus = 500;
  await page.getByRole("button", { name: "Обновить историю" }).click();
  await expect(page.getByText("История недоступна", { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });
  await screenshot(page, info, "list-error");
});

test("C07-C3 settings responsive workspace, read-only gallery, draft & unknown PUT", async ({ page, baseURL }, info) => {
  const state = await setupAdminGiveaway(page, baseURL);
  state.products = visualProducts(); state.admin.agents[0].login = "figure-studio"; state.imageIds = [71, 72, 73];
  const photoReads = await images(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/admin/giveaways/5120");
  await expect(save(page)).toBeEnabled();
  const photo = page.getByRole("button", { name: "Открыть фотографию 1" });
  await expect(photo).toBeEnabled(); await expect(page.getByRole("button", { name: "Открыть фотографию 3" })).toBeEnabled();
  const previous = [...state.reads], imageReads = [...photoReads];
  await captureLayouts(page, info, "settings");
  await sectionOrder(page, ["Информация о призе", "Проведение розыгрыша", "Правила и оформление", "Публикация"]);
  expect(state.reads).toEqual(previous); expect(photoReads).toEqual(imageReads);
  expect(photoReads.slice().sort()).toEqual([71, 72, 73]);
  await page.setViewportSize({ width: 1440, height: 900 });
  await photo.click(); await expect(page.getByRole("dialog", { name: "Полноэкранный просмотр фотографий товара" })).toBeVisible();
  await page.getByRole("button", { name: "Следующее изображение" }).click();
  await expect(page.getByText("2 / 3", { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 393, height: 727 });
  await expect(page.getByText("2 / 3", { exact: true })).toBeVisible();
  await page.clock.setFixedTime(new Date(await page.evaluate(() => Date.now()) + 180_000));
  await page.evaluate(() => { window.dispatchEvent(new Event("offline")); window.dispatchEvent(new Event("online")); });
  await expect.poll(() => photoReads.length).toBe(6);
  await expect(page.getByText("2 / 3", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Закрыть полноэкранную галерею" }).click();
  await expect(photo).toBeFocused();
  await rules(page).fill("Черновик правил для проверки");
  await page.getByRole("checkbox", { name: "Включить розыгрыш" }).uncheck();
  await expect(page.getByText("Включён", { exact: true })).toBeVisible(); expect(state.writes).toEqual([]);
  await screenshot(page, info, "settings-393-dirty");
  page.once("dialog", dialog => dialog.accept()); await page.getByRole("button", { name: "Отменить изменения" }).click();
  await expect(rules(page)).toHaveValue(state.products[0].giveawayRules!);
  await rules(page).fill("Черновик после неизвестного PUT");
  state.abort = true; await save(page).click();
  await expect(page.getByText(/Результат PUT пока неизвестен/)).toBeVisible();
  await expect(save(page)).toBeDisabled();
  await page.setViewportSize({ width: 1440, height: 900 }); await screenshot(page, info, "settings-recovery");
  expect(state.writes).toHaveLength(1);
  await photo.click();
  state.admin.role = "USER";
  await page.evaluate(() => { window.dispatchEvent(new Event("offline")); window.dispatchEvent(new Event("online")); });
  await expect(page.getByText("Доступ разрешён только администратору.")).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Полноэкранный просмотр фотографий товара" })).toHaveCount(0);
  await expect(page.getByRole("img", { name: "Фотография товара 1" })).toHaveCount(0);
  expect(state.writes).toHaveLength(1);
});

test("C07-C3 creation responsive workspace, gallery, validation and unknown POST", async ({ page, baseURL }, info) => {
  const state = await setupGiveawayCreation(page, baseURL);
  const photoReads = await images(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/admin/giveaways/new"); await expect(create(page)).toBeEnabled();
  const previous = [...state.api.reads];
  await captureLayouts(page, info, "create");
  await sectionOrder(page, ["Информация о призе", "Фотографии приза", "Проведение розыгрыша", "Правила и оформление", "Публикация"]);
  expect(state.api.reads).toEqual(previous); expect(photoReads).toEqual([]);
  await fillGiveawayCreation(page);
  await page.locator('input[type="file"]').setInputFiles(giveawayImageFile);
  await expect(page.getByRole("button", { name: "Открыть фотографию 1" })).toBeEnabled();
  const photoReadsBeforeResize = [...photoReads];
  await page.setViewportSize({ width: 1440, height: 900 }); await screenshot(page, info, "create-filled");
  await page.setViewportSize({ width: 393, height: 727 }); await screenshot(page, info, "create-393-filled");
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await screenshot(page, info, "create-393-bottom");
  expect(photoReads).toEqual(photoReadsBeforeResize);
  await page.getByRole("textbox", { name: "Telegram-ссылка", exact: true }).fill("invalid");
  await create(page).click(); await expect(page.getByText(/Укажите HTTPS-ссылку/)).toBeVisible();
  await screenshot(page, info, "create-validation");
  await page.getByRole("textbox", { name: "Telegram-ссылка", exact: true }).fill("https://t.me/figurzilla");
  state.abort = true; await create(page).click();
  await expect(page.getByText(/Результат создания неизвестен/)).toBeVisible(); await expect(create(page)).toBeDisabled();
  await page.setViewportSize({ width: 1440, height: 900 }); await screenshot(page, info, "create-recovery");
  expect(state.creates).toHaveLength(1); expect(state.creates[0].imageIds).toEqual([77]);
});

test("C07-C3 CR-01/02 signed status rows and natural word wrap at requested widths", async ({ page, baseURL }, info) => {
  const state = await setupAdminGiveaway(page, baseURL);
  state.products = visualProducts();
  state.admin.agents[0].login = "figure-studio";
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/admin/giveaways");
  await expect(page.getByText("Коллекционная фигурка дракона")).toBeVisible();
  const table = page.getByRole("table", { name: "История розыгрышей" });
  const rows = table.locator("tbody tr");
  async function checkWords() {
    const broken = await table.locator("thead th, tbody .MuiChip-label").evaluateAll(elements => elements.flatMap(element => {
      const head = element.closest("thead");
      if (!element.getClientRects().length || (head && getComputedStyle(head).position === "absolute")) return [];
      const node = element.firstChild;
      if (!node || node.nodeType !== Node.TEXT_NODE) return [];
      return [...(node.textContent ?? "").matchAll(/\S+/g)].filter(word => {
        const range = document.createRange();
        range.setStart(node, word.index!); range.setEnd(node, word.index! + word[0].length);
        const rects = [...range.getClientRects()];
        return rects.length > 1 || rects.some(rect => rect.right > element.getBoundingClientRect().right + 1);
      }).map(word => word[0]);
    }));
    expect(broken).toEqual([]);
  }
  await expect(table.getByRole("columnheader", { name: "Победители" })).toBeVisible();
  await checkWords(); await screenshot(page, info, "list-1280-expanded");
  await page.getByRole("button", { name: "Свернуть боковую панель" }).click();
  await expect.poll(async () => (await page.getByTestId("admin-sidebar").boundingBox())?.width).toBe(64);
  await checkWords(); await screenshot(page, info, "list-1280-collapsed");
  for (const width of [320, 393]) {
    await page.setViewportSize({ width, height: 727 });
    for (const label of ["Этап", "Статус товара", "Показ"]) {
      await expect(rows.first().getByText(label, { exact: true })).toBeVisible();
    }
    const cells = rows.first().locator("td").filter({ has: page.locator(".MuiChip-root") });
    const boxes = await cells.evaluateAll(items => items.map(item => {
      const label = item.querySelector("span")!.getBoundingClientRect();
      const chip = item.querySelector(".MuiChip-root")!.getBoundingClientRect();
      return { top: label.top, left: label.left, right: label.right, chipLeft: chip.left };
    }));
    expect(boxes).toHaveLength(3);
    expect(boxes.map(box => box.top)).toEqual(boxes.map(box => box.top).sort((a, b) => a - b));
    expect(boxes.every(box => box.right <= box.chipLeft)).toBe(true);
    await checkWords(); await screenshot(page, info, "list-" + width);
  }
  expect(state.writes).toEqual([]);
});

test("C07-C3 CR-03 publication label edits only the draft", async ({ page, baseURL }, info) => {
  const state = await setupGiveawayCreation(page, baseURL);
  state.api.products = visualProducts();
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/admin/giveaways/5120");
  await expect(save(page)).toBeEnabled();
  const toggle = page.getByRole("checkbox", { name: "Включить розыгрыш", exact: true });
  await expect(toggle).toBeChecked();
  await toggle.uncheck();
  await expect(page.getByText("Включён", { exact: true })).toBeVisible();
  await expect(toggle).not.toBeChecked();
  expect(state.api.writes).toEqual([]); expect(state.creates).toEqual([]);
  await screenshot(page, info, "settings-1280-draft");
  await page.setViewportSize({ width: 393, height: 727 }); await toggle.scrollIntoViewIfNeeded();
  await screenshot(page, info, "settings-393-draft");
  await toggle.check();
  await page.goto("/admin/giveaways/new"); await expect(create(page)).toBeEnabled();
  await expect(toggle).toBeChecked(); await toggle.uncheck();
  await expect(toggle).not.toBeChecked();
  expect(state.creates).toEqual([]); expect(state.api.writes).toEqual([]);
  await screenshot(page, info, "create-393-draft");
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await screenshot(page, info, "create-1280-draft");
});
