import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { adminCaseFixture, setupAdmin } from "./helpers/admin";
import { expectNoOverflow, fulfillJson, png } from "./helpers/mobileAccount";
import type { OrderCaseDetail } from "@/entities/order";

const reason = "Полученная фигурка не соответствует согласованному описанию.\nНа основании видны повреждения, которых не было на фотографиях продавца.";
const drawer = (page: Page, id: number) => page.getByRole("dialog", { name: `Обращение №${id}`, exact: true });
const open = (page: Page, id: number) => page.getByRole("button", { name: `Открыть обращение #${id}`, exact: true });
const close = (page: Page, id: number) => drawer(page, id).getByRole("button", { name: "Закрыть обращение" });
const forms = (page: Page) => page.getByTestId("admin-case-forms");
const resolve = (page: Page) => forms(page).getByRole("button", { name: "Принять решение", exact: true });

async function screenshot(page: Page, info: TestInfo, file: string) {
  await page.evaluate(() => document.fonts.ready);
  await page.mouse.move(0, 0);
  await page.screenshot({ animations: "disabled", path: info.outputPath(`${file}.png`) });
}

function caseFixture(id: number, kind: "DISPUTE" | "CANCELLATION_REQUEST" | "PAYMENT_APPEAL", previous: "ON_THE_WAY" | "AWAITING_PAYMENT" | "CANCELLED" | "ASSEMBLING", orderId: number) {
  const detail = adminCaseFixture(id, kind, previous, orderId);
  Object.assign(detail, { buyerId: 14, sellerId: 12, count: 1, totalPrice: 4500.125, prepaymentAmount: 1000, currency: "RUB" });
  Object.assign(detail.orderCase!, { openedBy: 14, createdAt: "30.12.2026 14:41:00", openingComment: kind === "DISPUTE" ? reason : kind === "CANCELLATION_REQUEST" ? "Не удаётся согласовать условия доставки оплаченного заказа." : "Деньги перечислены после отмены заказа. Прошу проверить подтверждение оплаты." });
  if (kind === "CANCELLATION_REQUEST") detail.caseImages = [];
  return detail;
}

async function setupVisual(page: Page, baseURL: string | undefined) {
  const state = await setupAdmin(page, baseURL);
  const current = caseFixture(409, "DISPUTE", "ON_THE_WAY", 1046);
  Object.assign(current, { paymentProofImageId: 77, orderImages: [77, 78, 81], caseImages: [79, 80] });
  const cancel = caseFixture(410, "CANCELLATION_REQUEST", "AWAITING_PAYMENT", 1047);
  const appeal = caseFixture(408, "PAYMENT_APPEAL", "CANCELLED", 1043);
  const restricted = caseFixture(407, "DISPUTE", "ASSEMBLING", 1045);
  const completed = caseFixture(310, "DISPUTE", "ON_THE_WAY", 940);
  completed.orderStatus = "COMPLETED";
  Object.assign(completed.orderCase!, { state: "RESOLVED", outcome: "SELLER", resolvedBy: 1, version: 4, resolvedAt: "30.12.2026 15:10:00", resolutionComment: "Представленные доказательства проверены. Подтверждено исполнение заказа в согласованном виде." });
  const legacy = caseFixture(309, "DISPUTE", "ASSEMBLING", 939);
  legacy.orderStatus = "FAILED";
  Object.assign(legacy.orderCase!, { state: "RESOLVED", outcome: "LEGACY", resolvedBy: null, resolutionComment: null });
  state.cases = [cancel, current, appeal, restricted, completed, legacy];
  const events = [
    { id: 1, actor_id: 14, kind: "PAYMENT_SUBMITTED", created_at: "2026-12-29T08:00:00Z", payload: '{"expectedVersion":0,"imageId":81}' },
    { id: 2, actor_id: 12, kind: "PAYMENT_RETURNED", created_at: "2026-12-29T08:10:00Z", payload: '{"request":{"expectedVersion":1,"reason":"Не виден номер операции"},"imageId":81,"confirmedPaidAmount":"0.00"}' },
    { id: 3, actor_id: 14, kind: "PAYMENT_SUBMITTED", created_at: "2026-12-29T08:20:00Z", payload: '{"expectedVersion":2,"imageId":77}' },
    { id: 4, actor_id: 12, kind: "PAYMENT_APPROVED", created_at: "2026-12-29T08:30:00Z", payload: '{"request":{"expectedVersion":3},"imageId":77,"confirmedPaidAmount":"5500.125"}' },
  ];
  state.reviewHistory[1046] = events;
  const file = (id: number) => readFile(path.resolve(`tests/e2e/helpers/fixtures/admin-case-evidence/${id}.jpg`));
  const damage = [await file(79), await file(80)];
  const neutral = await readFile(path.resolve("tests/e2e/helpers/fixtures/admin-order-thumbnails/3.jpg"));
  const receipt = async (version: string) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="300" height="390" viewBox="0 0 300 390"><rect width="300" height="390" fill="#cfc8ba"/><rect x="22" y="14" width="256" height="360" rx="6" fill="#fffcf2"/><g fill="#303030" font-family="Arial,sans-serif"><text x="150" y="45" font-size="20" font-weight="bold" text-anchor="middle">TEST RECEIPT</text><text x="150" y="66" font-size="11" text-anchor="middle">SYNTHETIC QA DOCUMENT</text><path d="M40 84 H260" stroke="#aaa"/><text x="40" y="115" font-size="14">Order 1046</text><text x="40" y="143" font-size="14">Record ${version}</text><text x="40" y="178" font-size="13">Sample transfer</text><text x="150" y="223" text-anchor="middle" font-size="16" font-weight="bold">DEMO — NOT A PAYMENT</text>${Array.from({ length: 28 }, (_, i) => `<rect x="${55 + 7 * i}" y="270" width="${i % 3 + 1}" height="49"/>`).join("")}<text x="150" y="344" font-size="12" text-anchor="middle">FIGURZILLA QA ONLY</text></g></svg>`)).png().toBuffer();
  const currentReceipt = await receipt("A"), oldReceipt = await receipt("B");
  const fileReads: string[] = [], publicReads: number[] = [];
  await page.route("**/participants/find", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    expect(route.request().method()).toBe("POST");
    expect(route.request().headers().authorization).toBeUndefined();
    const id = route.request().postDataJSON().id as number;
    publicReads.push(id);
    return fulfillJson(route, id === 14 ? [{ id, login: "collector-alex" }] : id === 12 ? [{ id, login: "figure-studio" }] : []);
  });
  await page.route("**/images?**", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    expect(route.request().headers().authorization).toBe("Bearer admin-test-session");
    const ids = new URL(route.request().url()).searchParams.getAll("ids");
    fileReads.push(ids.join(","));
    return fulfillJson(route, ids.map(id => {
      const image = id === "77" ? currentReceipt : id === "81" ? oldReceipt : id === "79" ? damage[0] : id === "80" ? damage[1] : neutral;
      return { fileName: `fixture-${id}.${id === "77" || id === "81" ? "png" : "jpg"}`, contentType: id === "77" || id === "81" ? "image/png" : "image/jpeg", imageData: image.toString("base64") };
    }));
  });
  return { state, publicReads, fileReads };
}

async function geometry(page: Page, width: number) {
  const detail = drawer(page, 409);
  await expect.poll(async () => Math.round((await detail.boundingBox())!.width)).toBe(Math.min(1080, width));
  await expectNoOverflow(page);
  await expect.poll(() => page.getByTestId("admin-case-scroll").evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  const context = (await detail.getByRole("heading", { name: "Обстоятельства обращения" }).boundingBox())!;
  const finances = (await detail.getByRole("heading", { name: "Финансовые сведения" }).boundingBox())!;
  const evidence = (await detail.getByRole("heading", { name: "Доказательства обращения" }).boundingBox())!;
  const decision = (await detail.getByRole("heading", { name: "Решение по обращению" }).boundingBox())!;
  if (width >= 1024) {
    expect(finances.x).toBeGreaterThan(context.x);
    expect(Math.abs(finances.y - context.y)).toBeLessThan(3);
  } else {
    expect(finances.x).toBeCloseTo(context.x, 0);
    expect(context.y).toBeLessThan(finances.y);
    expect(finances.y).toBeLessThan(evidence.y);
    expect(evidence.y).toBeLessThan(decision.y);
  }
  const amount = detail.getByText("4 500,125 ₽", { exact: true });
  await expect.poll(() => amount.evaluate(el => el.getBoundingClientRect().height <= parseFloat(getComputedStyle(el).lineHeight) + 1)).toBe(true);
  for (const control of [close(page, 409), resolve(page)]) {
    const bounds = (await control.boundingBox())!;
    expect(bounds.width).toBeGreaterThanOrEqual(44); expect(bounds.height).toBeGreaterThanOrEqual(44);
  }
}

test("C07-B3 workspace geometry, proof history, participant identity, network and nine visual states", async ({ page, baseURL }, info) => {
  const { state, publicReads, fileReads } = await setupVisual(page, baseURL);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/admin/order-cases");
  await expect(open(page, 409)).toBeEnabled();
  expect(publicReads).toEqual([]);
  const firstOpener = open(page, 409);
  await firstOpener.click();
  const detail = drawer(page, 409);
  await expect(detail.getByTestId("order-case-card")).toContainText(reason);
  await expect(detail.getByTestId("admin-case-linked-order").getByText("collector-alex", { exact: true })).toBeVisible();
  const seller = detail.getByRole("link", { name: "figure-studio" });
  await expect(seller).toHaveAttribute("href", "/sellers/12"); await expect(seller).toHaveAttribute("target", "_blank");
  await expect(detail.getByRole("link", { name: "collector-alex" })).toHaveCount(0);
  await expect(detail.getByText("4 500,125 ₽", { exact: true })).toBeVisible();
  await expect(detail.getByText(/Чек возвращён · версия 1.*Не виден номер операции/)).toBeVisible();
  await expect(detail.getByText(/Чек принят · версия 3/)).toBeVisible();
  await expect(detail.getByRole("radio", { name: "В пользу покупателя" })).not.toBeChecked();
  await expect(detail.getByRole("radio", { name: "В пользу продавца" })).not.toBeChecked();
  await expect(resolve(page)).toBeDisabled();
  await expect(detail.getByRole("button", { name: "Открыть изображение 2 — Доказательства обращения" })).toBeEnabled();
  await expect(detail.getByRole("button", { name: "Открыть изображение 1 — Подтверждение оплаты" }).first()).toBeEnabled();
  await expect.poll(() => [...publicReads].sort((a,b) => a-b)).toEqual([12,14]);
  await expect.poll(() => [...fileReads].sort()).toEqual(["77", "78", "79,80", "81"]);
  expect(state.reads.filter(r=>r === "/admin/actions/order-cases/409")).toHaveLength(1);
  const reads = [...state.reads], media = [...fileReads];
  await geometry(page, 1440); await screenshot(page, info, "dispute-desktop-1440");
  await page.setViewportSize({ width: 1280, height: 900 });
  await geometry(page, 1280); await screenshot(page, info, "dispute-desktop-1280");
  for (const width of [1024, 768, 320, 393]) {
    await page.setViewportSize({ width, height: 727 }); await geometry(page, width);
  }
  await page.setViewportSize({ width: 393, height: 950 });
  await page.getByTestId("admin-case-scroll").evaluate(el => { el.scrollTop = 0; });
  await screenshot(page, info, "mobile-context-evidence");
  await detail.getByRole("radio", { name: "В пользу продавца" }).check();
  await detail.getByLabel("Обоснование решения").fill("Сохранённый черновик при адаптации");
  await detail.getByLabel("Telegram-ссылка").fill("https://t.me/figurzilla_fixture");
  await page.setViewportSize({ width: 393, height: 727 });
  await detail.getByRole("heading", { name: "Решение по обращению" }).evaluate(el => el.scrollIntoView({ block: "start" }));
  await screenshot(page, info, "mobile-resolution-telegram");
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(detail.getByRole("radio", { name: "В пользу продавца" })).toBeChecked();
  await expect(detail.getByLabel("Обоснование решения")).toHaveValue("Сохранённый черновик при адаптации");
  await expect(detail.getByLabel("Telegram-ссылка")).toHaveValue("https://t.me/figurzilla_fixture");
  expect(state.reads).toEqual(reads); expect(fileReads).toEqual(media); expect(publicReads).toHaveLength(2);
  const proof = detail.getByRole("button", { name: "Открыть изображение 2 — Доказательства обращения" });
  await proof.click();
  const viewer = page.getByRole("dialog", { name: "Полноэкранный просмотр — Доказательства обращения" });
  await expect(viewer.getByRole("img", { name: "Доказательства обращения 2" })).toBeVisible();
  await screenshot(page, info, "evidence-fullscreen");
  await page.keyboard.press("Escape"); await expect(viewer).toBeHidden(); await expect(proof).toBeFocused();
  page.once("dialog", dialog => dialog.dismiss()); await close(page, 409).click(); await expect(detail).toBeVisible();
  page.once("dialog", dialog => dialog.accept()); await close(page, 409).click(); await expect(detail).toBeHidden(); await expect(firstOpener).toBeFocused();
  await page.getByRole("button", { name: "Свернуть боковую панель" }).click();
  await expect.poll(async () => (await page.getByTestId("admin-sidebar").boundingBox())?.width).toBe(64);
  await open(page, 410).click(); const cancellation = drawer(page, 410);
  await expect(cancellation.getByRole("radio", { name: "Отменить заказ" })).toBeVisible();
  await expect(cancellation.getByText("Доказательства не представлены в доступных данных.")).toBeVisible();
  await expect(cancellation.getByRole("radio", { name: "Отклонить запрос отмены" })).toBeVisible();
  await screenshot(page, info, "cancellation-desktop"); await close(page, 410).click();
  await open(page, 408).click(); const appeal = drawer(page, 408);
  await expect(appeal.getByRole("radio", { name: "В пользу покупателя" })).toBeVisible();
  await expect(appeal.getByRole("radio", { name: "В пользу продавца" })).toBeVisible();
  await screenshot(page, info, "appeal-desktop"); await close(page, 408).click();
  await open(page, 407).click(); const restricted = drawer(page, 407);
  await expect(restricted.getByRole("radio", { name: "В пользу покупателя" })).toBeVisible();
  await expect(restricted.getByRole("radio", { name: "В пользу продавца" })).toHaveCount(0);
  await close(page, 407).click();
  await page.getByRole("tab", { name: "Завершённые" }).click(); await open(page, 310).click();
  const completed = drawer(page, 310);
  await expect(completed.getByTestId("admin-case-result")).toContainText("В пользу продавца");
  await expect(completed.getByRole("form", { name: "Решение обращения" })).toHaveCount(0);
  await expect(completed.getByRole("form", { name: "Ссылка обсуждения" })).toHaveCount(0);
  await screenshot(page, info, "completed-desktop"); await close(page, 310).click();
  await open(page, 309).click(); await expect(drawer(page, 309).getByTestId("admin-case-result")).toContainText("Решение по историческому спору");
  await expect(resolve(page)).toHaveCount(0); await close(page, 309).click();
  await page.getByRole("tab", { name: "Открытые" }).click(); await open(page, 409).click();
  await expect(detail.getByRole("radio", { name: "В пользу продавца" })).toBeChecked();
  state.caseAbort = true; state.caseApplyBeforeAbort = true; state.failCaseReadAfterWrite = true;
  await resolve(page).click();
  await expect(forms(page).getByRole("status")).toContainText("Не удалось обновить");
  expect((await forms(page).getByRole("status").innerText()).match(/повторная отправка заблокирована/gi)).toHaveLength(1);
  await expect(forms(page).getByRole("button", { name: "Проверить результат операции" })).toBeVisible();
  await page.getByTestId("admin-case-scroll").evaluate(el => { el.scrollTop = 0; });
  await screenshot(page, info, "recovery-desktop");
  await page.setViewportSize({ width: 393, height: 727 });
  await expect(forms(page).getByRole("button", { name: "Проверить результат операции" })).toBeVisible();
  await expect(detail.getByLabel("Обоснование решения")).toHaveValue("Сохранённый черновик при адаптации");
  state.caseReadStatus = 200;
  await forms(page).getByRole("button", { name: "Проверить результат операции" }).click();
  await expect(forms(page).getByRole("status")).toContainText("Результат операции подтверждён");
  await expect(detail.getByTestId("admin-case-result")).toContainText("Сохранённый черновик при адаптации");
  expect(state.writes).toHaveLength(1);
  expect(state.writes[0].path).toBe("/admin/actions/order-cases/409/resolve");
});

test("C07-B3 uncertain public identities, missing data and exact money remain explicit", async ({ page, baseURL }) => {
  const state = await setupAdmin(page, baseURL);
  const cases: OrderCaseDetail[] = [
    { ...adminCaseFixture(301), buyerId: 10, sellerId: 2 },
    { ...adminCaseFixture(302), buyerId: 11, sellerId: 3 },
    { ...adminCaseFixture(303), buyerId: 4, sellerId: 4 },
    { ...adminCaseFixture(304), buyerId: 15, sellerId: 16 },
  ];
  Object.assign(cases[0], { totalPrice: 1000.125, prepaymentAmount: null, currency: "RUB" });
  Object.assign(cases[1], { totalPrice: 25.125, currency: "CREATE", orderStatus: "constructor" });
  cases[1].orderCase!.kind = "FUTURE";
  cases[1].orderCase!.openingComment = "непрерывный".repeat(80);
  state.cases = cases;
  state.reviewHistory[201] = [{ id: 1, actor_id: 10, kind: "PAYMENT_SUBMITTED", payload: '{"expectedVersion":0,"imageId":77}' }];
  const reads: number[] = [];
  await page.route("**/participants/find", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    const id = route.request().postDataJSON().id as number; reads.push(id);
    if (id === 10) return fulfillJson(route, [{ id: 99, login: "wrong-first" }, { id: 10, login: "exact-buyer" }]);
    if (id === 2) return fulfillJson(route, [{ id: 2, login: "ambiguous-a" }, { id: 2, login: "ambiguous-b" }]);
    if (id === 11) return fulfillJson(route, []);
    if (id === 3) return fulfillJson(route, [{ id: 99, login: "wrong-seller" }]);
    if (id === 15) return fulfillJson(route, { message: "Lookup unavailable" }, 503);
    if (id === 16) return fulfillJson(route, { id: 16, login: "malformed-object" });
    return route.fulfill({ contentType: "application/json", headers: { "Access-Control-Allow-Origin": "*" }, body: '[{"id":4.0000000000000001,"login":"rounded-id"}]' });
  });
  await page.goto("/admin/order-cases"); await open(page, 301).click();
  await expect(drawer(page, 301).getByText("exact-buyer", { exact: true })).toBeVisible();
  await expect(drawer(page, 301).getByTestId("admin-case-linked-order")).toContainText("Продавец:#2");
  await expect(drawer(page, 301).getByText(/ambiguous-|wrong-first/)).toHaveCount(0);
  await expect(drawer(page, 301).getByRole("link", { name: /ambiguous|exact-buyer/ })).toHaveCount(0);
  await expect(drawer(page, 301).getByText("1 000,125 ₽", { exact: true })).toBeVisible();
  await expect(drawer(page, 301).getByText("Не указана", { exact: true })).toBeVisible();
  await expect(drawer(page, 301).getByText(/Чек предъявлен/)).toBeVisible();
  await expect(drawer(page, 301).getByText(/Результат проверки файла не подтверждён доступной историей/)).toBeVisible();
  await close(page, 301).click(); await open(page, 302).click();
  await expect(drawer(page, 302).getByTestId("admin-case-linked-order")).toContainText("Покупатель:#11");
  await expect(drawer(page, 302).getByTestId("admin-case-linked-order")).toContainText("Продавец:#3");
  await expect(drawer(page, 302).getByText("Статус не подтверждён", { exact: true })).toBeVisible();
  await expect(drawer(page, 302).getByText("25.125 (техническая валюта CREATE)", { exact: true })).toBeVisible();
  await expect(drawer(page, 302).getByRole("radio")).toHaveCount(0);
  await expect(resolve(page)).toBeDisabled();
  await page.setViewportSize({ width: 320, height: 727 });
  await expectNoOverflow(page);
  await expect.poll(() => page.getByTestId("admin-case-scroll").evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await close(page, 302).click(); await open(page, 303).click();
  await expect.poll(() => reads.filter(id => id === 4)).toHaveLength(1);
  await expect(drawer(page, 303).getByTestId("admin-case-linked-order")).toContainText("Покупатель:#4");
  await expect(drawer(page, 303).getByTestId("admin-case-linked-order")).toContainText("Продавец:#4");
  await expect(drawer(page, 303).getByText("rounded-id")).toHaveCount(0);
  await close(page, 303).click(); await open(page, 304).click();
  await expect.poll(() => reads.filter(id => id === 15 || id === 16).length).toBe(2);
  await expect(drawer(page, 304).getByTestId("admin-case-linked-order")).toContainText("Покупатель:#15");
  await expect(drawer(page, 304).getByTestId("admin-case-linked-order")).toContainText("Продавец:#16");
  await expect(drawer(page, 304).getByText("malformed-object")).toHaveCount(0);
  expect(state.writes).toEqual([]);
});

test("C07-B3 stale public identity and active private evidence cannot survive ADMIN account change", async ({ page, context, baseURL }) => {
  const state = await setupAdmin(page, baseURL);
  let other = false;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const lookups: { id: number; other: boolean }[] = [];
  const token = "other-case-admin-session";
  await page.route("**/auth/profile", route => fulfillJson(route, { id: route.request().headers().authorization === `Bearer ${token}` ? 42 : 1, role: "ADMIN", login: "admin", imageId: null, exp: 0, type: "access" }));
  await page.route("**/participants/find", async route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    const id = route.request().postDataJSON().id as number; const scope = other;
    lookups.push({ id, other: scope });
    if (!scope) await gate;
    await fulfillJson(route, [{ id, login: scope ? "second-admin-visible" : "old-private-lookup" }]).catch(() => undefined);
  });
  await page.goto("/admin/order-cases"); await open(page, 301).click();
  const detail = drawer(page, 301);
  await expect.poll(() => lookups.filter(item => !item.other).length).toBe(2);
  await detail.getByRole("button", { name: "Открыть изображение 1 — Подтверждение оплаты" }).click();
  const view = page.getByRole("dialog", { name: "Полноэкранный просмотр — Подтверждение оплаты" });
  await expect(view).toBeVisible();
  const neighbor = await context.newPage();
  try {
    await neighbor.route("**/api/config", route => fulfillJson(route, { apiUrl: "http://127.0.0.1:9" }));
    await neighbor.goto(`${baseURL}/api/config`);
    other = true;
    const next = adminCaseFixture(301, "CANCELLATION_REQUEST", "AWAITING_PAYMENT", 202);
    next.orderCase!.openingComment = "Данные другого ADMIN";
    next.paymentProofImageId = null; next.orderImages = []; next.caseImages = [];
    state.cases = [next];
    await context.addCookies([{ name: "access_token", value: token, url: baseURL! }]);
    await neighbor.evaluate(() => localStorage.setItem("figurzilla:auth-generation", "c07-b3-other-admin"));
    await expect(view).toHaveCount(0);
    release();
    await expect(page).toHaveURL(/[?&]case=301(?:&|$)/);
    await expect(detail.getByText("Причина: Данные другого ADMIN", { exact: true })).toBeVisible();
    await expect(detail.getByText("second-admin-visible", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("old-private-lookup")).toHaveCount(0);
    await expect(detail.getByRole("button", { name: "Открыть изображение 1 — Подтверждение оплаты" })).toHaveCount(0);
    await expect(detail.getByLabel("Обоснование решения")).toHaveValue("");
    expect(state.writes).toEqual([]);
  } finally { release(); await neighbor.close(); }
});

test("C07-B3 CR gallery reconnect preserves selection, reconciles bytes, retries failures and restores focus", async ({ page, baseURL }) => {
  test.setTimeout(60_000);
  const { state } = await setupVisual(page, baseURL);
  const pictures = await Promise.all([79, 80].map(id => readFile(path.resolve(`tests/e2e/helpers/fixtures/admin-case-evidence/${id}.jpg`))));
  let mode = "initial";
  let reads = 0;
  await page.route("**/images?**", async route => {
    const ids = new URL(route.request().url()).searchParams.getAll("ids");
    if (ids.join(",") !== "79,80" || route.request().method() === "OPTIONS") return route.fallback();
    expect(route.request().headers().authorization).toBe("Bearer admin-test-session");
    reads++;
    if (mode === "denied") return fulfillJson(route, { message: "Forbidden" }, 403);
    return fulfillJson(route, pictures.map((image, index) => ({
      fileName: `proof-${index}.jpg`, contentType: "image/jpeg",
      imageData: (index === 0 && mode === "broken" ? Buffer.from("invalid image") : index === 0 && mode === "changed" ? pictures[1] : image).toString("base64"),
    })));
  });
  const detail = drawer(page, 409);
  const first = detail.getByRole("button", { name: "Открыть изображение 1 — Доказательства обращения" });
  const second = detail.getByRole("button", { name: "Открыть изображение 2 — Доказательства обращения" });
  const viewer = page.getByRole("dialog", { name: "Полноэкранный просмотр — Доказательства обращения" });
  async function reconnect() {
    const previous = reads;
    await page.clock.setFixedTime(new Date(await page.evaluate(() => Date.now()) + 180_000));
    await page.evaluate(() => { window.dispatchEvent(new Event("offline")); window.dispatchEvent(new Event("online")); });
    await expect.poll(() => reads).toBe(previous + 1);
    await expect(detail.getByRole("progressbar", { includeHidden: true })).toHaveCount(0);
  }
  await page.goto("/admin/order-cases");
  await open(page, 409).click();
  await expect(first).toBeEnabled(); await expect(second).toBeEnabled();
  await second.click();
  await expect(viewer.getByRole("img", { name: "Доказательства обращения 2" })).toBeVisible();
  await reconnect();
  await expect(viewer.getByRole("img", { name: "Доказательства обращения 2" })).toBeVisible();
  await page.keyboard.press("Escape"); await expect(viewer).toHaveCount(0); await expect(second).toBeFocused();
  await first.click();
  mode = "changed"; await reconnect();
  await expect(viewer).toHaveCount(0);
  await expect(first).toBeEnabled(); await expect(first.locator("img")).toHaveAttribute("src", `data:image/jpeg;base64,${pictures[1].toString("base64")}`);
  await first.click(); mode = "broken"; await reconnect();
  await expect(viewer).toHaveCount(0); await expect(first).toBeDisabled(); await expect(second).toBeEnabled();
  const evidence = detail.getByRole("heading", { name: "Доказательства обращения" }).locator("../..");
  await expect(evidence.getByText("Изображение недоступно")).toBeVisible();
  await second.click(); await reconnect();
  await expect(viewer.getByRole("img", { name: "Доказательства обращения 1" })).toBeVisible();
  await page.keyboard.press("Escape"); await expect(second).toBeFocused();
  mode = "initial"; await evidence.getByRole("button", { name: "Повторить" }).click(); await expect(first).toBeEnabled();
  await first.click(); mode = "denied"; await reconnect();
  await expect(viewer).toHaveCount(0); await expect(first).toHaveCount(0); await expect(second).toHaveCount(0);
  mode = "initial"; await evidence.getByRole("button", { name: "Повторить" }).click(); await expect(first).toBeEnabled();
  await second.click();
  state.cases.find(item => item.orderCase?.id === 409)!.caseImages = [79];
  await page.clock.setFixedTime(new Date(await page.evaluate(() => Date.now()) + 180_000));
  await page.evaluate(() => { window.dispatchEvent(new Event("offline")); window.dispatchEvent(new Event("online")); });
  await expect(viewer).toHaveCount(0); await expect(second).toHaveCount(0); await expect(first).toBeEnabled();
});
