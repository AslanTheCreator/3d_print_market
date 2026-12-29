import { checkCaseRefresh, createRefreshSession } from "./helpers/caseRefresh";
import { expect, test, type Page } from "@playwright/test";
import type { OrderCaseDetail } from "@/entities/order";
import { fulfillJson, orderFixture, setupMobileAccount, png, expectNoOverflow } from "./helpers/mobileAccount";

const proof = { name: "dispute-proof.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") };
const comment = "Оплата уже совершена & ? = +";
const trigger = (page: Page) => page.getByRole("button", { name: "Приложить подтверждение оплаты к спору", exact: true });
const payment = (page: Page) => page.getByRole("dialog", { name: "Подтверждение оплаты в споре", exact: true });
const submit = (page: Page) => payment(page).getByRole("button", { name: "Добавить подтверждение к спору", exact: true });
const openDetails = (page: Page) => page.getByRole("button", { name: "Подробнее о заказе №1", exact: true }).first().click();
// Вложенный MUI Dialog скрывает родителя от accessibility tree; моделируем его unmount.
const unmount = async (page: Page, paymentState: "closed" | "open" = "closed") => {
  const close = page.getByRole("button", { name: "Закрыть детали заказа", exact: true, includeHidden: true });
  const paymentIncludingHidden = page.getByRole("dialog", { name: "Подтверждение оплаты в споре", exact: true, includeHidden: true });
  await expect(close).toHaveCount(1);
  if (paymentState === "open") {
    await expect(payment(page)).toBeVisible();
    await expect(close.locator('xpath=ancestor::*[@aria-hidden="true"]').first()).toBeAttached();
    await close.dispatchEvent("click");
  } else {
    // Ждём завершения exit transition, а не разового isVisible() уходящего диалога.
    await expect(paymentIncludingHidden).toHaveCount(0);
    await page.getByRole("button", { name: "Закрыть детали заказа", exact: true }).click();
  }
  await expect(page.getByRole("dialog", { name: /Детали заказа №/, includeHidden: true })).toHaveCount(0);
  await expect(payment(page)).toBeHidden();
  await expect(paymentIncludingHidden).toHaveCount(0);
};

async function setup(page: Page, baseURL?: string, role: "purchase" | "sales" = "purchase", otherOrder = false, prepare?: () => Promise<void>) {
  const account = await setupMobileAccount(page, baseURL);
  const order = { ...orderFixture(1, "DISPUTED", 1), paymentProofImageId: 77 };
  if (role === "sales") { order.product.sellerId = 1; order.userInfo.id = 10; }
  account[role === "purchase" ? "customerOrders" : "sellerOrders"] = [order];
  if (otherOrder) account.customerOrders.push(orderFixture(2, "DISPUTED", 2));
  const state = {
    account, order,
    cases: [{ orderCase: { id: 8, orderId: 1, kind: "DISPUTE", state: "OPEN", previousOrderStatus: "AWAITING_PAYMENT" },
      buyerId: role === "purchase" ? 1 : 10, sellerId: order.product.sellerId, orderStatus: "DISPUTED", paymentProofImageId: 77, orderImages: [], caseImages: [],
    }] as OrderCaseDetail[],
    events: [] as { id: number; actor_id: number; kind: string; payload: string }[], legacy: 0,
    posts: [] as URL[], uploads: 0, deletes: 0, accounts: 0, reads: 0, imageReads: 0,
    readFailure: false, record: true, lost: false, reject: false, failAfterPost: false,
    postGate: Promise.resolve(), uploadGate: Promise.resolve(),
  };
  await page.route("**/order/1/cases", route => {
    if (route.request().method() !== "OPTIONS") state.reads++;
    return fulfillJson(route, state.readFailure ? { message: "GET failed" } : state.cases, state.readFailure ? 500 : 200);
  });
  if (otherOrder) await page.route("**/order/2/cases", route => fulfillJson(route, [{ ...state.cases[0],
    orderCase: { ...state.cases[0].orderCase, id: 18, orderId: 2 },
  }]));
  await page.route("**/images?tag=ORDER&entityId=1", async route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    state.uploads++; expect(route.request().headers().authorization).toMatch(/^Bearer /);
    expect(route.request().postDataBuffer()?.toString()).toContain('name="files"');
    await state.uploadGate;
    state.order.images = [101]; state.cases[0].orderImages = [101];
    await fulfillJson(route, [101]);
  });
  const record = () => {
    Object.assign(state.order, { termsVersion: 1, paymentProofImageId: 101 });
    Object.assign(state.cases[0], { caseImages: [101], paymentProofImageId: 101 });
    state.events.push({ id: 7, actor_id: 1, kind: "DISPUTE_PAYMENT_EVIDENCE", payload: JSON.stringify({ imageId: 101, expectedVersion: 0, reason: comment }) });
  };
  await page.route("**/order/1/terms-history", route => fulfillJson(route, state.events));
  await page.route("**/order/1/dispute/payment-evidence", async route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    state.posts.push(new URL(route.request().url()));
    expect(route.request().method()).toBe("POST"); expect(route.request().headers().authorization).toMatch(/^Bearer /);
    expect(route.request().postDataJSON()).toEqual({ expectedVersion: 0, imageId: 101, reason: comment });
    await state.postGate;
    if (state.reject) return fulfillJson(route, { code: "ORDER_PAYMENT_INVALID", message: "Состояние изменилось" }, 400);
    if (state.record) record();
    if (state.failAfterPost) { state.readFailure = true; account.ordersStatus = 500; }
    return state.lost ? route.abort("connectionfailed") : fulfillJson(route, 1);
  });
  page.on("request", request => {
    if (request.method() === "OPTIONS") return;
    const path = new URL(request.url()).pathname;
    if (path.endsWith("/ASSEMBLING") && request.method() === "POST") state.legacy++;
    if (path.startsWith("/accounts/participant/")) state.accounts++;
    if (path === "/images" && request.method() === "DELETE") state.deletes++;
    if (path === "/images" && request.method() === "GET") state.imageReads++;
  });
  await prepare?.();
  await page.goto(`/dashboard/${role}`); await openDetails(page);
  return Object.assign(state, { recordProof: record });
}
async function fill(page: Page) {
  await trigger(page).click();
  await payment(page).getByLabel("Комментарий к подтверждению (необязательно)").fill(comment);
  await payment(page).getByLabel("Подтверждение оплаты в споре", { exact: true }).setInputFiles(proof);
}

for (const width of [393, 1280]) test(`buyer attaches proof, keeps DISPUTED, refreshes evidence without accounts at ${width}px`, async ({ page, baseURL }) => {
  await page.setViewportSize({ width, height: 900 });
  const state = await setup(page, baseURL); await fill(page);
  expect(state.uploads).toBe(0); await submit(page).click();
  await expect(payment(page).getByText("Доказательство оплаты добавлено к спору.", { exact: true })).toBeVisible();
  expect(state.posts).toHaveLength(1); expect([...state.posts[0].searchParams]).toEqual([]);
  expect(state.order.actualStatus).toBe("DISPUTED"); expect(state.accounts).toBe(0); expect(state.legacy).toBe(0); expect(state.deletes).toBe(0);
  expect(state.reads).toBeGreaterThanOrEqual(4); expect(state.account.ordersReads).toBeGreaterThanOrEqual(4);
  expect(state.imageReads).toBeGreaterThan(1);
  await expect(submit(page)).toBeDisabled(); await expectNoOverflow(page);
  await payment(page).getByRole("button", { name: "Закрыть", exact: true }).click();
  const proofLink = page.getByTestId("order-case-card").getByRole("link", { name: "Посмотреть подтверждение оплаты" });
  await expect(proofLink).toHaveAttribute("href", "#order-1-payment-proof-101");
  await proofLink.click();
  await expect(page.locator("#order-1-payment-proof-101").getByRole("img").first()).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Детали заказа №1" })).toContainText("На рассмотрении");
});

for (const mode of ["seller", "other kind", "previous status", "resolved", "unknown", "foreign buyer"] as const) test(`availability excludes ${mode}`, async ({ page, baseURL }) => {
  const state = await setup(page, baseURL, mode === "seller" ? "sales" : "purchase");
  if (mode === "seller") { await expect(trigger(page)).toHaveCount(0); return; }
  if (mode === "other kind") state.cases[0].orderCase!.kind = "PAYMENT_APPEAL";
  if (mode === "previous status") state.cases[0].orderCase!.previousOrderStatus = "BOOKED";
  if (mode === "resolved") state.cases[0].orderCase!.state = "RESOLVED";
  if (mode === "unknown") state.cases = [{}];
  if (mode === "foreign buyer") state.cases[0].buyerId = 999;
  await unmount(page); await openDetails(page);
  await expect(page.getByTestId("order-cases").getByRole("progressbar")).toHaveCount(0);
  await expect(trigger(page)).toHaveCount(0); expect(state.posts).toHaveLength(0);
});

for (const mode of ["lost with proof", "lost without proof", "success GET failure"] as const) test(`${mode} persists across close/remount and only rechecks the original image`, async ({ page, baseURL }) => {
  const state = await setup(page, baseURL); state.lost = mode.startsWith("lost"); state.record = mode !== "lost without proof"; state.failAfterPost = mode === "success GET failure";
  await fill(page); await submit(page).click();
  await expect(payment(page).getByRole("status")).toContainText(mode === "lost with proof" ? "Доказательство оплаты добавлено" : mode === "lost without proof" ? "Результат отправки неизвестен" : "Подтверждение принято");
  await payment(page).getByRole("button", { name: "Закрыть", exact: true }).click(); await unmount(page); await openDetails(page); await trigger(page).click();
  await expect(payment(page).getByLabel("Комментарий к подтверждению (необязательно)")).toHaveValue(comment);
  await expect(payment(page).getByText("dispute-proof.png — загружен", { exact: true })).toBeVisible();
  await submit(page).dispatchEvent("click"); expect(state.posts).toHaveLength(1);
  if (mode !== "lost with proof") {
    state.readFailure = false; state.account.ordersStatus = 200;
    await payment(page).getByRole("button", { name: "Проверить подтверждение в споре" }).click();
    await expect(payment(page).getByRole("status")).toContainText(mode === "lost without proof" ? "Результат отправки неизвестен" : "Доказательство оплаты добавлено");
    if (mode === "lost without proof") {
      state.recordProof(); state.cases[0].orderCase!.outcome = "BUYER"; state.cases[0].orderCase!.state = "RESOLVED"; state.cases[0].orderStatus = "FAILED"; state.order.actualStatus = "FAILED";
      await payment(page).getByRole("button", { name: "Проверить подтверждение в споре" }).click();
      await expect(payment(page).getByRole("status")).toContainText("Доказательство оплаты добавлено");
    }
  }
  expect(state.posts).toHaveLength(1); expect(state.uploads).toBe(1); expect(state.deletes).toBe(0);
});

test("pending POST survives remount and blocks duplicate; completed result updates the new instance", async ({ page, baseURL }) => {
  const state = await setup(page, baseURL); let release!: () => void; state.postGate = new Promise<void>(resolve => { release = resolve; });
  await fill(page); await submit(page).click();
  try {
    await expect.poll(() => state.posts.length).toBe(1); await unmount(page, "open"); await openDetails(page); await trigger(page).click();
    const pending = payment(page).getByRole("button", { name: "Отправка подтверждения…", exact: true });
    await expect(pending).toBeDisabled(); await pending.dispatchEvent("click");
    await payment(page).locator("form").evaluate(form => (form as HTMLFormElement).requestSubmit());
    await payment(page).press("Enter");
    expect(state.posts).toHaveLength(1);
  } finally { release(); }
  await expect(payment(page).getByRole("status")).toContainText("Доказательство оплаты добавлено"); expect(state.uploads).toBe(1);
});

test("local draft survives close and order selection without leaking file or comment to another order", async ({ page, baseURL }) => {
  const state = await setup(page, baseURL, "purchase", true); await fill(page);
  await payment(page).getByRole("button", { name: "Закрыть", exact: true }).click(); await unmount(page);
  await page.getByRole("button", { name: "Подробнее о заказе №2", exact: true }).first().click(); await trigger(page).click();
  await expect(payment(page).getByLabel("Комментарий к подтверждению (необязательно)")).toHaveValue("");
  await expect(payment(page).getByText("dispute-proof.png — выбран", { exact: true })).toHaveCount(0);
  await payment(page).getByRole("button", { name: "Закрыть", exact: true }).click(); await unmount(page); await openDetails(page); await trigger(page).click();
  await expect(payment(page).getByLabel("Комментарий к подтверждению (необязательно)")).toHaveValue(comment);
  await expect(payment(page).getByText("dispute-proof.png — выбран", { exact: true })).toBeVisible();
  expect(state.uploads).toBe(0); expect(state.posts).toHaveLength(0);
  await submit(page).click(); await expect(payment(page).getByRole("status")).toContainText("Доказательство оплаты добавлено");
  expect(state.posts[0].pathname).toBe("/order/1/dispute/payment-evidence");
});

for (const mode of ["resolution during upload", "unmount during upload", "preflight fails", "resolution during POST"] as const) test(`${mode} preserves proof and avoids a stale or duplicate write`, async ({ page, baseURL }) => {
  const state = await setup(page, baseURL); await fill(page);
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
  if (mode.includes("upload")) state.uploadGate = gate;
  if (mode === "resolution during POST") state.postGate = gate;
  if (mode === "preflight fails") state.readFailure = true;
  await submit(page).click();
  try {
    if (mode.includes("upload")) await expect.poll(() => state.uploads).toBe(1);
    if (mode === "resolution during POST") await expect.poll(() => state.posts.length).toBe(1);
    if (mode === "unmount during upload") await unmount(page, "open");
    if (mode.startsWith("resolution")) {
      state.order.actualStatus = "FAILED"; state.cases[0].orderStatus = "FAILED"; state.cases[0].orderCase!.state = "RESOLVED";
      state.reject = mode === "resolution during POST";
    }
  } finally { release(); }
  if (mode === "unmount during upload") {
    await openDetails(page); await trigger(page).click();
    await expect(payment(page).getByText("dispute-proof.png — загружен", { exact: true })).toBeVisible();
  } else await expect(payment(page).getByRole("status")).toContainText(mode === "preflight fails" ? "Не удалось прочитать" : /состояние спора изменилось|Состояние спора изменилось/);
  expect(state.posts).toHaveLength(mode === "resolution during POST" ? 1 : 0);
  expect(state.deletes).toBe(0); await expect(payment(page).getByLabel("Комментарий к подтверждению (необязательно)")).toHaveValue(comment);
});

test("F08-A предъявление доказательства не повторяется после refresh", async ({ page, baseURL }) => {
  const session = createRefreshSession(page, baseURL!);
  const state = await setup(page, baseURL, "purchase", false, session.prepare);
  await fill(page);
  await checkCaseRefresh(page, session, "**/order/1/dispute/payment-evidence", "POST", () => submit(page).click());
  await expect(payment(page).getByLabel("Комментарий к подтверждению (необязательно)")).toHaveValue(comment);
  expect(state.uploads).toBe(1);
});

for (const failure of ["malformed receipt", "503"] as const) test(`F08-C Enter and requestSubmit send once after ${failure}`, async ({ page, baseURL }) => {
  const state = await setup(page, baseURL);
  let writes = 0;
  await page.route("**/order/1/dispute/payment-evidence", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    writes++;
    expect(route.request().postDataJSON()).toEqual({ imageId: 101, expectedVersion: 0, reason: comment });
    return failure === "503" ? fulfillJson(route, { code: "ORDER_PAYMENT_INVALID" }, 503) : fulfillJson(route, "1");
  });
  await fill(page); await submit(page).press("Enter");
  await expect(payment(page).getByRole("status")).toContainText("Результат отправки неизвестен");
  await payment(page).locator("form").evaluate(form => (form as HTMLFormElement).requestSubmit());
  await payment(page).getByRole("button", { name: "Проверить подтверждение в споре" }).click();
  await expect(submit(page)).toBeDisabled();
  expect({ writes, uploads: state.uploads, legacy: state.legacy }).toEqual({ writes: 1, uploads: 1, legacy: 0 });
});

test("F08-C malformed ORDER upload preserves the draft and sends zero business POST", async ({ page, baseURL }) => {
  const state = await setup(page, baseURL);
  let uploads = 0;
  await page.route("**/images?tag=ORDER&entityId=1", route => {
    if (route.request().method() === "POST") uploads++;
    return fulfillJson(route, [101, 102]);
  });
  await fill(page); await submit(page).click();
  await expect(payment(page).getByRole("status")).toContainText("Не удалось прочитать данные или загрузить файл");
  await expect(payment(page).getByLabel("Комментарий к подтверждению (необязательно)")).toHaveValue(comment);
  await expect(payment(page).getByText("dispute-proof.png — выбран", { exact: true })).toBeVisible();
  expect({ uploads, posts: state.posts.length, legacy: state.legacy }).toEqual({ uploads: 1, posts: 0, legacy: 0 });
});

test("review: invalid replacement discards the uploaded receipt and preserves the comment", async ({ page, baseURL }) => {
  await setup(page, baseURL);
  let failHistory = true;
  await page.route("**/order/1/terms-history", route =>
    fulfillJson(route, failHistory ? { message: "GET failed" } : [], failHistory ? 500 : 200));
  const files: string[] = [];
  const posts: unknown[] = [];
  await page.route("**/images?tag=ORDER&entityId=1", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    files.push(/filename="([^"]+)"/.exec(route.request().postDataBuffer()!.toString())![1]);

    return fulfillJson(route, [100 + files.length]);
  });
  await page.route("**/order/1/dispute/payment-evidence", route => {
    if (route.request().method() !== "OPTIONS") posts.push(route.request().postDataJSON());
    return fulfillJson(route, 1);
  });
  await fill(page);
  await submit(page).click();
  await expect(payment(page).getByRole("status")).toContainText("Не удалось прочитать");
  failHistory = false;
  const input = payment(page).locator('input[type="file"]');
  await input.setInputFiles([]);
  await expect(payment(page).getByText("dispute-proof.png — загружен")).toBeVisible();
  await input.setInputFiles({ name: "invalid.txt", mimeType: "text/plain", buffer: Buffer.from("invalid") });
  await expect(payment(page).getByRole("alert").filter({ hasText: /Поддерживаются только файлы/i })).toBeVisible();
  await expect(submit(page)).toBeDisabled();
  await payment(page).locator("form").evaluate(form => (form as HTMLFormElement).requestSubmit());
  expect(files).toEqual([proof.name]);
  expect(posts).toEqual([]);
  await input.setInputFiles({ ...proof, name: "replacement.png" });
  await expect(payment(page).getByLabel("Комментарий к подтверждению (необязательно)")).toHaveValue(comment);
  await submit(page).click();
  await expect(payment(page).getByRole("status")).toContainText("принято сервером");
  expect(files).toEqual([proof.name, "replacement.png"]);
  expect(posts).toEqual([{ expectedVersion: 0, imageId: 102, reason: comment }]);
});
