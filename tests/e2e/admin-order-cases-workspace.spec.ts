import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { adminCaseFixture, setupAdmin } from "./helpers/admin";
import { expectNoOverflow, fulfillJson } from "./helpers/mobileAccount";
import type { OrderCaseKind, OrderStatus } from "@/entities/order";

const samples: { kind: OrderCaseKind; previous: OrderStatus; comment: string }[] = [
  { kind: "CANCELLATION_REQUEST", previous: "AWAITING_PAYMENT", comment: "Не удаётся согласовать условия доставки" },
  { kind: "DISPUTE", previous: "ASSEMBLING", comment: "Товар не соответствует согласованному описанию" },
  { kind: "PAYMENT_APPEAL", previous: "CANCELLED", comment: "Оплата поступила после отмены заказа" },
  { kind: "CANCELLATION_REQUEST", previous: "ON_THE_WAY", comment: "Покупатель просит отменить оплаченный заказ" },
  { kind: "DISPUTE", previous: "ON_THE_WAY", comment: "Получена повреждённая упаковка. При распаковке обнаружены повреждения фигурки. Прошу проверить фотографии и согласовать дальнейшие действия." },
  { kind: "PAYMENT_APPEAL", previous: "CANCELLED", comment: "По отменённому заказу списаны денежные средства" },
  { kind: "CANCELLATION_REQUEST", previous: "AWAITING_PREPAYMENT", comment: "Продавец не может выполнить заказ в оговорённый срок" },
  { kind: "DISPUTE", previous: "AWAITING_PREPAYMENT_APPROVAL", comment: "Предъявлен чек на другой заказ.\nДетали перевода приложены к обращению." },
  { kind: "CANCELLATION_REQUEST", previous: "ASSEMBLING", comment: "Изменились планы, прошу отменить заказ" },
];

async function setupQueue(page: Page, baseURL: string | undefined) {
  const state = await setupAdmin(page, baseURL);
  state.cases = samples.map(({ kind, previous, comment }, index) => {
    const detail = adminCaseFixture(410 - index, kind, previous, 1047 - index);
    Object.assign(detail.orderCase!, { openingComment: comment, createdAt: `30.12.2026 ${String(14 - Math.floor(index / 3)).padStart(2, "0")}:${String(48 - 7 * (index % 3)).padStart(2, "0")}:00` });
    if (kind === "CANCELLATION_REQUEST") detail.caseImages = [];
    if (previous === "AWAITING_PREPAYMENT") {
      Object.assign(detail, { paymentProofImageId: null, orderImages: [] });
      detail.orderCase!.openedBy = detail.sellerId;
    }
    return detail;
  });
  const resolved = [
    { kind: "CANCELLATION_REQUEST", previous: "AWAITING_PAYMENT", outcome: "CANCELLED", status: "CANCELLED" },
    { kind: "DISPUTE", previous: "ON_THE_WAY", outcome: "SELLER", status: "COMPLETED" },
    { kind: "PAYMENT_APPEAL", previous: "CANCELLED", outcome: "BUYER", status: "CANCELLED" },
  ] as const;
  resolved.forEach(({ kind, previous, outcome, status }, index) => {
    const detail = adminCaseFixture(310 - index, kind, previous, 940 - index);
    Object.assign(detail.orderCase!, { state: "RESOLVED", outcome, resolvedBy: 1, resolutionComment: "Решение принято после сверки данных", resolvedAt: "30.12.2026 10:00:00", openingComment: ["Запрошена отмена заказа", "Покупатель оспорил результат доставки", "Оплата после отмены заказа"][index] });
    detail.orderStatus = status;
    if (kind === "CANCELLATION_REQUEST") detail.caseImages = [];
    state.cases.push(detail);
  });
  return state;
}

const table = (page: Page) => page.getByRole("table", { name: "Обращения по заказам" });
const open = (page: Page, id: number) => page.getByRole("button", { name: `Открыть обращение #${id}`, exact: true });
const number = (page: Page, id: number) => page.getByRole("button", { name: `Обращение #${id}`, exact: true });
const drawer = (page: Page, id: number) => page.getByRole("dialog", { name: `Обращение №${id}`, exact: true });
const queueReads = (reads: string[]) => reads.filter(read => read.startsWith("/admin/actions/order-cases?"));

async function screenshot(page: Page, info: TestInfo, file: string) {
  await page.evaluate(() => document.fonts.ready);
  await page.mouse.move(0, 0);
  await page.screenshot({ animations: "disabled", path: info.outputPath(`${file}.png`) });
}

async function checkListGeometry(page: Page) {
  await expectNoOverflow(page);
  if (await table(page).count()) {
    await expect.poll(() => table(page).evaluate(node => node.parentElement!.scrollWidth <= node.parentElement!.clientWidth + 1)).toBe(true);
  }
  for (const button of [number(page, 410), open(page, 410), page.getByRole("tab", { name: "Открытые" }), page.getByRole("tab", { name: "Завершённые" })]) {
    const bounds = await button.boundingBox();
    expect(bounds!.width).toBeGreaterThanOrEqual(44);
    expect(bounds!.height).toBeGreaterThanOrEqual(44);
  }
}

test("C07-B2 desktop/mobile workspace, all case types, resize network, focus and screenshots", async ({ page, baseURL }, info) => {
  const state = await setupQueue(page, baseURL);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/admin/order-cases");
  await expect(table(page)).toBeVisible();
  await expect(table(page).getByRole("row")).toHaveCount(samples.length + 1);
  await expect(page.getByRole("tab", { name: "Открытые" })).toHaveAttribute("aria-selected", "true");
  await expect(table(page).getByText("Запрос отмены", { exact: true })).toHaveCount(4);
  await expect(table(page).getByText("Спор", { exact: true })).toHaveCount(3);
  await expect(table(page).getByText("Апелляция по оплате", { exact: false })).toHaveCount(2);
  await expect(table(page).getByText("30.12.2026 14:48", { exact: true })).toBeVisible();
  await expect(table(page).getByText(/Автор:/)).toHaveCount(0);
  expect(queueReads(state.reads)).toEqual(["/admin/actions/order-cases?state=OPEN&limit=50&offset=0"]);
  expect(state.reads.some(read => /\/admin\/actions\/order-cases\/|\/terms-history|\/images|\/participants/.test(read))).toBe(false);
  const reads = [...state.reads];
  await checkListGeometry(page);
  await screenshot(page, info, "open-desktop-1440");
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(table(page)).toBeVisible();
  await checkListGeometry(page);
  await screenshot(page, info, "open-desktop-1280");
  await page.getByRole("button", { name: "Свернуть боковую панель" }).click();
  await expect.poll(async () => (await page.getByTestId("admin-sidebar").boundingBox())?.width).toBe(64);
  await checkListGeometry(page);
  await screenshot(page, info, "open-desktop-1280-collapsed");
  await page.setViewportSize({ width: 1024, height: 727 });
  await checkListGeometry(page);
  await page.getByRole("button", { name: "Развернуть боковую панель" }).click();
  await expect(page.getByTestId("admin-case-cards")).toBeVisible();
  await checkListGeometry(page);
  for (const width of [768, 320, 393]) {
    await page.setViewportSize({ width, height: 727 });
    if (width <= 768) await expect(page.getByTestId("admin-case-cards")).toBeVisible();
    await checkListGeometry(page);
  }
  await screenshot(page, info, "open-mobile-393");
  expect(state.reads).toEqual(reads);
  await number(page, 410).click();
  await expect(drawer(page, 410).getByText(`Причина: ${samples[0].comment}`, { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(drawer(page, 410)).toBeVisible();
  await expect(page.locator("tr.Mui-selected")).toContainText("№410");
  await drawer(page, 410).getByRole("button", { name: "Закрыть обращение" }).click();
  await expect(drawer(page, 410)).toBeHidden();
  await expect(number(page, 410)).toBeFocused();
  await open(page, 406).click();
  await expect(drawer(page, 406).getByText(`Причина: ${samples[4].comment}`, { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 393, height: 727 });
  await drawer(page, 406).getByRole("button", { name: "Закрыть обращение" }).click();
  await expect(drawer(page, 406)).toBeHidden();
  await expect(open(page, 406)).toBeFocused();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("tab", { name: "Завершённые" }).click();
  await expect(table(page).getByRole("row")).toHaveCount(4);
  await expect(page).toHaveURL(/state=RESOLVED/);
  await screenshot(page, info, "resolved-desktop");
  state.cases = state.cases.filter(item => item.orderCase?.state === "RESOLVED");
  await page.getByRole("tab", { name: "Открытые" }).click();
  await expect(page.getByText("Открытых обращений нет", { exact: true })).toBeVisible();
  await screenshot(page, info, "empty-open-desktop");
  expect(queueReads(state.reads)).toEqual(["/admin/actions/order-cases?state=OPEN&limit=50&offset=0", "/admin/actions/order-cases?state=RESOLVED&limit=50&offset=0", "/admin/actions/order-cases?state=OPEN&limit=50&offset=0"]);
  expect(state.writes).toEqual([]);
});

test("C07-B2 URL reload, direct case, history, and dirty draft survive presentation changes", async ({ page, baseURL }) => {
  const state = await setupQueue(page, baseURL);
  await page.goto("/admin/orders");
  await page.goto("/admin/order-cases?state=INVALID&page=-1&case=invalid");
  await expect(page).toHaveURL(url => url.searchParams.get("state") === "OPEN" && url.searchParams.get("page") === "0" && !url.searchParams.has("case"));
  await page.goto("/admin/order-cases?state=OPEN&page=0&case=410");
  await expect(drawer(page, 410).getByTestId("order-case-card")).toBeVisible();
  await page.reload();
  await expect(drawer(page, 410).getByTestId("order-case-card")).toBeVisible();
  const comment = drawer(page, 410).getByLabel("Обоснование решения");
  await comment.fill("Черновик решения при смене рабочей области");
  await page.setViewportSize({ width: 393, height: 727 });
  await expect(comment).toHaveValue("Черновик решения при смене рабочей области");
  const backGuard = page.waitForEvent("dialog");
  await page.evaluate(() => history.back());
  const backDialog = await backGuard;
  await backDialog.dismiss();
  await expect(page).toHaveURL(/case=410/);
  await expect(comment).toHaveValue("Черновик решения при смене рабочей области");
  page.once("dialog", dialog => dialog.dismiss());
  await drawer(page, 410).getByRole("button", { name: "Закрыть обращение" }).click();
  await expect(drawer(page, 410)).toBeVisible();
  await expect(page).toHaveURL(/case=410/);
  page.once("dialog", dialog => dialog.accept());
  await drawer(page, 410).getByRole("button", { name: "Закрыть обращение" }).click();
  await expect(drawer(page, 410)).toBeHidden();
  await expect(page).not.toHaveURL(/case=/);
  await open(page, 410).click();
  await expect(comment).toHaveValue("Черновик решения при смене рабочей области");
  page.once("dialog", dialog => dialog.accept());
  await drawer(page, 410).getByRole("button", { name: "Закрыть обращение" }).click();
  await expect(drawer(page, 410)).toBeHidden();
  await page.goBack();
  await expect(page).toHaveURL(/order-cases\?state=OPEN&page=0/);
  await page.goForward();
  await expect(page).toHaveURL(/order-cases\?state=OPEN&page=0/);
  expect(state.writes).toEqual([]);
});

test("C07-B2 incomplete list, unknown values, long comments, loading, error and retry", async ({ page, baseURL }) => {
  await setupAdmin(page, baseURL);
  let release!: () => void;
  let gate = new Promise<void>(resolve => { release = resolve; });
  let failure = false;
  const rows = [
    { caseId: 301, orderId: 201, state: "OPEN", kind: "FUTURE_KIND", orderStatus: "constructor", openingComment: "X".repeat(800), createdAt: "invalid" },
    { caseId: 302, orderId: 202, state: "RESOLVED", kind: "PAYMENT_APPEAL", orderStatus: "AWAITING_PAYMENT_APPROVAL", openingComment: null, createdAt: "31.02.2026 16:01:00" },
    { caseId: 0, orderId: 203 }, {},
    { caseId: 303, orderId: 203, state: "OPEN", kind: "DISPUTE", orderStatus: "DISPUTED", openingComment: "Корректный спор", createdAt: "2026-02-31T12:00:00Z" },
  ];
  await page.route("**/admin/actions/order-cases?*", async route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    await gate;
    return fulfillJson(route, failure ? { message: "Очередь недоступна" } : rows, failure ? 500 : 200);
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/admin/order-cases");
  await expect(page.getByRole("progressbar")).toBeVisible();
  await expect(page.getByText("Открытых обращений нет")).toHaveCount(0);
  release();
  await expect(table(page).getByRole("row")).toHaveCount(6);
  await expect(table(page).getByText("Неизвестный тип обращения")).toHaveCount(3);
  await expect(table(page).getByText("Статус заказа не подтверждён")).toHaveCount(3);
  await expect(table(page).getByText("Состояние не совпадает с очередью")).toBeVisible();
  await expect(table(page).getByText("Дата не указана или некорректна")).toHaveCount(5);
  await expect(table(page).getByText("Причина не указана")).toHaveCount(3);
  await expect(table(page).getByRole("button", { name: /Открыть обращение #/ }).nth(2)).toBeDisabled();
  await expect(table(page).getByRole("button", { name: /Открыть обращение #/ }).nth(3)).toBeDisabled();
  for (const width of [1280, 1024, 320]) {
    await page.setViewportSize({ width, height: 727 });
    await expectNoOverflow(page);
  }
  gate = new Promise<void>(resolve => { release = resolve; });
  failure = true;
  await page.getByRole("button", { name: "Обновить", exact: true }).click();
  await expect(open(page, 301)).toBeDisabled();
  release();
  await expect(page.getByRole("button", { name: "Повторить", exact: true })).toBeVisible();
  await expect(open(page, 301)).toBeDisabled();
  await expect(page.getByText("Открытых обращений нет")).toHaveCount(0);
  failure = false;
  await page.getByRole("button", { name: "Повторить", exact: true }).click();
  await expect(open(page, 301)).toBeEnabled();
});

test("C07-B2 new ADMIN session replaces private list and detail draft in the same document", async ({ page, context, baseURL }) => {
  const state = await setupQueue(page, baseURL);
  const nextToken = "admin-case-other-session";
  await page.route("**/auth/profile", route => {
    const second = route.request().headers().authorization === `Bearer ${nextToken}`;
    return fulfillJson(route, { id: second ? 42 : 1, role: "ADMIN", login: second ? "admin-b" : "admin-a", imageId: null, exp: 0, type: "access" });
  });
  await page.goto("/admin/order-cases");
  await open(page, 410).click();
  await expect(drawer(page, 410).getByText(`Причина: ${samples[0].comment}`, { exact: true })).toBeVisible();
  await drawer(page, 410).getByLabel("Обоснование решения").fill("Приватный черновик первого ADMIN");
  const documentTime = await page.evaluate(() => performance.timeOrigin);
  const neighbor = await context.newPage();
  try {
    await neighbor.route("**/api/config", route => fulfillJson(route, { apiUrl: "http://127.0.0.1:9" }));
    await neighbor.goto(`${baseURL}/api/config`);
    const next = adminCaseFixture(410, "CANCELLATION_REQUEST", "AWAITING_PAYMENT", 2020);
    next.orderCase!.openingComment = "Причина обращения второго ADMIN";
    state.cases = [next];
    await context.addCookies([{ name: "access_token", value: nextToken, url: baseURL! }]);
    await neighbor.evaluate(() => localStorage.setItem("figurzilla:auth-generation", "c07-b2-other-admin"));
    await expect(page.getByText(samples[0].comment, { exact: true })).toHaveCount(0);
    await expect(page.getByText(`Причина: ${samples[0].comment}`, { exact: true })).toHaveCount(0);
    await expect(page.getByText("Причина обращения второго ADMIN", { exact: true }).last()).toBeVisible();
    if (!(await drawer(page, 410).isVisible())) await open(page, 410).click();
    await expect(drawer(page, 410).getByLabel("Обоснование решения")).toHaveValue("");
    await expect(drawer(page, 410).getByText("Причина: Причина обращения второго ADMIN", { exact: true })).toBeVisible();
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentTime);
    expect(state.writes).toEqual([]);
  } finally { await neighbor.close(); }
});
