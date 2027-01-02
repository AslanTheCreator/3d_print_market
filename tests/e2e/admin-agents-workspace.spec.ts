import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { setupAdmin } from "./helpers/admin";
import { expectNoOverflow, fulfillJson } from "./helpers/mobileAccount";

const path = "/admin/agents";
const endpoint = "/admin/actions/agents";
const api = "http://127.0.0.1:9";
const agents = () => [
  { id: 12, login: "figure-studio", status: "ACTIVE" },
  { id: 3, login: "bot-three", status: "ACTIVE" },
  { id: 18, login: "anime-shop", status: "WAITING_VERIFY" },
  { id: 21, login: "collector-store", status: "BLOCKED" },
  { id: 2, login: "bot-two", status: "ACTIVE" },
  { id: 25, login: "old-shop", status: "DELETED" },
  { id: Number.MAX_SAFE_INTEGER, login: "collectible-" + "figure".repeat(13), status: "UNKNOWN" },
  ...Array.from({ length: 19 }, (_, i) => ({ id: 100 + i, login: `studio-${i + 1}`, status: "ACTIVE" })),
];
const rows = (page: Page) => page.getByTestId(/^admin-agent-row-/);
const queue = (page: Page, name: string) => page.getByRole("group", { name: "Быстрые очереди" }).getByRole("button", { name, exact: true });
async function screenshot(page: Page, info: TestInfo, file: string) {
  await expectNoOverflow(page);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ animations: "disabled", path: info.outputPath(file + ".png") });
}

test("C07-D3 responsive bot workspace, queues, exact search, pagination, keyboard and network", async ({ page, baseURL }, info) => {
  const state = await setupAdmin(page, baseURL); state.agents = agents();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(path);
  await expect(rows(page)).toHaveCount(20);
  await expect(queue(page, "Все")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("columnheader", { name: "Логин" })).toBeVisible();
  for (const button of await page.getByRole("group", { name: "Быстрые очереди" }).getByRole("button").all()) {
    const box = await button.boundingBox();
    expect(box!.width).toBeGreaterThanOrEqual(44);
    expect(box!.height).toBeGreaterThanOrEqual(44);
  }
  for (const [id, label] of [[12, "Активен"], [18, "Ожидает проверки"], [21, "Заблокирован"], [25, "Удалён"], [Number.MAX_SAFE_INTEGER, "Неизвестный статус"]] as const) {
    await expect(page.getByTestId(`admin-agent-row-${id}`).getByText(label, { exact: true })).toBeVisible();
  }
  await expect(page.getByTestId(`admin-agent-row-${Number.MAX_SAFE_INTEGER}`).locator(".agent-id")).toContainText(`#${Number.MAX_SAFE_INTEGER}`);
  const reads = [...state.reads];
  expect(reads.filter(read => read === endpoint)).toHaveLength(1);
  expect(reads.filter(read => read.startsWith(`${endpoint}/`))).toHaveLength(0);
  await screenshot(page, info, "desktop-1440");
  await page.setViewportSize({ width: 1280, height: 900 });
  await screenshot(page, info, "desktop-1280-expanded");
  await page.getByRole("button", { name: "Свернуть боковую панель" }).click();
  await expect.poll(async () => (await page.getByTestId("admin-sidebar").boundingBox())?.width).toBe(64);
  await screenshot(page, info, "desktop-1280-collapsed");
  await page.getByRole("button", { name: "Развернуть боковую панель" }).click();
  for (const width of [1024, 768, 320, 393]) {
    await page.setViewportSize({ width, height: 727 });
    await expectNoOverflow(page);
    await expect(rows(page)).toHaveCount(20);
    expect(await page.getByTestId(`admin-agent-row-${Number.MAX_SAFE_INTEGER}`).evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
  await screenshot(page, info, "mobile-393");
  await page.getByRole("button", { name: "Далее", exact: true }).click();
  await expect(page.getByText("Страница 2", { exact: true })).toBeVisible();
  await expect(rows(page)).toHaveCount(6);
  await queue(page, "Активные").click();
  await expect(page.getByText("Страница 1", { exact: true })).toBeVisible();
  await expect(rows(page)).toHaveCount(20);
  await queue(page, "Ожидающие проверки").click();
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText("anime-shop");
  await queue(page, "Заблокированные").click();
  await expect(rows(page).first()).toContainText("collector-store");
  await screenshot(page, info, "selected-status");
  await queue(page, "Удалённые").click();
  await expect(rows(page).first()).toContainText("old-shop");
  const search = page.getByRole("textbox", { name: "Поиск по логину или ID" });
  await search.fill("COLLECTOR");
  await expect(page.getByText("Боты по выбранным фильтрам не найдены.")).toBeVisible();
  await screenshot(page, info, "empty-filter");
  await queue(page, "Заблокированные").click();
  await expect(rows(page)).toHaveCount(1);
  await search.fill("#21"); await expect(rows(page)).toHaveCount(1);
  await search.fill("2"); await expect(rows(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Сбросить фильтры" }).click();
  await expect(search).toHaveValue(""); await expect(queue(page, "Все")).toHaveAttribute("aria-pressed", "true");
  await search.fill("12"); await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText("figure-studio");
  await search.fill(String(Number.MAX_SAFE_INTEGER)); await expect(rows(page)).toHaveCount(1);
  await search.fill("BOT-THREE"); await expect(rows(page)).toHaveCount(1);
  expect(state.reads).toEqual(reads); expect(state.writes).toEqual([]);
  const open = rows(page).getByRole("link", { name: "Открыть бота" });
  await expect(open).toHaveAttribute("href", "/admin/agents/3");
  await open.focus(); await expect(open).toBeFocused(); await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/admin\/agents\/3$/);
});

test("C07-D3 loading, background refresh, page correction, failure, retry and empty list", async ({ page, baseURL }) => {
  const state = await setupAdmin(page, baseURL); state.agents = agents();
  let release!: () => void;
  let hold = new Promise<void>(resolve => { release = resolve; });
  let reads = 0;
  await page.route(api + endpoint, async route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    reads++; await hold;
    return fulfillJson(route, state.agentsStatus === 200 ? state.agents : { code: "READ_FAILED", message: "Список недоступен" }, state.agentsStatus).catch(() => {});
  });
  await page.goto(path);
  await expect(page.getByRole("progressbar", { name: "Загрузка данных" })).toBeVisible();
  await expect(page.getByText("Ботов пока нет")).toHaveCount(0); release();
  await expect(rows(page)).toHaveCount(20);
  await page.getByRole("button", { name: "Далее", exact: true }).click(); await expect(rows(page)).toHaveCount(6);
  hold = new Promise<void>(resolve => { release = resolve; }); state.agents = agents().slice(0, 3);
  await page.getByRole("button", { name: "Обновить" }).click(); await expect.poll(() => reads).toBe(2);
  await expect(rows(page)).toHaveCount(6); release();
  await expect(rows(page)).toHaveCount(3); await expect(page.getByText("Страница 1", { exact: true })).toBeVisible();
  state.agentsStatus = 500;
  await page.getByRole("button", { name: "Обновить" }).click();
  await expect(page.getByText("Список недоступен", { exact: true })).toBeVisible();
  await expect(page.getByText("Ботов пока нет")).toHaveCount(0);
  state.agentsStatus = 200; state.agents = [];
  await page.getByRole("button", { name: "Повторить" }).click(); await expect(page.getByText("Ботов пока нет")).toBeVisible();
  expect(reads).toBe(4);
});

test("C07-D3 ADMIN account revision discards old bot list and filters", async ({ page, context, baseURL }) => {
  const state = await setupAdmin(page, baseURL); state.agents = agents();
  await page.goto(path); await expect(rows(page)).toHaveCount(20);
  await page.getByRole("textbox", { name: "Поиск по логину или ID" }).fill("figure-studio");
  await expect(rows(page)).toHaveCount(1);
  const neighbor = await context.newPage();
  try {
    await neighbor.goto(`${baseURL}/api/config`);
    state.agents = [{ id: 501, login: "other-admin-bot", status: "ACTIVE" }];
    await context.addCookies([{ name: "access_token", value: "other-admin-session", url: baseURL! }]);
    await neighbor.evaluate(() => localStorage.setItem("figurzilla:auth-generation", "c07-d3-other-admin"));
    await expect(rows(page)).toHaveCount(1);
    await expect(page.getByText("other-admin-bot", { exact: true })).toBeVisible();
    await expect(page.getByText("figure-studio", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("textbox", { name: "Поиск по логину или ID" })).toHaveValue("");
  } finally { await neighbor.close(); }
});
