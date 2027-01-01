import { checkCaseRefresh, createRefreshSession } from "./helpers/caseRefresh";
import { expect, test, type Page } from "@playwright/test";
import { adminCaseFixture, setupAdmin } from "./helpers/admin";
import { expectNoOverflow, fulfillJson, png } from "./helpers/mobileAccount";
import type { OrderCaseKind, OrderCaseResolutionOutcome, OrderStatus } from "@/entities/order";

const comment = "Решение администратора & ? = +";
const labels = { BUYER: "В пользу покупателя", SELLER: "В пользу продавца", CANCELLED: "Отменить заказ", REJECTED: "Отклонить запрос отмены" };
const drawer = (page: Page) => page.getByRole("dialog", { name: "Обращение №301", exact: true });
const forms = (page: Page) => page.getByTestId("admin-case-forms");
const accept = (page: Page) => forms(page).getByRole("button", { name: "Принять решение", exact: true });
async function open(page: Page) { await page.getByRole("button", { name: "Открыть обращение #301", exact: true }).click(); await expect(drawer(page).getByTestId("order-case-card")).toBeVisible(); }
async function fill(page: Page, outcome: OrderCaseResolutionOutcome = "REJECTED") {
  await forms(page).getByRole("radio", { name: labels[outcome], exact: true }).check();
  await forms(page).getByRole("textbox", { name: /^Обоснование решения\s*\*?$/ }).fill(comment);
}
async function setup(page: Page, baseURL?: string, kind: OrderCaseKind = "CANCELLATION_REQUEST", previous: OrderStatus = "AWAITING_PAYMENT", version = 1, prepare?: () => Promise<void>) {
  const state = await setupAdmin(page, baseURL); state.cases = [adminCaseFixture(301, kind, previous)]; state.cases[0].orderCase!.version = version; state.orders[0].actualStatus = state.cases[0].orderStatus!;
  await prepare?.();
  await page.goto("/admin/order-cases"); await open(page); return state;
}
async function close(page: Page, dirty = false) {
  if (dirty) page.once("dialog", dialog => dialog.accept());
  await drawer(page).getByRole("button", { name: "Закрыть обращение" }).click(); await expect(drawer(page)).toBeHidden();
}

test("F08-D opens all three private image groups and restores focus on Escape", async ({ page, baseURL }) => {
  const state = await setupAdmin(page, baseURL);
  state.cases[0].orderImages = [77, 78, 78];
  state.cases[0].caseImages = [77, 79, 80, 79];
  const reads: string[][] = [];
  await page.route("http://127.0.0.1:9/images?**", route => {
    expect(route.request().headers().authorization).toBe("Bearer admin-test-session");
    const ids = new URL(route.request().url()).searchParams.getAll("ids");
    reads.push(ids);
    return fulfillJson(route, ids.map(id => ({ fileName: `file-${id}.png`, contentType: "image/png", imageData: png })));
  });
  await page.goto("/admin/order-cases");
  await open(page);

  for (const [label, number, id] of [
    ["Подтверждение оплаты", 1, 77],
    ["Доказательства обращения", 2, 80],
    ["Файлы заказа", 1, 78],
  ] as const) {
    if (label === "Файлы заказа") await drawer(page).getByRole("button", { name: "Дополнительные вложения" }).click();
    const preview = drawer(page).getByRole("button", { name: `Открыть изображение ${number} — ${label}` });
    await expect(preview.getByRole("img", { name: `file-${id}.png` })).toBeVisible();
    const source = await preview.getByRole("img", { name: `file-${id}.png` }).getAttribute("src");
    await expect(preview).toBeEnabled();
    await preview.press("Enter");
    const viewer = page.getByRole("dialog", { name: `Полноэкранный просмотр — ${label}` });
    await expect(viewer.getByRole("img", { name: `${label} ${number}` })).toHaveAttribute("src", source!);
    await page.keyboard.press("Escape");
    await expect(viewer).toHaveCount(0);
    await expect(drawer(page)).toBeVisible();
    await expect(preview).toBeFocused();
  }
  expect(reads).toEqual(expect.arrayContaining([["77"], ["78"], ["79", "80"]]));
  expect(reads).toHaveLength(3);
});

test("C01-A ADMIN agent case classifies historical returned and accepted proofs", async ({ page, baseURL }) => {
  const state = await setupAdmin(page, baseURL);
  state.cases[0].orderImages = [77, 78, 80];
  state.cases[0].caseImages = [78, 79];
  state.reviewHistory[201] = [
    { id: 1, actor_id: 10, kind: "PAYMENT_SUBMITTED", payload: '{"expectedVersion":0,"imageId":78}' },
    { id: 2, actor_id: 2, kind: "PAYMENT_RETURNED", payload: '{"request":{"expectedVersion":1,"reason":"Нечёткий чек"},"imageId":78,"confirmedPaidAmount":"0.00"}' },
    { id: 3, actor_id: 10, kind: "PAYMENT_SUBMITTED", payload: '{"expectedVersion":2,"imageId":77}' },
    { id: 4, actor_id: 2, kind: "PAYMENT_APPROVED", payload: '{"request":{"expectedVersion":3},"imageId":77,"confirmedPaidAmount":"8000.00"}' },
  ];
  await page.goto("/admin/order-cases");
  await open(page);
  await expect(drawer(page).getByText(/Чек возвращён · версия 1.*Нечёткий чек/)).toBeVisible();
  await expect(drawer(page).getByText(/Чек принят · версия 3/)).toBeVisible();
  await expect(drawer(page).getByRole("button", { name: /Открыть изображение 1 — Подтверждение оплаты/ })).toHaveCount(2);
  expect(state.reads.filter(path => path.startsWith("/images?"))).toEqual(expect.arrayContaining(["/images?ids=77", "/images?ids=78", "/images?ids=80", "/images?ids=79"]));
  expect(state.reads.filter(path => path.includes("terms-history"))).toEqual(["/admin/actions/agents/2/orders/201/terms-history"]);
  expect(state.writes).toEqual([]);
});

test("C01-A ADMIN normal seller history failure retains known evidence and offers retry", async ({ page, baseURL }) => {
  const state = await setupAdmin(page, baseURL);
  state.cases[0].sellerId = 18;
  let historyReads = 0;
  await page.route("**/admin/actions/agents/18/orders/201/terms-history", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    historyReads++;
    return fulfillJson(route, { code: "PARTICIPANT_NOT_FOUND" }, 404);
  });
  await page.goto("/admin/order-cases");
  await open(page);
  const caseDrawer = drawer(page);
  await expect(caseDrawer.getByText(/История платёжных доказательств недоступна/)).toBeVisible();
  await expect(caseDrawer.getByRole("button", { name: "Открыть изображение 1 — Подтверждение оплаты" })).toBeVisible();
  await expect(caseDrawer.getByText(/Чек возвращён · версия|Чек принят · версия/)).toHaveCount(0);
  await caseDrawer.getByRole("button", { name: "Повторить", exact: true }).click();
  await expect.poll(() => historyReads).toBe(2);
  expect(state.writes).toEqual([]);
});

test("F08-D does not open corrupt or inaccessible evidence", async ({ page, baseURL }) => {
  await setupAdmin(page, baseURL);
  await page.route("http://127.0.0.1:9/images?**", route => {
    const id = new URL(route.request().url()).searchParams.get("ids");
    if (id === "78") return fulfillJson(route, { message: "Нет доступа к файлу" }, 403);
    if (id === "79") return fulfillJson(route, [{ fileName: "broken.png", contentType: "image/png", imageData: "broken" }]);
    return route.fallback();
  });
  await page.goto("/admin/order-cases");
  await open(page);
  await expect(drawer(page).getByText("Изображение недоступно", { exact: true })).toBeVisible();
  await expect(drawer(page).getByRole("button", { name: "Открыть изображение 1 — Доказательства обращения" })).toBeDisabled();
  await expect(drawer(page).getByRole("button", { name: "Открыть изображение 1 — Файлы заказа" })).toHaveCount(0);
  await expect(page.getByTestId("fullscreen-image-stage")).toHaveCount(0);
});

for (const accessChange of ["unverified", "revoked", "logout"] as const) {
  test(`F08-D removes an open private image when ADMIN access is ${accessChange}`, async ({ page, baseURL }) => {
    const state = await setup(page, baseURL);
    const label = "Подтверждение оплаты";
    await drawer(page).getByRole("button", { name: `Открыть изображение 1 — ${label}` }).click();
    await expect(page.getByRole("dialog", { name: `Полноэкранный просмотр — ${label}` })).toBeVisible();
    if (accessChange === "revoked") state.role = "USER";
    else state.profileStatus = accessChange === "logout" ? 401 : 500;
    await page.clock.setFixedTime(new Date(await page.evaluate(() => Date.now()) + 180_000));
    await page.evaluate(() => { window.dispatchEvent(new Event("offline")); window.dispatchEvent(new Event("online")); });
    if (accessChange === "revoked") await expect(page.getByText("Доступ разрешён только администратору.")).toBeVisible();
    else if (accessChange === "logout") await expect(page).toHaveURL(/auth\/login/);
    else await expect(page.getByText("Не удалось проверить доступ", { exact: true })).toBeVisible();
    await expect(page.getByTestId("fullscreen-image-stage")).toHaveCount(0);
    await expect(page.locator("img[alt='payment.png']")).toHaveCount(0);
  });
}

for (const method of ["POST", "PUT"] as const) test(`F08-A ${method}: неполные детали при прямом submit требуют новой ручной отправки`, async ({ page, baseURL }) => {
  const state = await setup(page, baseURL, "CANCELLATION_REQUEST", "AWAITING_PAYMENT", 0);
  await fill(page);
  await forms(page).getByLabel("Telegram-ссылка").fill("https://t.me/review");
  const detail = state.cases[0].orderCase!;
  detail.version = 0;
  detail.resolvedBy = null;
  state.cases[0].paymentProofImageId = null;
  const form = forms(page).getByRole("form", { name: method === "POST" ? "Решение обращения" : "Ссылка обсуждения" });
  const button = method === "POST" ? accept(page) : forms(page).getByRole("button", { name: "Сохранить ссылку обсуждения" });
  for (const field of ["orderId", "version"] as const) {
    for (const value of [null, undefined]) {
      const original = detail[field];
      if (value === undefined) delete detail[field];
      else detail[field] = value;
      await form.evaluate(el => (el as HTMLFormElement).requestSubmit());
      const retry = drawer(page).getByRole("button", { name: "Повторить", exact: true });
      await expect(retry).toBeVisible();
      await expect(button).toBeDisabled();
      detail[field] = original;
      await form.evaluate(el => (el as HTMLFormElement).requestSubmit());
      await retry.click();
      await expect(button).toBeEnabled();
      expect(state.writes).toHaveLength(0);
    }
  }
  for (const identity of ['"id":302', '"id":301.0000000000000001']) {
    await page.route("**/admin/actions/order-cases/301", route => route.fulfill({
      contentType: "application/json", headers: { "Access-Control-Allow-Origin": "*" },
      body: JSON.stringify(state.cases[0]).replace('"id":301', identity),
    }), { times: 1 });
    await form.evaluate(el => (el as HTMLFormElement).requestSubmit());
    await drawer(page).getByRole("button", { name: "Повторить", exact: true }).click();
    await expect(button).toBeEnabled();
    expect(state.writes).toHaveLength(0);
  }
  await button.click();
  await expect(forms(page).getByRole("status")).toContainText("Данные обращения изменились");
  expect(state.writes).toHaveLength(0);
  await button.click();
  await expect(forms(page).getByRole("status")).toContainText("Результат операции подтверждён");
  expect(state.writes.map(write => write.method)).toEqual([method]);
});

test("F08-A: повреждённая позиция 40 сохраняет пагинацию и не оставляет строку #40 после обновления", async ({ page, baseURL }) => {
  await setupAdmin(page, baseURL);
  const warnings: string[] = [], offsets: string[] = [];
  page.on("console", line => { if (/same key|duplicate key/i.test(line.text())) warnings.push(line.text()); });
  let shorter = false;
  await page.route("**/admin/actions/order-cases?*", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    const params = new URL(route.request().url()).searchParams;
    expect(params.get("limit")).toBe("50");
    const offset = params.get("offset")!;
    offsets.push(offset);
    const ids = shorter || offset === "50" ? ["85"] : Array.from({ length: 50 }, (_, index) => index === 40 ? "10.0000000000000001" : String(50 - index));
    return route.fulfill({ contentType: "application/json", headers: { "Access-Control-Allow-Origin": "*" }, body: "[" + ids.map(id => `{"caseId":${id},"orderId":17}`).join(",") + "]" });
  });
  await page.goto("/admin/order-cases");
  const entries = page.getByRole("button", { name: /Открыть обращение #/ });
  await expect(entries).toHaveCount(50);
  await expect(entries.nth(40)).toBeDisabled();
  await expect(page.getByRole("button", { name: "Открыть обращение #40", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "Далее", exact: true }).click();
  await expect(entries).toHaveCount(1);
  expect(offsets).toContain("50");
  await page.getByRole("button", { name: "Назад", exact: true }).click();
  await expect(entries).toHaveCount(50);
  shorter = true;
  await page.getByRole("button", { name: "Обновить", exact: true }).click();
  await expect(entries).toHaveCount(1);
  await expect(entries).toHaveAccessibleName("Открыть обращение #85");
  expect(warnings).toEqual([]);
});

for (const scenario of [
  { kind: "CANCELLATION_REQUEST", previous: "AWAITING_PAYMENT", outcome: "CANCELLED", status: "CANCELLED" },
  { kind: "CANCELLATION_REQUEST", previous: "AWAITING_PAYMENT", outcome: "REJECTED", status: "AWAITING_PAYMENT" },
  { kind: "DISPUTE", previous: "ASSEMBLING", outcome: "BUYER", status: "FAILED" },
  { kind: "DISPUTE", previous: "ON_THE_WAY", outcome: "SELLER", status: "COMPLETED" },
  { kind: "PAYMENT_APPEAL", previous: "CANCELLED", outcome: "BUYER", status: "CANCELLED" },
  { kind: "PAYMENT_APPEAL", previous: "CANCELLED", outcome: "SELLER", status: "CANCELLED" },
] as const) test(`complete ${scenario.kind}/${scenario.outcome}: private POST, server result, both queues and order status`, async ({ page, baseURL }) => {
  const requests: string[] = []; page.on("request", request => { if (request.method() === "POST" && new URL(request.url()).pathname === "/admin/actions/order-cases/301/resolve") requests.push(request.headers().authorization ?? ""); });
  const state = await setup(page, baseURL, scenario.kind, scenario.previous);
  await expect(drawer(page).getByTestId("admin-case-linked-order")).toContainText("Покупатель #10");
  await expect(drawer(page).getByTestId("admin-case-linked-order")).toContainText("Продавец #2");
  await expect(drawer(page)).toContainText(/Стоимость товаров за вычетом предусмотренной предоплаты.*6.*000/); await expect(drawer(page)).toContainText("$");
  await expect(drawer(page).getByRole("button", { name: "Дополнительные вложения" })).toHaveAttribute("aria-expanded", "false");
  await drawer(page).getByRole("button", { name: "Дополнительные вложения" }).click();
  await expect(drawer(page).getByRole("img")).toHaveCount(3);
  await fill(page, scenario.outcome); await accept(page).click();
  await expect(forms(page).getByRole("status")).toContainText("Результат операции подтверждён");
  expect(state.writes).toHaveLength(1); expect(state.writes[0]).toMatchObject({ method: "POST", path: "/admin/actions/order-cases/301/resolve", body: null });
  expect([...new URLSearchParams(state.writes[0].search)]).toEqual([["outcome", scenario.outcome], ["comment", comment]]);
  expect(requests).toEqual(["Bearer admin-test-session"]); expect(state.cases[0].orderStatus).toBe(scenario.status);
  await expect(accept(page)).toHaveCount(0); await close(page);
  await page.getByRole("tab", { name: "Завершённые" }).click(); await expect(page).toHaveURL(/state=RESOLVED/);
  await expect(page.getByRole("button", { name: "Открыть обращение #301" })).toBeVisible(); await open(page);
  await expect(drawer(page).getByTestId("admin-case-result")).toContainText(`Обоснование решения: ${comment}`);
  expect(state.writes).toHaveLength(1);
});

test("blank comment and invalid Telegram URLs never write; saved URL allows continued review and preserves decision draft", async ({ page, baseURL }) => {
  const state = await setup(page, baseURL);
  await expect(accept(page)).toBeDisabled();
  await forms(page).getByRole("radio", { name: "Отклонить запрос отмены" }).check();
  await forms(page).getByLabel("Обоснование решения").fill("   ");
  await expect(accept(page)).toBeDisabled();
  await forms(page).getByRole("form", { name: "Решение обращения" }).evaluate(el => (el as HTMLFormElement).requestSubmit());
  await expect(forms(page).getByText("Напишите непустой комментарий решения")).toBeVisible(); expect(state.writes).toHaveLength(0);
  for (const url of ["http://t.me/a", "https://t.me.evil.test/a", "https://user@t.me/a", "https://example.test/a"]) {
    await forms(page).getByLabel("Telegram-ссылка").fill(url); await forms(page).getByRole("button", { name: "Сохранить ссылку обсуждения" }).click();
    await expect(forms(page).getByText("Укажите HTTPS-ссылку t.me или telegram.me")).toBeVisible(); expect(state.writes).toHaveLength(0);
  }
  await fill(page); await forms(page).getByLabel("Telegram-ссылка").fill("https://telegram.me/review?x=1&y=2");
  await forms(page).getByRole("button", { name: "Сохранить ссылку обсуждения" }).click();
  await expect(forms(page).getByRole("status")).toContainText("Результат операции подтверждён");
  expect(state.writes[0].method).toBe("PUT"); expect(new URLSearchParams(state.writes[0].search).get("url")).toBe("https://telegram.me/review?x=1&y=2");
  await expect(drawer(page).getByRole("link", { name: "Обсуждение в Telegram" })).toHaveAttribute("href", "https://telegram.me/review?x=1&y=2");
  await forms(page).getByRole("button", { name: "Продолжить рассмотрение" }).click();
  await expect(forms(page).getByLabel("Обоснование решения")).toHaveValue(comment);
  const [resolution] = await Promise.all([
    page.waitForResponse(response => response.request().method() === "POST" &&
      new URL(response.url()).pathname === "/admin/actions/order-cases/301/resolve"),
    accept(page).click(),
  ]);
  expect(resolution.ok()).toBe(true);
  const card = drawer(page).getByTestId("admin-case-result");
  await expect(drawer(page).getByText("Завершено", { exact: true })).toBeVisible();
  await expect(card).toContainText(`Обоснование решения: ${comment}`);
  await expect(forms(page).getByRole("status")).toContainText("Результат операции подтверждён");
  await expect(forms(page).getByRole("button", { name: "Проверить результат операции", exact: true })).toHaveCount(0);
  expect(state.writes.map(write => write.method)).toEqual(["PUT", "POST"]);
  expect(state.writes[1]).toMatchObject({ path: "/admin/actions/order-cases/301/resolve", body: null });
  expect([...new URLSearchParams(state.writes[1].search)]).toEqual([["outcome", "REJECTED"], ["comment", comment]]);
  expect(state.cases[0].orderCase).toMatchObject({ state: "RESOLVED", outcome: "REJECTED", resolutionComment: comment });
});

for (const mode of ["unknown kind", "LEGACY", "RESOLVED", "dispute history"] as const) test(`forbidden outcomes: ${mode}`, async ({ page, baseURL }) => {
  const state = await setupAdmin(page, baseURL); state.cases = [adminCaseFixture(301, "DISPUTE", "ASSEMBLING")];
  if (mode === "unknown kind") state.cases[0].orderCase!.kind = "FUTURE";
  if (mode === "LEGACY") state.cases[0].orderCase!.outcome = "LEGACY";
  if (mode === "RESOLVED") state.cases[0].orderCase!.state = "RESOLVED";
  await page.goto(`/admin/order-cases?state=${mode === "RESOLVED" ? "RESOLVED" : "OPEN"}`); await open(page);
  if (mode === "dispute history") {
    await expect(forms(page).getByRole("radio", { name: "В пользу продавца", exact: true })).toHaveCount(0);
    await expect(forms(page).getByRole("radio", { name: "В пользу покупателя", exact: true })).toBeVisible();
    await expect(forms(page).getByRole("radio", { name: "В пользу покупателя", exact: true })).not.toBeChecked();
  } else if (mode === "unknown kind") { await expect(accept(page)).toBeDisabled(); await accept(page).dispatchEvent("click"); }
  else { await expect(accept(page)).toHaveCount(0); await expect(forms(page).getByRole("form", { name: "Решение обращения" })).toHaveCount(0); }
  expect(state.writes).toHaveLength(0);
});

test("queue covers normal and bot orders, uses exact pagination/filter URL and permits return from an empty page", async ({ page, baseURL }) => {
  const state = await setupAdmin(page, baseURL);
  state.cases = Array.from({ length: 51 }, (_, index) => ({ ...adminCaseFixture(301 + index), sellerId: index % 2 ? 999 : 2 }));
  await page.goto("/admin/order-cases?state=OPEN&page=0");
  await expect(page.getByRole("button", { name: /Открыть обращение #/ })).toHaveCount(50);
  await page.getByRole("button", { name: "Далее", exact: true }).click(); await expect(page).toHaveURL(/page=1/);
  await expect(page.getByRole("button", { name: /Открыть обращение #/ })).toHaveCount(1); await expect(page.getByRole("button", { name: "Далее", exact: true })).toBeDisabled();
  expect(state.reads).toContain("/admin/actions/order-cases?state=OPEN&limit=50&offset=50");
  await page.goto("/admin/order-cases?state=OPEN&page=2"); await expect(page.getByText("На этой странице обращений нет. Вернитесь на предыдущую.")).toBeVisible();
  await page.getByRole("button", { name: "Назад", exact: true }).click(); await expect(page).toHaveURL(/page=1/);
  await page.getByRole("tab", { name: "Завершённые" }).click(); await expect(page).toHaveURL(/page=0/); await expect(page.getByText("Обращений в этой выборке нет.")).toBeVisible();
  expect(state.reads.filter(path => path.startsWith("/admin/actions/agents"))).toEqual([]);
});

for (const mode of ["lost applied", "lost not applied", "accepted GET failure", "lost GET failure"] as const) test(`${mode}: immutable attempt survives close/remount and negative GET never authorizes replay`, async ({ page, baseURL }) => {
  const state = await setup(page, baseURL); state.caseAbort = mode.startsWith("lost"); state.caseApplyBeforeAbort = mode !== "lost not applied"; state.failCaseReadAfterWrite = mode.endsWith("GET failure");
  await fill(page); await accept(page).click();
  await expect(forms(page).getByRole("status")).toContainText(mode === "lost applied" ? "Результат операции подтверждён" : mode === "lost not applied" ? "Результат пока не подтверждён" : "Не удалось обновить");
  const confirmed = mode === "lost applied"; await close(page, !confirmed);
  if (mode !== "lost not applied") await page.getByRole("tab", { name: "Завершённые" }).click();
  await open(page);
  if (confirmed) {
    await expect(drawer(page).getByTestId("admin-case-result")).toContainText(comment);
    await expect(accept(page)).toHaveCount(0);
  } else {
    await expect(forms(page).getByLabel("Обоснование решения")).toHaveValue(comment); await expect(accept(page)).toBeDisabled(); await accept(page).dispatchEvent("click");
  }
  expect(state.writes).toHaveLength(1);
  if (!confirmed) {
    state.caseReadStatus = 200;
    await forms(page).getByRole("button", { name: "Проверить результат операции" }).click();
    if (mode === "lost not applied") {
      await expect(forms(page).getByRole("status")).toContainText("Результат пока не подтверждён");
      state.cases[0].orderCase = { ...state.cases[0].orderCase, state: "RESOLVED", outcome: "REJECTED", version: 2, resolvedBy: 1, resolutionComment: comment };
      await forms(page).getByRole("button", { name: "Проверить результат операции" }).click();
    }
    await expect(forms(page).getByRole("status")).toContainText("Результат операции подтверждён");
  }
  expect(state.writes).toHaveLength(1);
});

test("pending resolve blocks duplicate POST, competing PUT, Escape and close", async ({ page, baseURL }) => {
  const state = await setup(page, baseURL); let release!: () => void; state.caseGate = new Promise<void>(resolve => { release = resolve; });
  await fill(page); await accept(page).click();
  try {
    await expect.poll(() => state.writes.length).toBe(1);
    await forms(page).getByRole("button", { name: "Обработка обращения…" }).dispatchEvent("click");
    await forms(page).getByRole("button", { name: "Сохранить ссылку обсуждения" }).dispatchEvent("click");
    await expect(drawer(page).getByRole("button", { name: "Закрыть обращение" })).toBeDisabled(); await page.keyboard.press("Escape");
    await expect(drawer(page)).toBeVisible(); expect(state.writes).toHaveLength(1);
  } finally { release(); }
  await expect(forms(page).getByRole("status")).toContainText("Результат операции подтверждён");
});

for (const code of ["ORDER_CASE_ALREADY_RESOLVED", "ORDER_CASE_INVALID_TRANSITION", "ORDER_CASE_INVALID_OUTCOME"] as const) test(`${code}: control GET and server decision preserve rejected input`, async ({ page, baseURL }) => {
  const state = await setup(page, baseURL); state.caseWriteStatus = code === "ORDER_CASE_ALREADY_RESOLVED" ? 409 : 400; state.caseWriteCode = code;
  if (code === "ORDER_CASE_ALREADY_RESOLVED") state.caseCompeting = { ...state.cases[0], orderCase: { ...state.cases[0].orderCase, state: "RESOLVED", outcome: "REJECTED", version: 2, resolutionComment: "Решение другого администратора", resolvedBy: 9 } };
  await fill(page); await accept(page).click();
  await expect(forms(page).getByRole("status")).toContainText(code === "ORDER_CASE_ALREADY_RESOLVED" ? "другой ADMIN #9" : code === "ORDER_CASE_INVALID_TRANSITION" ? "Состояние или версия" : "Этот исход недопустим");
  await expect(forms(page).getByLabel("Обоснование решения")).toHaveValue(comment); expect(state.writes).toHaveLength(1);
  if (code === "ORDER_CASE_ALREADY_RESOLVED") { await expect(drawer(page).getByTestId("admin-case-result")).toContainText("Решение другого администратора"); await expect(accept(page)).toBeDisabled(); }
  else { state.caseWriteStatus = 200; await expect(accept(page)).toBeEnabled(); await accept(page).click(); await expect(forms(page).getByRole("status")).toContainText("Результат операции подтверждён"); }
});

test("fresh detail prevents a stale decision when another admin resolves before submit", async ({ page, baseURL }) => {
  const state = await setup(page, baseURL); await fill(page);
  state.cases[0].orderCase = { ...state.cases[0].orderCase, state: "RESOLVED", outcome: "CANCELLED", version: 2, resolutionComment: "Решено ранее" };
  await accept(page).click(); await expect(forms(page).getByRole("status")).toContainText("Обращение изменилось"); expect(state.writes).toHaveLength(0);
  await expect(forms(page).getByLabel("Обоснование решения")).toHaveValue(comment); await expect(accept(page)).toBeDisabled();
});

test("Telegram ALREADY_RESOLVED shows the competing decision and retains the unsaved URL", async ({ page, baseURL }) => {
  const state = await setup(page, baseURL); state.caseWriteStatus = 409; state.caseWriteCode = "ORDER_CASE_ALREADY_RESOLVED";
  state.caseCompeting = { ...state.cases[0], orderCase: { ...state.cases[0].orderCase, state: "RESOLVED", version: 2, resolvedBy: 9, outcome: "REJECTED", resolutionComment: "Конкурентное решение" } };
  await forms(page).getByLabel("Telegram-ссылка").fill("https://t.me/unsaved"); await forms(page).getByRole("button", { name: "Сохранить ссылку обсуждения" }).click();
  await expect(forms(page).getByRole("status")).toContainText("другой ADMIN #9");
  await expect(forms(page).getByLabel("Telegram-ссылка")).toHaveValue("https://t.me/unsaved");
  await expect(drawer(page).getByTestId("admin-case-result")).toContainText("Конкурентное решение"); expect(state.writes).toHaveLength(1);
});

test("lost Telegram PUT stays locked through remount until the exact saved URL is read", async ({ page, baseURL }) => {
  const state = await setup(page, baseURL); state.caseAbort = true;
  await forms(page).getByLabel("Telegram-ссылка").fill("https://t.me/recovery"); await forms(page).getByRole("button", { name: "Сохранить ссылку обсуждения" }).click();
  await expect(forms(page).getByRole("status")).toContainText("Результат пока не подтверждён"); await close(page, true); await open(page);
  await expect(forms(page).getByLabel("Telegram-ссылка")).toHaveValue("https://t.me/recovery"); await expect(accept(page)).toBeDisabled();
  state.cases[0].orderCase!.telegramUrl = "https://t.me/different"; await forms(page).getByRole("button", { name: "Проверить результат операции" }).click();
  await expect(forms(page).getByRole("status")).toContainText("Результат пока не подтверждён");
  state.cases[0].orderCase!.telegramUrl = "https://t.me/recovery"; await forms(page).getByRole("button", { name: "Проверить результат операции" }).click();
  await expect(forms(page).getByRole("status")).toContainText("Результат операции подтверждён"); expect(state.writes).toHaveLength(1);
});

test("concurrent Telegram edit requires explicit review and untouched field follows a newer GET without overwriting a dirty draft", async ({ page, baseURL }) => {
  const state = await setup(page, baseURL);
  await forms(page).getByLabel("Telegram-ссылка").fill("https://t.me/draft"); state.cases[0].orderCase!.telegramUrl = "https://t.me/newer";
  await forms(page).getByRole("button", { name: "Сохранить ссылку обсуждения" }).click();
  await expect(forms(page).getByRole("status")).toContainText("Сохранённая ссылка изменилась");
  await expect(forms(page).getByLabel("Telegram-ссылка")).toHaveValue("https://t.me/draft"); expect(state.writes).toHaveLength(0);
  await expect(drawer(page).getByRole("link", { name: "Обсуждение в Telegram" })).toHaveAttribute("href", "https://t.me/newer");
  await forms(page).getByRole("button", { name: "Сохранить ссылку обсуждения" }).click();
  await expect(forms(page).getByRole("status")).toContainText("Результат операции подтверждён");
  await forms(page).getByRole("button", { name: "Продолжить рассмотрение" }).click();
  state.cases[0].orderCase!.telegramUrl = "https://t.me/latest";
  const reads = state.reads.filter(path => path === "/admin/actions/order-cases/301").length;
  await page.clock.setFixedTime(new Date(await page.evaluate(() => Date.now()) + 180_000));
  await page.evaluate(() => {
    window.dispatchEvent(new Event("offline")); window.dispatchEvent(new Event("online"));
  });
  await expect.poll(() => state.reads.filter(path => path === "/admin/actions/order-cases/301").length).toBeGreaterThan(reads);
  await expect(forms(page).getByLabel("Telegram-ссылка")).toHaveValue("https://t.me/latest");
  await expect(forms(page).getByRole("button", { name: "Сохранить ссылку обсуждения" })).toBeDisabled(); expect(state.writes).toHaveLength(1);
});

test("queue/detail errors recover without fake empty/success; missing currency and CREATE remain explicit", async ({ page, baseURL }) => {
  const state = await setupAdmin(page, baseURL); state.caseListStatus = 500;
  await page.goto("/admin/order-cases"); await expect(page.getByRole("button", { name: "Повторить" })).toBeVisible(); await expect(page.getByText("Открытых обращений нет")).toHaveCount(0);
  state.caseListStatus = 200; await page.getByRole("button", { name: "Повторить" }).click();
  state.caseReadStatus = 403; await page.getByRole("button", { name: "Открыть обращение #301" }).click();
  await expect(drawer(page).getByRole("button", { name: "Повторить" })).toBeVisible(); await expect(accept(page)).toHaveCount(0);
  await expect(drawer(page).getByText("Ссылка на обсуждение не указана в доступных данных")).toHaveCount(0);
  state.caseReadStatus = 200; state.cases[0].currency = "CREATE"; await drawer(page).getByRole("button", { name: "Повторить" }).click();
  await expect(drawer(page)).toContainText("6000 (техническая валюта CREATE)"); await close(page);
  state.cases[0].currency = undefined; await open(page); await expect(drawer(page)).toContainText("6000 (валюта не указана)");
});

test("ADMIN is checked before queue requests and again before mutation; guest, buyer and revoked role cannot write", async ({ page, baseURL }) => {
  await page.goto("/admin/order-cases"); await expect(page).toHaveURL(/auth\/login/);
  const state = await setupAdmin(page, baseURL, "USER"); state.cases = [adminCaseFixture(301, "CANCELLATION_REQUEST", "AWAITING_PAYMENT")]; await page.goto("/admin/order-cases");
  await expect(page.getByText("Доступ разрешён только администратору.")).toBeVisible(); expect(state.reads.filter(path => path.startsWith("/admin/"))).toEqual([]);
  state.role = "ADMIN"; await page.goto("/admin/order-cases"); await open(page); await fill(page); state.role = "USER";
  await accept(page).click(); await expect(page.getByText("Доступ разрешён только администратору.")).toBeVisible(); expect(state.writes).toHaveLength(0);
});

test("background access failure freezes retained portal, preserves input and recovers through ADMIN retry", async ({ page, baseURL }) => {
  const state = await setup(page, baseURL); await fill(page); state.profileStatus = 500;
  await page.clock.setFixedTime(new Date(await page.evaluate(() => Date.now()) + 180_000));
  await page.evaluate(() => { window.dispatchEvent(new Event("offline")); window.dispatchEvent(new Event("online")); });
  await expect(page.getByText("Не удалось проверить доступ", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Принять решение", includeHidden: true }).dispatchEvent("click"); expect(state.writes).toHaveLength(0);
  state.profileStatus = 200; await page.getByRole("button", { name: "Повторить", exact: true }).click();
  await expect(page.getByText("Не удалось проверить доступ", { exact: true })).toHaveCount(0);
  await expect(forms(page).getByLabel("Обоснование решения")).toHaveValue(comment); await accept(page).click();
  await expect(forms(page).getByRole("status")).toContainText("Результат операции подтверждён");
});

for (const phase of ["preflight", "POST"] as const) test(`real unmount during ${phase} retains the operation and never sends a replacement POST`, async ({ page, baseURL }) => {
  const state = await setup(page, baseURL); await fill(page);
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
  if (phase === "POST") state.caseGate = gate; else state.caseReadGate = gate;
  const reads = state.reads.length; await accept(page).click();
  const reconnect = async () => {
    await page.clock.setFixedTime(new Date(await page.evaluate(() => Date.now()) + 180_000));
    await page.evaluate(() => { window.dispatchEvent(new Event("offline")); window.dispatchEvent(new Event("online")); });
  };
  try {
    if (phase === "POST") await expect.poll(() => state.writes.length).toBe(1);
    else await expect.poll(() => state.reads.slice(reads).filter(path => path === "/admin/actions/order-cases/301").length).toBeGreaterThan(0);
    state.role = "USER"; await reconnect(); await expect(page.getByText("Доступ разрешён только администратору.")).toBeVisible();
    await expect(page.getByTestId("admin-case-forms")).toHaveCount(0);
  } finally { release(); state.caseReadGate = Promise.resolve(); }
  state.role = "ADMIN"; await reconnect(); await expect(drawer(page)).toBeVisible();
  await expect(forms(page).getByLabel("Обоснование решения")).toHaveValue(comment);
  if (phase === "POST") {
    await forms(page).getByRole("button", { name: "Проверить результат операции" }).click();
    await expect(forms(page).getByRole("status")).toContainText("Результат операции подтверждён");
  }
  expect(state.writes).toHaveLength(phase === "POST" ? 1 : 0);
});

for (const width of [393, 1280]) test(`Drawer keyboard, dirty navigation, selected URL and private drafts at ${width}px`, async ({ page, baseURL }) => {
  await page.setViewportSize({ width, height: 850 }); const state = await setup(page, baseURL); await fill(page);
  const before = page.url(); page.once("dialog", dialog => dialog.dismiss()); await drawer(page).getByRole("button", { name: "Закрыть обращение" }).click();
  await expect(drawer(page)).toBeVisible(); expect(page.url()).toBe(before);
  await expectNoOverflow(page); expect(await drawer(page).evaluate(node => node.getBoundingClientRect().width)).toBeLessThanOrEqual(width);
  const storage = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage, history.state])); expect(storage).not.toContain(comment);
  await close(page, true); await expect(page).not.toHaveURL(/case=/);
  const button = page.getByRole("button", { name: "Открыть обращение #301" }); await button.focus(); await page.keyboard.press("Enter");
  await expect(drawer(page)).toBeVisible(); await expect(forms(page).getByLabel("Обоснование решения")).toHaveValue(comment);
  await close(page, true); expect(state.writes).toHaveLength(0);
});

for (const command of ["resolve", "telegram-url"] as const) test(`F08-A ${command}: один запрос при refresh и reconnect`, async ({ page, baseURL }) => {
  const session = createRefreshSession(page, baseURL!);
  await setup(page, baseURL, undefined, undefined, undefined, session.prepare);
  if (command === "resolve") await fill(page);
  else await forms(page).getByLabel("Telegram-ссылка").fill("https://t.me/discuss");
  const button = command === "resolve" ? accept(page) : forms(page).getByRole("button", { name: "Сохранить ссылку обсуждения" });
  await checkCaseRefresh(page, session, `**/order-cases/301/${command}?*`, command === "resolve" ? "POST" : "PUT", () => button.click());
  await expect(drawer(page)).toBeVisible();
  if (command === "resolve") await expect(forms(page).getByLabel("Обоснование решения")).toHaveValue(comment);
  else await expect(forms(page).getByLabel("Telegram-ссылка")).toHaveValue("https://t.me/discuss");
});

for (const method of ["POST", "PUT"] as const) test(`F08-B ADMIN ${method}: HTTP 418 оставляет только GET даже после неудачной сверки`, async ({ page, baseURL }) => {
  await page.setViewportSize({ width: method === "POST" ? 393 : 1280, height: 900 });
  const state = await setup(page, baseURL);
  state.caseWriteStatus = 418;
  state.caseWriteCode = "ORDER_CASE_INVALID_TRANSITION";
  if (method === "POST") { await fill(page); await accept(page).click(); }
  else {
    await forms(page).getByLabel("Telegram-ссылка").fill("https://t.me/recheck");
    await forms(page).getByRole("button", { name: "Сохранить ссылку обсуждения" }).click();
  }
  const check = forms(page).getByRole("button", { name: "Проверить результат операции" });
  await expect(check).toBeEnabled();
  state.caseReadStatus = 503;
  await check.click();
  const retry = drawer(page).getByRole("button", { name: "Повторить", exact: true });
  await expect(retry).toBeEnabled();
  state.caseReadStatus = 200;
  await retry.click();
  await expect(check).toBeEnabled();
  await check.click();
  await expect(check).toBeEnabled();
  await forms(page).getByRole("form", { name: method === "POST" ? "Решение обращения" : "Ссылка обсуждения" })
    .evaluate(el => (el as HTMLFormElement).requestSubmit());
  expect(state.writes.map(write => write.method)).toEqual([method]);
});

for (const command of ["resolve", "telegram"] as const) test(`F08-B: ${command} после GC восстанавливает только GET`, async ({ page, baseURL }) => {
  await page.clock.install();
  const state = await setup(page, baseURL);
  state.caseAbort = true;
  const url = "https://t.me/discussion";
  if (command === "resolve") {
    await fill(page);
    await accept(page).click();
  } else {
    await forms(page).getByLabel("Telegram-ссылка").fill(url);
    await forms(page).getByRole("button", { name: "Сохранить ссылку обсуждения" }).click();
  }
  const check = forms(page).getByRole("button", { name: "Проверить результат операции" });
  await expect(check).toBeEnabled();
  await close(page, true);
  await page.clock.fastForward(310_000);
  await open(page);
  await expect(check).toBeEnabled();
  await check.click();
  await expect(check).toBeEnabled();
  await forms(page).getByRole("form", { name: command === "resolve" ? "Решение обращения" : "Ссылка обсуждения" })
    .evaluate(el => (el as HTMLFormElement).requestSubmit());
  const item = state.cases[0].orderCase!;
  if (command === "resolve") Object.assign(item, { state: "RESOLVED", version: 2, outcome: "REJECTED", resolvedBy: 1, resolutionComment: comment });
  else item.telegramUrl = url;
  await check.click();
  await expect(forms(page).getByRole("status")).toContainText("Результат операции подтверждён");
  expect(state.writes.map(write => write.method)).toEqual([command === "resolve" ? "POST" : "PUT"]);
});

test("две вкладки одного ADMIN сохраняют ввод без утверждения об авторе ссылки", async ({ page, context, baseURL }) => {
  const first = await setup(page, baseURL);
  await forms(page).getByLabel("Telegram-ссылка").fill("https://t.me/first");
  const other = await context.newPage();
  const second = await setupAdmin(other, baseURL);
  second.cases = first.cases;
  await other.goto("/admin/order-cases");
  await open(other);
  await forms(other).getByLabel("Telegram-ссылка").fill("https://t.me/second");
  await forms(other).getByRole("button", { name: "Сохранить ссылку обсуждения" }).click();
  await expect(forms(other).getByRole("status")).toContainText("Результат операции подтверждён");
  await forms(page).getByRole("button", { name: "Сохранить ссылку обсуждения" }).click();
  await expect(forms(page).getByRole("status")).toContainText("Сохранённая ссылка изменилась");
  await expect(forms(page).getByLabel("Telegram-ссылка")).toHaveValue("https://t.me/first");
  expect(first.writes).toHaveLength(0);
  expect(second.writes.map(write => write.method)).toEqual(["PUT"]);
});
