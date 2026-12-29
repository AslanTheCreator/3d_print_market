import { checkCaseRefresh, createRefreshSession } from "./helpers/caseRefresh";
import { expect, test, type Page } from "@playwright/test";
import type { OrderCaseDetail, OrderCaseKind } from "@/entities/order";
import { fulfillJson, orderFixture, png, setupMobileAccount, expectNoOverflow } from "./helpers/mobileAccount";
import { orderCalculation } from "./helpers/orderCalculation";

const labels: Record<OrderCaseKind, string> = { CANCELLATION_REQUEST: "Запросить отмену", DISPUTE: "Открыть спор", PAYMENT_APPEAL: "Сообщить об оплате после отмены" };
const comment = "Оплата & отмена? + = / №42";
const form = (page: Page) => page.getByTestId("order-case-create");
const submit = (page: Page) => form(page).getByRole("button", { name: "Отправить обращение", exact: true });
const openDetails = async (page: Page) => page.getByRole("button", { name: "Подробнее о заказе №1", exact: true }).first().click();
const files = ["one.png", "two.png"].map(name => ({ name, mimeType: "image/png", buffer: Buffer.from(png, "base64") }));

for (const kind of ["DISPUTE", "PAYMENT_APPEAL"] as const) test(`F08-A: офлайн-submit ${kind} требует ручного подтверждения после reconnect`, async ({ page, context, baseURL }) => {
  const state = await setup(page, baseURL, kind);
  await form(page).getByRole("button", { name: labels[kind], exact: true }).click();
  await form(page).getByLabel("Комментарий обращения").fill(comment);
  await form(page).getByLabel("Доказательства обращения").setInputFiles(files[0]);
  await context.setOffline(true);
  await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
  await submit(page).click();
  await expect(form(page)).toContainText("Обращение не отправлено");
  expect(state.posts).toHaveLength(0);
  const reads = state.reads;
  await context.setOffline(false);
  await expect.poll(() => state.reads).toBeGreaterThan(reads);
  await page.waitForLoadState("networkidle");
  expect(state.uploads).toHaveLength(0);
  expect(state.posts).toHaveLength(0);
  await page.getByRole("button", { name: "Закрыть детали заказа", exact: true }).click();
  await openDetails(page);
  await expect(form(page).getByLabel("Комментарий обращения")).toHaveValue(comment);
  await submit(page).click();
  await expect(form(page)).toContainText("Обращение создано. Заказ и история обновлены.");
  expect(state.uploads).toHaveLength(1);
  expect(state.posts).toHaveLength(1);
});

test("F08-A: поздний ответ предварительного GET после reconnect не запускает upload и POST", async ({ page, context, baseURL }) => {
  const state = await setup(page, baseURL, "DISPUTE");
  await form(page).getByRole("button", { name: labels.DISPUTE, exact: true }).click();
  await form(page).getByLabel("Комментарий обращения").fill(comment);
  await form(page).getByLabel("Доказательства обращения").setInputFiles(files[0]);
  let release!: () => void, started!: () => void;
  const received = new Promise<void>(resolve => { started = resolve; });
  const pending = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/order/1/cases", async route => {
    if (route.request().method() !== "GET") return route.fallback();
    started();
    await pending;
    await fulfillJson(route, []);
  });
  try {
    await submit(page).click();
    await received;
    await context.setOffline(true);
    await expect(form(page)).toContainText("Обращение не отправлено");
    await context.setOffline(false);
  } finally { release(); }
  await page.waitForLoadState("networkidle");
  await expect(form(page).getByLabel("Комментарий обращения")).toHaveValue(comment);
  expect(state.uploads).toHaveLength(0);
  expect(state.posts).toHaveLength(0);
});

test("F08-A: ошибка третьего upload сохраняет два ID и требует ручного повтора", async ({ page, baseURL }) => {
  const state = await setup(page, baseURL, "DISPUTE");
  const selected = ["one", "two", "three", "four"].map(name => ({ ...files[0], name: name + ".png" }));
  const received: string[] = [];
  await page.route("**/images?tag=ORDER&entityId=1", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    expect(route.request().method()).toBe("POST");
    received.push(/filename="([^"]+)"/.exec(route.request().postDataBuffer()!.toString())![1]);
    return fulfillJson(route, received.length === 3 ? [103, 104] : [100 + received.length]);
  });
  await form(page).getByRole("button", { name: labels.DISPUTE, exact: true }).click();
  await form(page).getByLabel("Комментарий обращения").fill(comment);
  await form(page).getByLabel("Доказательства обращения").setInputFiles(selected);
  await submit(page).click();
  await expect(form(page)).toContainText("Не удалось прочитать заказ или загрузить файлы");
  expect(received).toEqual(["one.png", "two.png", "three.png"]);
  expect(state.posts).toHaveLength(0);
  await page.getByRole("button", { name: "Закрыть детали заказа", exact: true }).click();
  await openDetails(page);
  await expect(form(page)).toContainText("two.png — загружен");
  await expect(form(page)).toContainText("three.png — выбран");
  await submit(page).click();
  await expect(form(page)).toContainText("Обращение создано. Заказ и история обновлены.");
  expect(received).toEqual(["one.png", "two.png", "three.png", "three.png", "four.png"]);
  expect(state.posts.map(url => url.searchParams.getAll("imageIds"))).toEqual([["101", "102", "104", "105"]]);
});

test("F08-A: после потери сети при отправленном POST повторная сверка выполняет только GET", async ({ page, context, baseURL }) => {
  const state = await setup(page, baseURL, "DISPUTE");
  state.record = false;
  let release!: () => void;
  state.gate = new Promise(resolve => { release = resolve; });
  await form(page).getByRole("button", { name: labels.DISPUTE, exact: true }).click();
  await form(page).getByLabel("Комментарий обращения").fill(comment);
  try {
    await submit(page).click();
    await expect.poll(() => state.posts.length).toBe(1);
    await context.setOffline(true);
    await expect(form(page).getByRole("button", { name: "Проверить результат обращения" })).toBeEnabled();
    await context.setOffline(false);
  } finally { release(); }
  await page.waitForLoadState("networkidle");
  await form(page).getByRole("button", { name: "Проверить результат обращения" }).click();
  await expect(form(page)).toContainText("Результат отправки не подтверждён");
  await expect(submit(page)).toBeDisabled();
  expect(state.posts).toHaveLength(1);
});

test("F08-A: только полная история заказа подтверждает квитанцию #90", async ({ page, baseURL }) => {
  const state = await setup(page, baseURL, "DISPUTE");
  let orderField = ',"orderId":null';
  await page.route("**/order/orders/1/DISPUTED?*", route => {
    if (route.request().method() === "POST") { state.posts.push(new URL(route.request().url())); state.order.actualStatus = "FAILED"; }
    return fulfillJson(route, 90);
  });
  await page.route("**/order/1/cases", route => {
    if (route.request().method() !== "GET" || !state.posts.length) return fulfillJson(route, []);
    const row = { id: 90, kind: "DISPUTE", state: "RESOLVED", outcome: "BUYER", openedBy: 1, openingComment: comment };
    return route.fulfill({ contentType: "application/json", headers: { "Access-Control-Allow-Origin": "*" },
      body: '[{"orderCase":' + JSON.stringify(row).slice(0, -1) + orderField + "}}]" });
  });
  await form(page).getByRole("button", { name: labels.DISPUTE, exact: true }).click();
  await form(page).getByLabel("Комментарий обращения").fill(comment);
  await submit(page).click();
  const check = form(page).getByRole("button", { name: "Проверить результат обращения", exact: true });
  const done = form(page).getByRole("button", { name: "Завершить", exact: true });
  await expect(check).toBeEnabled();
  await expect(page.getByTestId("order-case-card")).toContainText(comment);
  for (const field of ["", ',"orderId":2', ',"orderId":1.0000000000000001']) {
    await expect(done).toHaveCount(0);
    orderField = field;
    await check.click();
    await expect(check).toBeEnabled();
  }
  await expect(done).toHaveCount(0);
  orderField = ',"orderId":1';
  await check.click();
  await expect(done).toBeEnabled();
  await expect(form(page)).toContainText("Обращение создано. Заказ и история обновлены.");
  expect(state.posts).toHaveLength(1);
});

async function setup(page: Page, baseURL: string | undefined, kind: OrderCaseKind, role: "purchase" | "sales" = "purchase", prepare?: () => Promise<void>, freeStatus?: "ASSEMBLING" | "ON_THE_WAY") {
  const account = await setupMobileAccount(page, baseURL);
  const order = { ...orderFixture(1, kind === "PAYMENT_APPEAL" ? "CANCELLED" : "AWAITING_PAYMENT", 1), paymentProofImageId: kind === "DISPUTE" ? 55 : null };
  if (freeStatus) Object.assign(order, {
    actualStatus: freeStatus, paymentProofImageId: null, hasConfirmedPayment: false, canCancel: role === "purchase",
    calculation: orderCalculation({ goodsAmount: "0.00", deliveryAmount: "0.00", totalAmount: "0.00",
      confirmedPaidAmount: "0.00", remainingAmount: "0.00" }),
  });
  if (role === "sales") order.product.sellerId = 1;
  account[role === "purchase" ? "customerOrders" : "sellerOrders"] = [order];
  const state = { account, order, cases: [] as OrderCaseDetail[], posts: [] as URL[], uploads: [] as string[], deletes: 0, reads: 0, readStatus: 200,
    failure: null as { code: string; status: number } | null, lost: false, record: true, failAfterPost: false, gate: Promise.resolve() };
  await page.route("**/order/1/cases", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    state.reads++;
    return fulfillJson(route, state.readStatus === 200 ? state.cases.map(item => ({ ...item, orderStatus: order.actualStatus })) : { code: "READ_FAILED", message: "History unavailable" }, state.readStatus);
  });
  const write = async (route: Parameters<typeof fulfillJson>[0]) => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    expect(route.request().method()).toBe("POST"); expect(route.request().headers().authorization).toMatch(/^Bearer /);
    expect(route.request().postData()).toBeNull();
    const url = new URL(route.request().url()); state.posts.push(url); await state.gate;
    const requestKind: OrderCaseKind = url.pathname.endsWith("cancellation-request") ? "CANCELLATION_REQUEST" : url.pathname.endsWith("payment-appeal") ? "PAYMENT_APPEAL" : "DISPUTE";
    if (state.failure) return fulfillJson(route, { ...state.failure, message: "Generic backend error" }, state.failure.status);
    if (state.record) {
      state.cases.push({ orderCase: { id: 100, orderId: 1, kind: requestKind, state: "OPEN", openedBy: 1, openingComment: url.searchParams.get("comment") }, buyerId: role === "purchase" ? 1 : 10, sellerId: role === "sales" ? 1 : 10, caseImages: url.searchParams.getAll("imageIds").map(Number) });
      if (requestKind !== "CANCELLATION_REQUEST") order.actualStatus = "DISPUTED";
    }
    if (state.failAfterPost) { state.readStatus = 500; account.ordersStatus = 500; }
    return state.lost ? route.abort("connectionfailed") : fulfillJson(route, 100);
  };
  for (const path of ["/order/1/cancellation-request", "/order/orders/1/DISPUTED", "/order/1/payment-appeal"]) await page.route(`http://127.0.0.1:9${path}?*`, write);
  await page.route("**/images?tag=ORDER&entityId=1", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    expect(route.request().method()).toBe("POST");
    state.uploads.push(route.request().postDataBuffer()?.toString() ?? "");
    return fulfillJson(route, [100 + state.uploads.length]);
  });
  page.on("request", request => { if (request.method() === "DELETE" && new URL(request.url()).pathname === "/images") state.deletes++; });
  await prepare?.();
  await page.goto(`/dashboard/${role}`); await openDetails(page);
  return state;
}

for (const role of ["purchase", "sales"] as const) for (const [kind, status] of [
  ["CANCELLATION_REQUEST", "ASSEMBLING"], ["DISPUTE", "ASSEMBLING"], ["DISPUTE", "ON_THE_WAY"],
] as const) test(`F19 free order ${role}: ${kind === "CANCELLATION_REQUEST" ? "direct cancellation without duplicate request" : kind} in ${status} without a check`, async ({ page, baseURL }) => {
  await page.setViewportSize({ width: role === "sales" ? 1280 : 393, height: 900 });
  const state = await setup(page, baseURL, kind, role, undefined, status);
  if (kind === "CANCELLATION_REQUEST") {
    const problem = page.getByTestId("order-problem");
    await expect(problem.getByRole("button", { name: "Отменить заказ", exact: true })).toBeEnabled();
    await expect(problem.getByRole("button", { name: "Запросить отмену", exact: true })).toHaveCount(0);
    await expect(problem.getByRole("button", { name: "Открыть спор", exact: true })).toBeEnabled();
    expect(state.posts).toHaveLength(0);
    return;
  }
  if (kind === "DISPUTE" && status === "ON_THE_WAY") state.lost = true;
  await form(page).getByRole("button", { name: labels[kind], exact: true }).click();
  await form(page).getByLabel("Комментарий обращения").fill(comment);
  await submit(page).click();
  await expect(form(page)).toContainText("Обращение создано. Заказ и история обновлены.");
  expect(state.posts).toHaveLength(1);
  expect([...state.posts[0].searchParams.keys()]).toEqual(["comment"]);
  expect(state.uploads).toEqual([]);
  await expect(page.getByTestId("order-case-card").getByText("Обращение открыто", { exact: true })).toBeVisible();
  await expect(form(page).getByRole("button", { name: labels[kind], exact: true })).toHaveCount(0);
});

test("F19 stale free dispute cannot bypass a paid order's receipt requirement", async ({ page, baseURL }) => {
  const state = await setup(page, baseURL, "DISPUTE", "purchase", undefined, "ASSEMBLING");
  await form(page).getByRole("button", { name: labels.DISPUTE, exact: true }).click();
  await form(page).getByLabel("Комментарий обращения").fill(comment);
  state.order.termsVersion = 1;
  state.order.calculation = orderCalculation({ goodsAmount: "0.00", deliveryAmount: "100.00", totalAmount: "100.00",
    confirmedPaidAmount: "0.00", remainingAmount: "100.00" });
  await submit(page).click();
  await expect(form(page)).toContainText("Действие больше недоступно");
  expect(state.posts).toHaveLength(0);
  expect(state.uploads).toHaveLength(0);
});

for (const role of ["purchase", "sales"] as const) for (const kind of ["CANCELLATION_REQUEST", "DISPUTE", "PAYMENT_APPEAL"] as const) {
  if ((role === "sales" && kind === "PAYMENT_APPEAL") || (role === "purchase" && kind === "CANCELLATION_REQUEST")) continue;
  test(`${role} ${kind}: required nonblank comment, exact query, optional images and server status`, async ({ page, baseURL }) => {
    await page.setViewportSize({ width: role === "sales" ? 1280 : 393, height: 900 });
    const state = await setup(page, baseURL, kind, role);
    await form(page).getByRole("button", { name: labels[kind], exact: true }).click();
    await form(page).getByLabel("Комментарий обращения").fill("   "); await submit(page).click();
    await expect(form(page).getByText("Напишите непустой комментарий", { exact: true })).toBeVisible(); expect(state.posts).toHaveLength(0);
    expect(await form(page).getByLabel("Доказательства обращения").count()).toBe(kind === "CANCELLATION_REQUEST" ? 0 : 1);
    await form(page).getByLabel("Комментарий обращения").fill(comment); await submit(page).click();
    await expect(form(page).getByText("Обращение создано. Заказ и история обновлены.", { exact: true })).toBeVisible();
    expect(state.posts).toHaveLength(1); expect(state.posts[0].searchParams.get("comment")).toBe(comment);
    expect([...state.posts[0].searchParams.keys()]).toEqual(["comment"]); expect(state.uploads).toHaveLength(0);
    expect(state.order.actualStatus).toBe(kind === "CANCELLATION_REQUEST" ? "AWAITING_PAYMENT" : "DISPUTED");
    await expect(page.getByTestId("order-case-card").getByText("Обращение открыто", { exact: true })).toBeVisible();
    await expectNoOverflow(page);
  });
}

for (const kind of ["DISPUTE", "PAYMENT_APPEAL"] as const) test(`${kind}: multiple local files upload only on submit; partial success reuses IDs and exact repeated imageIds`, async ({ page, baseURL }) => {
  const state = await setup(page, baseURL, kind);
  let attempts = 0;
  await page.route("**/images?tag=ORDER&entityId=1", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    const body = route.request().postDataBuffer()?.toString() ?? ""; attempts++; state.uploads.push(body);
    expect(body).toContain('name="files"'); expect(route.request().headers().authorization).toMatch(/^Bearer /);
    if (attempts === 2) return fulfillJson(route, { message: "Upload unavailable" }, 500);
    return fulfillJson(route, [100 + attempts]);
  });
  await form(page).getByRole("button", { name: labels[kind], exact: true }).click();
  await form(page).getByLabel("Комментарий обращения").fill(comment);
  await form(page).getByLabel("Доказательства обращения").setInputFiles(files);
  expect(state.uploads).toHaveLength(0);
  await submit(page).click(); await expect(form(page).getByText(/Не удалось прочитать заказ или загрузить файлы/)).toBeVisible();
  expect(state.posts).toHaveLength(0); expect(state.uploads).toHaveLength(2);
  await page.getByRole("button", { name: "Закрыть детали заказа", exact: true }).click(); await openDetails(page);
  await expect(form(page).getByLabel("Комментарий обращения")).toHaveValue(comment);
  await expect(form(page).getByText("one.png — загружен", { exact: true })).toBeVisible();
  await submit(page).click(); await expect(form(page).getByText("Обращение создано. Заказ и история обновлены.", { exact: true })).toBeVisible();
  expect(attempts).toBe(3); expect(state.uploads[2]).toContain('filename="two.png"');
  expect(state.posts[0].searchParams.getAll("imageIds")).toEqual(["101", "103"]);
  expect(state.posts[0].searchParams.has("imageIds[]")).toBe(false); expect(state.deletes).toBe(0);
});

for (const mode of ["OPEN", "resolved appeal", "seller appeal", "missing proof", "foreign buyer", "foreign seller"] as const) test(`availability blocks ${mode}`, async ({ page, baseURL }) => {
  const kind = mode.includes("appeal") ? "PAYMENT_APPEAL" : "DISPUTE";
  const state = await setup(page, baseURL, kind, mode === "seller appeal" || mode === "foreign seller" ? "sales" : "purchase");
  if (mode === "OPEN") state.cases = [{ orderCase: { kind: "CANCELLATION_REQUEST", state: "OPEN" } }];
  if (mode === "resolved appeal") state.cases = [{ orderCase: { kind: "PAYMENT_APPEAL", state: "RESOLVED" } }];
  if (mode === "missing proof") (state.order as { paymentProofImageId?: number | null }).paymentProofImageId = undefined;
  if (mode === "foreign buyer") state.cases = [{ orderCase: { kind: "DISPUTE", state: "RESOLVED" }, buyerId: 999 }];
  if (mode === "foreign seller") state.order.product.sellerId = 999;
  await page.getByRole("button", { name: "Закрыть детали заказа", exact: true }).click();
  if (mode === "missing proof" || mode === "foreign seller") await page.reload();
  await openDetails(page); await expect(page.getByTestId("order-cases").getByRole("progressbar")).toHaveCount(0);
  await expect(form(page).getByRole("button", { name: labels[kind], exact: true })).toHaveCount(0); expect(state.posts).toHaveLength(0);
});

for (const failure of [
  { code: "ORDER_CASE_ALREADY_OPEN", status: 409, message: "По заказу уже открыто обращение" },
  { code: "PAYMENT_APPEAL_ALREADY_EXISTS", status: 409, message: "Обращение об оплате после отмены уже создавалось" },
  { code: "ORDER_CASE_INVALID_TRANSITION", status: 400, message: "Статус заказа, подтверждение оплаты или состояние обращения изменились" },
  { code: "BAD_REQUEST", status: 400, message: "Проверьте непустой комментарий" },
  { code: "INVALID_REQUEST", status: 400, message: "Данные обращения не прошли проверку" },
  { code: "OTHER_CONFLICT", status: 409, message: "Результат отправки не подтверждён" },
]) test(`N1 ${failure.code} keeps comment and updates both reads without an automatic POST retry`, async ({ page, baseURL }) => {
  const state = await setup(page, baseURL, "PAYMENT_APPEAL"); state.failure = failure;
  await form(page).getByRole("button", { name: labels.PAYMENT_APPEAL, exact: true }).click();
  await form(page).getByLabel("Комментарий обращения").fill(comment); await submit(page).click();
  await expect(form(page).getByText(new RegExp(failure.message))).toBeVisible();
  await expect(form(page).getByLabel("Комментарий обращения")).toHaveValue(comment);
  expect(state.posts).toHaveLength(1); expect(state.reads).toBeGreaterThanOrEqual(3); expect(state.account.ordersReads).toBeGreaterThanOrEqual(3);
  if (failure.code === "OTHER_CONFLICT") await expect(form(page).getByText(/По заказу уже открыто обращение/)).toHaveCount(0);
});

test("another tab creates OPEN after the form opens; preflight rejects the stale action", async ({ page, baseURL }) => {
  const state = await setup(page, baseURL, "CANCELLATION_REQUEST", "sales");
  await form(page).getByRole("button", { name: labels.CANCELLATION_REQUEST, exact: true }).click();
  await form(page).getByLabel("Комментарий обращения").fill(comment);
  state.cases = [{ orderCase: { id: 90, kind: "CANCELLATION_REQUEST", state: "OPEN", openedBy: 10 } }];
  await submit(page).click(); await expect(form(page).getByText(/Действие больше недоступно/)).toBeVisible();
  expect(state.posts).toHaveLength(0); await expect(submit(page)).toBeDisabled();
});

test("concurrent OPEN during POST returns its specific 409 and blocks creation after reconciliation", async ({ page, baseURL }) => {
  const state = await setup(page, baseURL, "CANCELLATION_REQUEST", "sales");
  let release!: () => void; state.gate = new Promise<void>(resolve => { release = resolve; });
  state.failure = { status: 409, code: "ORDER_CASE_ALREADY_OPEN" };
  await form(page).getByRole("button", { name: labels.CANCELLATION_REQUEST, exact: true }).click();
  await form(page).getByLabel("Комментарий обращения").fill(comment); await submit(page).click();
  try {
    await expect.poll(() => state.posts.length).toBe(1);
    state.cases = [{ orderCase: { id: 90, orderId: 1, kind: "CANCELLATION_REQUEST", state: "OPEN", openedBy: 10, openingComment: "Конкурентный запрос" } }];
  } finally { release(); }
  await expect(form(page).getByText(/По заказу уже открыто обращение/)).toBeVisible();
  await expect(submit(page)).toBeDisabled();
  await expect(page.getByTestId("order-case-card").getByText("Причина: Конкурентный запрос", { exact: true })).toBeVisible();
  expect(state.posts).toHaveLength(1);
});

test("changed proof after evidence upload prevents stale dispute and permits cancellation without evidence", async ({ page, baseURL }) => {
  const state = await setup(page, baseURL, "DISPUTE", "sales");
  await page.route("**/images?tag=ORDER&entityId=1", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    state.order.paymentProofImageId = null; state.uploads.push("one.png");
    return fulfillJson(route, [77]);
  });
  await form(page).getByRole("button", { name: labels.DISPUTE, exact: true }).click();
  await form(page).getByLabel("Комментарий обращения").fill(comment);
  await form(page).getByLabel("Доказательства обращения").setInputFiles(files[0]); await submit(page).click();
  await expect(form(page).getByText(/После загрузки файлов состояние заказа изменилось/)).toBeVisible();
  expect(state.posts).toHaveLength(0); expect(state.uploads).toHaveLength(1); expect(state.deletes).toBe(0);
  await form(page).getByRole("button", { name: labels.CANCELLATION_REQUEST, exact: true }).click();
  await expect(form(page).getByLabel("Доказательства обращения")).toHaveCount(0);
  await submit(page).click();
  await expect(form(page).getByText("Обращение создано. Заказ и история обновлены.", { exact: true })).toBeVisible();
  expect(state.posts[0].pathname).toBe("/order/1/cancellation-request"); expect(state.posts[0].searchParams.getAll("imageIds")).toEqual([]);
  expect(state.uploads).toHaveLength(1); expect(state.order.actualStatus).toBe("AWAITING_PAYMENT");
});

for (const mode of ["lost without case", "lost with case", "success then GET failure"] as const) test(`${mode}: reconciles through GET and never repeats POST after reopen`, async ({ page, baseURL }) => {
  const state = await setup(page, baseURL, "CANCELLATION_REQUEST", "sales");
  state.lost = mode.startsWith("lost"); state.record = mode !== "lost without case"; state.failAfterPost = mode === "success then GET failure";
  await form(page).getByRole("button", { name: labels.CANCELLATION_REQUEST, exact: true }).click();
  await form(page).getByLabel("Комментарий обращения").fill(comment); await submit(page).click();
  await expect(form(page).getByText(mode === "lost without case" ? /Результат отправки не подтверждён/ : mode === "lost with case" ? /Обращение создано/ : /Обращение принято\. Не удалось обновить/)).toBeVisible();
  await page.getByRole("button", { name: "Закрыть детали заказа", exact: true }).click(); await openDetails(page);
  await expect(form(page).getByLabel("Комментарий обращения")).toHaveValue(comment); await expect(submit(page)).toBeDisabled();
  await submit(page).dispatchEvent("click"); expect(state.posts).toHaveLength(1);
  if (mode !== "lost with case") {
    state.readStatus = 200; state.account.ordersStatus = 200;
    if (!state.record) state.cases = [{ orderCase: { id: 100, orderId: 1, kind: "CANCELLATION_REQUEST", state: "OPEN", openedBy: 1, openingComment: comment } }];
    await form(page).getByRole("button", { name: "Проверить результат обращения", exact: true }).click();
    await expect(form(page).getByText("Обращение создано. Заказ и история обновлены.", { exact: true })).toBeVisible();
    expect(state.posts).toHaveLength(1);
  }
});

test("pending double submit and remount share one operation", async ({ page, baseURL }) => {
  const state = await setup(page, baseURL, "PAYMENT_APPEAL");
  let release!: () => void; state.gate = new Promise<void>(resolve => { release = resolve; });
  await form(page).getByRole("button", { name: labels.PAYMENT_APPEAL, exact: true }).click();
  await form(page).getByLabel("Комментарий обращения").fill(comment); await submit(page).click();
  try {
    await expect.poll(() => state.posts.length).toBe(1);
    await page.getByRole("button", { name: "Закрыть детали заказа", exact: true }).click(); await openDetails(page);
    const pending = form(page).getByRole("button", { name: "Отправка обращения…", exact: true });
    await expect(pending).toBeDisabled(); await pending.dispatchEvent("click"); expect(state.posts).toHaveLength(1);
  } finally { release(); }
  await expect(form(page).getByText("Обращение создано. Заказ и история обновлены.", { exact: true })).toBeVisible();
});

test("failed preflight and changed seller ownership preserve input without POST/upload", async ({ page, baseURL }) => {
  const state = await setup(page, baseURL, "DISPUTE", "sales");
  await form(page).getByRole("button", { name: labels.DISPUTE, exact: true }).click();
  await form(page).getByLabel("Комментарий обращения").fill(comment);
  state.readStatus = 500; await submit(page).click();
  await expect(form(page).getByText(/Не удалось прочитать заказ или загрузить файлы/)).toBeVisible();
  state.readStatus = 200; state.order.product.sellerId = 999;
  await page.getByTestId("order-cases").getByRole("button", { name: "Повторить", exact: true }).click();
  await submit(page).click(); await expect(form(page).getByText(/Действие больше недоступно/)).toBeVisible();
  expect(state.posts).toHaveLength(0); expect(state.uploads).toHaveLength(0);
});

test("unmount during upload saves the returned ID and stops before POST until explicit resubmit", async ({ page, baseURL }) => {
  const state = await setup(page, baseURL, "DISPUTE");
  let release!: () => void, started = false; const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/images?tag=ORDER&entityId=1", async route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    state.uploads.push("one.png"); started = true; await gate; await fulfillJson(route, [77]);
  });
  await form(page).getByRole("button", { name: labels.DISPUTE, exact: true }).click();
  await form(page).getByLabel("Комментарий обращения").fill(comment);
  await form(page).getByLabel("Доказательства обращения").setInputFiles(files[0]); await submit(page).click();
  try {
    await expect.poll(() => started).toBe(true);
    await page.getByRole("button", { name: "Закрыть детали заказа", exact: true }).click();
    await expect(form(page)).toHaveCount(0);
  } finally { release(); }
  await openDetails(page); await expect(form(page).getByText("one.png — загружен", { exact: true })).toBeVisible();
  expect(state.posts).toHaveLength(0); await submit(page).click();
  await expect(form(page).getByText("Обращение создано. Заказ и история обновлены.", { exact: true })).toBeVisible();
  expect(state.uploads).toHaveLength(1); expect(state.posts[0].searchParams.getAll("imageIds")).toEqual(["77"]);
});

for (const operation of ["DISPUTE", "PAYMENT_APPEAL", "upload"] as const) test(`F08-A ${operation}: один POST после refresh и reconnect`, async ({ page, baseURL }) => {
  const kind = operation === "upload" ? "DISPUTE" : operation;
  const session = createRefreshSession(page, baseURL!);
  const state = await setup(page, baseURL, kind, "purchase", session.prepare);
  await form(page).getByRole("button", { name: labels[kind], exact: true }).click();
  await form(page).getByLabel("Комментарий обращения").fill(comment);
  if (operation === "upload") await form(page).getByLabel("Доказательства обращения").setInputFiles(files[0]);
  const path = { DISPUTE: "**/order/orders/1/DISPUTED?*", PAYMENT_APPEAL: "**/order/1/payment-appeal?*", upload: "**/images?tag=ORDER&entityId=1" };
  await checkCaseRefresh(page, session, path[operation], "POST", () => submit(page).click());
  await expect(form(page).getByLabel("Комментарий обращения")).toHaveValue(comment);
  if (operation === "upload") expect(state.posts).toHaveLength(0);
});

for (const duplicate of [true, false]) test(`F08-A invalid upload (duplicate across files: ${duplicate}) prevents creation`, async ({ page, baseURL }) => {
  const state = await setup(page, baseURL, "DISPUTE");
  let uploads = 0;
  await page.route("**/images?tag=ORDER&entityId=1", route => {
    if (route.request().method() === "POST") uploads++;
    return fulfillJson(route, duplicate ? [101] : [101, 102]);
  });
  await form(page).getByRole("button", { name: labels.DISPUTE, exact: true }).click();
  await form(page).getByLabel("Комментарий обращения").fill(comment);
  await form(page).getByLabel("Доказательства обращения").setInputFiles(files);
  await submit(page).click();
  await expect(form(page).getByText(/Не удалось прочитать заказ или загрузить файлы/)).toBeVisible();
  expect(uploads).toBe(duplicate ? 2 : 1);
  expect(state.posts).toHaveLength(0);
});

for (const kind of ["DISPUTE", "PAYMENT_APPEAL"] as const) test(`F08-B ${kind}: HTTP 418 и неудачный GET оставляют один POST`, async ({ page, baseURL }) => {
  await page.setViewportSize({ width: kind === "DISPUTE" ? 393 : 1280, height: 900 });
  const state = await setup(page, baseURL, kind);
  state.failure = { status: 418, code: "ORDER_CASE_INVALID_TRANSITION" };
  await form(page).getByRole("button", { name: labels[kind], exact: true }).click();
  await form(page).getByLabel("Комментарий обращения").fill(comment);
  await submit(page).click();
  const check = form(page).getByRole("button", { name: "Проверить результат обращения" });
  await expect(check).toBeEnabled();
  state.readStatus = 503;
  await check.click();
  await expect(form(page)).toContainText("Не удалось проверить результат");
  state.readStatus = 200;
  await check.click();
  await expect(check).toBeEnabled();
  await form(page).getByRole("form").evaluate(el => (el as HTMLFormElement).requestSubmit());
  await expect(submit(page)).toBeDisabled();
  expect(state.posts).toHaveLength(1);
});

for (const kind of ["DISPUTE", "PAYMENT_APPEAL"] as const) test(`F08-B ${kind}: две записи после потери ответа остаются неоднозначными после закрытия формы`, async ({ page, baseURL }) => {
  await page.setViewportSize({ width: kind === "DISPUTE" ? 1280 : 393, height: 900 });
  const state = await setup(page, baseURL, kind);
  const endpoint = kind === "DISPUTE" ? "order/orders/1/DISPUTED" : "order/1/payment-appeal";
  await page.route("**/" + endpoint + "?*", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    state.posts.push(new URL(route.request().url()));
    const previousOrderStatus = kind === "DISPUTE" ? "AWAITING_PAYMENT" : "CANCELLED";
    state.order.actualStatus = kind === "DISPUTE" ? "FAILED" : "CANCELLED";
    state.cases = [101, 102].map(id => ({ buyerId: 1, sellerId: 10, caseImages: [],
      orderCase: { id, orderId: 1, kind, previousOrderStatus, state: "RESOLVED", version: 1, outcome: "BUYER", openedBy: 1, openingComment: comment } }));
    return route.abort("connectionfailed");
  });
  await form(page).getByRole("button", { name: labels[kind], exact: true }).click();
  await form(page).getByLabel("Комментарий обращения").fill(comment);
  await submit(page).click();
  await expect(form(page)).toContainText("Найдено несколько подходящих");
  state.cases.pop();
  await page.getByRole("button", { name: "Закрыть детали заказа" }).click();
  await openDetails(page);
  await form(page).getByRole("button", { name: "Проверить результат обращения" }).click();
  await expect(form(page)).toContainText("Найдено несколько подходящих");
  await expect(submit(page)).toBeDisabled();
  expect(state.posts).toHaveLength(1);
});

test("409 открытия спора запрещает прямую отмену продавцом при запоздавшем BOOKED", async ({ page, baseURL }) => {
  const state = await setup(page, baseURL, "DISPUTE", "sales");
  const cancels: string[] = [];
  page.on("request", request => {
    if (request.method() === "POST" && new URL(request.url()).pathname === "/order/1/CANCELLED") cancels.push(request.url());
  });
  await form(page).getByRole("button", { name: labels.DISPUTE, exact: true }).click();
  await form(page).getByLabel("Комментарий обращения").fill(comment);
  state.failure = { code: "ORDER_CASE_ALREADY_OPEN", status: 409 };
  await page.route("**/order/orders/1/DISPUTED?*", route => {
    if (route.request().method() === "POST") state.order.actualStatus = "BOOKED";
    return route.fallback();
  });
  await submit(page).click();
  await expect(form(page)).toContainText("Ответ 409 не содержит ID");
  await page.getByRole("button", { name: "Закрыть детали заказа" }).click();
  await expect(page.getByRole("button", { name: "Отменить", exact: true }).first()).toBeDisabled();
  expect(state.posts).toHaveLength(1);
  expect(cancels).toHaveLength(0);
});

for (const kind of ["DISPUTE", "PAYMENT_APPEAL"] as const) test(`F08-B: два совпадения переживают несогласованный GET и закрытие формы ${kind}`, async ({ page, baseURL }) => {
  const state = await setup(page, baseURL, kind);
  const previous = kind === "DISPUTE" ? "AWAITING_PAYMENT" : "CANCELLED";
  const final = kind === "DISPUTE" ? "FAILED" : "CANCELLED";
  let rows: OrderCaseDetail[] = [];
  let posts = 0;
  await page.route("**/order/1/cases", route => fulfillJson(route, rows));
  const endpoint = kind === "DISPUTE" ? "**/order/orders/1/DISPUTED?*" : "**/order/1/payment-appeal?*";
  await page.route(endpoint, route => {
    if (route.request().method() !== "POST") return route.fallback();
    posts++;
    rows = [101, 102].map(id => ({ buyerId: 1, sellerId: 10, caseImages: [], orderStatus: final,
      orderCase: { id, orderId: 1, kind, state: "RESOLVED", version: 1, outcome: "BUYER", openedBy: 1, openingComment: comment, previousOrderStatus: previous } }));
    state.order.actualStatus = "DISPUTED";
    return route.abort("connectionfailed");
  });
  await form(page).getByRole("button", { name: labels[kind], exact: true }).click();
  await form(page).getByLabel("Комментарий обращения").fill(comment);
  await submit(page).click();
  const check = form(page).getByRole("button", { name: "Проверить результат обращения" });
  await expect(check).toBeEnabled();
  rows = rows.slice(0, 1);
  state.order.actualStatus = final;
  await page.getByRole("button", { name: "Закрыть детали заказа" }).click();
  await openDetails(page);
  await check.click();
  await expect(form(page)).toContainText("Найдено несколько подходящих обращений");
  await expect(form(page).getByRole("button", { name: "Завершить", exact: true })).toHaveCount(0);
  expect(posts).toBe(1);
});
