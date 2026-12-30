import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { adminOrderFixture, setupAdmin } from "./helpers/admin";
import { expectNoOverflow, fulfillJson, image } from "./helpers/mobileAccount";
import { orderCalculation } from "./helpers/orderCalculation";

const samples = [
  ["BOOKED", "Коллекционная фигурка дракона", "collector-alex", 5900],
  ["AWAITING_PREPAYMENT_APPROVAL", "Фигурка аниме «Рейна»", "animefan", 7800],
  ["ASSEMBLING", "Миниатюра рыцаря", "darkwind", 2900],
  ["ON_THE_WAY", "Фигурка самурая «Такэо»", "kageyama", 4500],
  ["COMPLETED", "Фигурка «Лисичка Мико»", "miko_fox", 3200],
  ["CANCELLED", "Бюст охотника на чудовищ", "traveller", 4500],
  ["DISPUTED", "Фигурка певицы с коллекционной подставкой", "vocaloid", 6500],
  ["AWAITING_PAYMENT_APPROVAL", "Лесной дракон — коллекционное издание", "dragonlord", 8000],
  ["AWAITING_PREPAYMENT", "Механический страж", "robotfan", 14500],
  ["AWAITING_PAYMENT", "Космическая станция", "starlight", 12750],
] as const;

function sampleOrders() {
  return samples.map(([status, name, login, total], index) => {
    const sellerId = index % 2 ? 3 : 2;
    const sellerLogin = sellerId === 2 ? "figure-studio" : "bot-three";
    const order = adminOrderFixture(1048 - index, status);
    return {
      ...order, sellerId, sellerLogin,
      createdAt: `30.12.2026 ${String(14 - Math.floor(index / 2)).padStart(2, "0")}:${index % 2 ? "15" : "27"}:00`,
      userInfo: { ...order.userInfo, login },
      product: { ...order.product, name, count: index % 3 + 1, imageId: 0, sellerId, sellerLogin },
      calculation: orderCalculation({ goodsAmount: `${total - 500}.00`, totalAmount: `${total}.00`, remainingAmount: `${total - 1000}.00` }),
    };
  });
}

const orderButtons = (page: Page) => page.getByRole("button", { name: /^Открыть заказ #/ });
const queue = (page: Page, label: string) => page.getByRole("group", { name: "Быстрые очереди" }).getByRole("button", { name: label, exact: true });
const select = async (page: Page, label: string, value: string) => {
  await page.getByRole("combobox", { name: label, exact: true }).click();
  const option = page.getByRole("option", { name: value, exact: true });
  await expect.poll(async () => (await option.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await option.click();
};
const listReads = (reads: string[]) => reads.filter(path => /\/admin\/actions\/(agent-orders|agents\/\d+\/orders)\?/.test(path));

test("C07-A2 queues and URL use the real single-status page contract globally and per bot", async ({ page, baseURL }) => {
  const state = await setupAdmin(page, baseURL);
  state.scopeOrdersByAgent = true;
  state.orders = sampleOrders();
  state.agents[0].login = "figure-studio";
  await page.goto("/admin/orders");
  await expect(orderButtons(page)).toHaveCount(10);
  await expect(queue(page, "Все")).toHaveAttribute("aria-pressed", "true");
  expect(listReads(state.reads)).toEqual(["/admin/actions/agent-orders?page=0&size=50"]);
  for (const [label, status, statusLabel] of [
    ["Новые", "BOOKED", "Забронирован"],
    ["Проверка предоплаты", "AWAITING_PREPAYMENT_APPROVAL", "Ожидает подтверждение предоплаты"],
    ["К отправке", "ASSEMBLING", "Собирается"],
  ]) {
    await queue(page, label).click();
    await expect(page).toHaveURL(url => url.searchParams.get("status") === status && url.searchParams.get("page") === "0");
    await expect(queue(page, label)).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("combobox", { name: "Статус заказа" })).toHaveText(statusLabel);
    await expect(orderButtons(page)).toHaveCount(1);
    await expect.poll(() => listReads(state.reads).at(-1)).toBe(`/admin/actions/agent-orders?page=0&size=50&status=${status}`);
  }
  await queue(page, "Все").click();
  await expect(page).toHaveURL(url => !url.searchParams.has("status"));
  await expect(orderButtons(page)).toHaveCount(10);
  await select(page, "Статус заказа", "Завершен");
  await expect(page.getByRole("group", { name: "Быстрые очереди" }).locator('[aria-pressed="true"]')).toHaveCount(0);
  await expect(orderButtons(page)).toHaveCount(1);
  await select(page, "Бот", "figure-studio");
  await expect.poll(() => listReads(state.reads).at(-1)).toBe("/admin/actions/agents/2/orders?page=0&size=50&status=COMPLETED");
  await page.reload();
  await expect(page.getByRole("combobox", { name: "Бот" })).toHaveText("figure-studio");
  await expect(page.getByRole("combobox", { name: "Статус заказа" })).toHaveText("Завершен");
  await expect(orderButtons(page)).toHaveCount(1);
  await page.goto("/admin/orders?agent=2&status=BOOKED&page=1");
  await expect(page.getByText(/На этой странице заказов нет/)).toBeVisible();
  await queue(page, "К отправке").click();
  await expect(page).toHaveURL(url => url.searchParams.get("agent") === "2" && url.searchParams.get("page") === "0");
  await expect(orderButtons(page)).toHaveCount(1);
  await page.getByRole("button", { name: "Сбросить" }).click();
  await expect(orderButtons(page)).toHaveCount(10);
  await expect(page).toHaveURL(url => !url.searchParams.has("agent") && !url.searchParams.has("status") && url.searchParams.get("page") === "0");
  await expect(page.getByRole("button", { name: "Сбросить" })).toHaveCount(0);

  for (const url of ["/admin/orders?status=all", "/admin/orders?status="]) {
    await page.goto(url);
    await expect(orderButtons(page)).toHaveCount(10);
    await expect(queue(page, "Все")).toHaveAttribute("aria-pressed", "true");
    expect(listReads(state.reads).at(-1)).toBe("/admin/actions/agent-orders?page=0&size=50");
  }
  await page.goto("/admin/agents/2?tab=orders&agent=3");
  await expect(orderButtons(page)).toHaveCount(5);
  expect(listReads(state.reads).at(-1)).toBe("/admin/actions/agents/2/orders?page=0&size=50");
  await expect(queue(page, "Все")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("combobox", { name: "Бот" })).toHaveCount(0);
  await queue(page, "Новые").click();
  await expect(orderButtons(page)).toHaveCount(1);
  await page.getByRole("button", { name: "Сбросить" }).click();
  await expect(orderButtons(page)).toHaveCount(5);
  await expect(page).toHaveURL(url => url.pathname === "/admin/agents/2" && url.searchParams.get("tab") === "orders" && !url.searchParams.has("status"));
  await page.setViewportSize({ width: 320, height: 727 });
  await select(page, "Статус заказа", "Ожидает подтверждения полной оплаты");
  await expect(page.getByRole("group", { name: "Быстрые очереди" }).locator('[aria-pressed="true"]')).toHaveCount(0);
  await expectNoOverflow(page);
  await page.getByRole("button", { name: "Сбросить" }).click();
  await expect(orderButtons(page)).toHaveCount(5);
  expect(state.writes).toEqual([]);
});

test("C07-A2 realistic workspace, responsive geometry and visual states", async ({ page, baseURL }, testInfo) => {
  const state = await setupAdmin(page, baseURL);
  state.orders = sampleOrders();
  state.agents[0].login = "figure-studio";
  const thumbnails = await Promise.all(state.orders.slice(0, 9).map(async (order, index) => {
    order.product.imageId = 1001 + index;
    const file = await readFile(path.resolve(`tests/e2e/helpers/fixtures/admin-order-thumbnails/${index + 1}.jpg`));
    const url = `data:image/jpeg;base64,${file.toString("base64")}`;
    return { ...image, id: order.product.imageId, contentType: "image/jpeg", width: 96, height: 96, originalUrl: url, mediumUrl: url, thumbnailUrl: url };
  }));
  const metadataReads: string[] = [];
  await page.route("**/images/metadata?**", async route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    expect(route.request().headers().authorization).toBe("Bearer admin-test-session");
    const ids = new URL(route.request().url()).searchParams.get("ids") ?? "";
    metadataReads.push(ids);
    await fulfillJson(route, thumbnails.filter(item => ids.split(",").includes(String(item.id))));
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/admin/orders");
  await expect(orderButtons(page)).toHaveCount(10);
  await expect(page.getByRole("table", { name: "Заказы ботов" })).toBeVisible();
  await expect(page.getByText("collector-alex", { exact: true })).toBeVisible();
  await expect(page.getByText("seller@example.com", { exact: true })).toHaveCount(0);
  await expect(page.getByText("+79990000000", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("img", { name: samples[0][1] })).toBeVisible();
  await expect.poll(() => page.locator("main img").evaluateAll(images => images.filter(img => (img as HTMLImageElement).complete && (img as HTMLImageElement).naturalWidth > 0).length)).toBe(9);
  expect(metadataReads).toEqual(["1001,1002,1003,1004,1005,1006,1007,1008,1009"]);
  const screenshot = async (name: string, fullPage = false) => {
    await expectNoOverflow(page);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ animations: "disabled", fullPage, path: testInfo.outputPath(`${name}.png`) });
  };
  const sidebar = page.getByTestId("admin-sidebar");
  await expect.poll(async () => (await sidebar.boundingBox())?.width).toBe(232);
  await screenshot("desktop-1440-expanded");
  await screenshot("desktop-full-list", true);
  await page.setViewportSize({ width: 1280, height: 900 });
  await screenshot("desktop-1280-expanded");
  const reads = [...state.reads];
  await page.getByRole("button", { name: "Свернуть боковую панель" }).click();
  await expect.poll(async () => (await sidebar.boundingBox())?.width).toBe(64);
  await screenshot("desktop-1280-collapsed");
  await page.getByRole("button", { name: "Развернуть боковую панель" }).click();
  await expect.poll(async () => (await sidebar.boundingBox())?.width).toBe(232);
  for (const width of [768, 320, 393]) {
    await page.setViewportSize({ width, height: 727 });
    await expect(page.getByRole("table", { name: "Заказы ботов" })).toHaveCount(0);
    await expect(orderButtons(page)).toHaveCount(10);
    await expectNoOverflow(page);
    for (const control of [queue(page, "Все"), page.getByRole("combobox", { name: "Статус заказа", exact: true }), orderButtons(page).first(), page.getByRole("button", { name: "Заказ #1048", exact: true })]) {
      const bounds = await control.boundingBox();
      expect(bounds!.width).toBeGreaterThanOrEqual(44);
      expect(bounds!.height).toBeGreaterThanOrEqual(44);
    }
  }
  await screenshot("mobile-393");
  expect(state.reads).toEqual(reads);
  expect(metadataReads).toHaveLength(1);
  await page.setViewportSize({ width: 1440, height: 900 });
  await queue(page, "Новые").click();
  await expect(orderButtons(page)).toHaveCount(1);
  await screenshot("selected-queue");
  state.orders = [];
  await page.getByRole("button", { name: "Обновить" }).click();
  await expect(page.getByText("Заказов с выбранными фильтрами нет")).toBeVisible();
  await screenshot("empty-queue");
  expect(state.writes).toEqual([]);
});

test("C07-A2 loading, failed refresh, retry, number and action open the same details", async ({ page, baseURL }) => {
  const state = await setupAdmin(page, baseURL);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/admin/actions/agent-orders?**", async route => { await gate; await route.fallback(); }, { times: 1 });
  await page.goto("/admin/orders");
  try {
    await expect(page.getByRole("progressbar", { name: "Загрузка данных" })).toBeVisible();
    await expect(page.getByText("Заказов с выбранными фильтрами нет")).toHaveCount(0);
  } finally { release(); }
  await expect(orderButtons(page)).toHaveCount(1);
  for (const name of ["Заказ #201", "Открыть заказ #201"]) {
    await page.getByRole("button", { name, exact: true }).click();
    const detail = page.getByRole("dialog", { name: "Детали заказа" });
    await expect(detail.getByRole("heading", { name: "Заказ №201" })).toBeVisible();
    await detail.getByRole("button", { name: "Закрыть", exact: true }).click();
    await expect(detail).toBeHidden();
  }
  state.orderReadStatus = 500;
  let releaseRefresh!: () => void;
  const refreshing = new Promise<void>(resolve => { releaseRefresh = resolve; });
  await page.route("**/admin/actions/agent-orders?**", async route => { await refreshing; await route.fallback(); }, { times: 1 });
  await page.getByRole("button", { name: "Обновить" }).click();
  try {
    await expect(page.getByRole("progressbar", { name: "Загрузка данных" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Заказ #201", exact: true })).toBeDisabled();
    await expect(orderButtons(page).first()).toBeDisabled();
  } finally { releaseRefresh(); }
  await expect(page.getByText(/Показаны данные последнего успешного чтения/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Заказ #201", exact: true })).toBeDisabled();
  await expect(orderButtons(page).first()).toBeDisabled();
  await expect(page.getByText("Заказов с выбранными фильтрами нет")).toHaveCount(0);
  state.orderReadStatus = 200;
  await page.getByRole("button", { name: "Повторить", exact: true }).click();
  await expect(orderButtons(page).first()).toBeEnabled();
  await expect(page.getByText(/Показаны данные последнего успешного чтения/)).toHaveCount(0);
  expect(state.writes).toEqual([]);
});

test("C07-A2 pagination retains filters and returns to list start after a manual page change", async ({ page, baseURL }) => {
  const state = await setupAdmin(page, baseURL);
  state.scopeOrdersByAgent = true;
  state.orders = Array.from({ length: 51 }, (_, index) => adminOrderFixture(1000 + index));
  await page.goto("/admin/orders?agent=2&status=BOOKED");
  await expect(orderButtons(page)).toHaveCount(50);
  await page.getByRole("button", { name: "Далее", exact: true }).click();
  await expect(page).toHaveURL(url => url.searchParams.get("page") === "1" && url.searchParams.get("agent") === "2" && url.searchParams.get("status") === "BOOKED");
  await expect(orderButtons(page)).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Открыть заказ #1050" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Далее", exact: true })).toBeDisabled();
  await expect(page.getByText("Страница 2", { exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeLessThan(100);
  expect(listReads(state.reads).at(-1)).toBe("/admin/actions/agents/2/orders?page=1&size=50&status=BOOKED");
  await page.getByRole("button", { name: "Назад", exact: true }).click();
  await expect(orderButtons(page)).toHaveCount(50);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeLessThan(100);
  expect(state.writes).toEqual([]);
});

test("C07-A2 preserves exact money, unknown delivery, promo, review and image fallback at desktop and mobile", async ({ page, baseURL }) => {
  const state = await setupAdmin(page, baseURL);
  const paid = adminOrderFixture(201, "COMPLETED");
  Object.assign(paid, { reviewId: 5, promotion: { code: "FIGURE-20", originalGoodsAmount: "5000.00", discountAmount: "1000.00", checkoutId: "fixture" } });
  paid.product.imageId = 77;
  const unknown = adminOrderFixture(202, "BOOKED");
  unknown.calculation = orderCalculation({ deliveryAmount: null, totalAmount: null, remainingAmount: null });
  const invalid = adminOrderFixture(203, "AWAITING_PAYMENT");
  invalid.termsVersion = undefined;
  const unavailable = adminOrderFixture(204, "DISPUTED");
  unavailable.calculation = null;
  state.orders = [paid, unknown, invalid, unavailable];
  await page.route("**/images/metadata?**", route => fulfillJson(route, [{ ...image, thumbnailUrl: "data:image/png;base64,invalid" }]));
  await page.goto("/admin/orders");
  for (const width of [1440, 393, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(orderButtons(page)).toHaveCount(4);
    await expect(page.getByText("Промокод: FIGURE-20")).toBeVisible();
    await expect(page.getByText(/Скидка: 1\s000,00\s₽/)).toBeVisible();
    await expect(page.getByText("Отзыв оставлен")).toBeVisible();
    await expect(page.getByText("Стоимость доставки уточнит продавец")).toBeVisible();
    await expect(page.getByText("Версия условий не получена")).toBeVisible();
    await expect(page.getByText("Актуальный расчёт не получен")).toBeVisible();
    await expect(page.getByText("Пока неизвестно")).toBeVisible();
    await expect(page.getByText(/4\s500,00\s₽/)).toHaveCount(2);
    await expect(page.getByRole("img", { name: "Нет фото" })).toHaveCount(4);
    await expectNoOverflow(page);
  }
  expect(state.writes).toEqual([]);
});
