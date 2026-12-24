import { expect, test, type Page } from "@playwright/test";
import type { OrderCaseDetail } from "@/entities/order";
import { fulfillJson, openPurchasesAfterLogin, orderFixture, png, recordCancellation, setupMobileAccount } from "./helpers/mobileAccount";
import { orderCalculation } from "./helpers/orderCalculation";
import { createRefreshSession } from "./helpers/caseRefresh";

const reason = "Причина & ? + = / №1";
const dialog = (page: Page) => page.getByRole("dialog");
const button = (page: Page, name: string) => dialog(page).getByRole("button", { name, exact: true });
const openLabel = { direct: "Отменить", request: "Запросить отмену" };
const submitLabel = { direct: "Отменить заказ", request: "Отправить запрос на отмену" };
type Kind = keyof typeof openLabel;
const example = (id: number, state: "OPEN" | "RESOLVED", openedBy = 1): OrderCaseDetail => ({
  orderCase: { id, orderId: 1, kind: "CANCELLATION_REQUEST", state, outcome: state === "RESOLVED" ? "REJECTED" : null, openedBy, openingComment: reason },
  sellerId: 10, buyerId: 1,
});

async function setup(page: Page, baseURL: string | undefined, kind: Kind, status = "AWAITING_PAYMENT_APPROVAL", prepare?: () => Promise<void>) {
  const account = await setupMobileAccount(page, baseURL);
  const order = { ...orderFixture(1, status, 1), paymentProofImageId: 55,
    canCancel: kind === "direct", hasConfirmedPayment: kind === "request",
    calculation: kind === "request" ? orderCalculation() : orderCalculation({ confirmedPaidAmount: "0.00", remainingAmount: "4500.00" }) };
  account.customerOrders = [order];
  const state = { order, cases: [example(10, "RESOLVED")], reads: 0, readStatus: 200, writes: [] as string[],
    response: "accepted", apply: false, failControl: false };
  await page.route("**/order/1/cases", route => {
    if (route.request().method() === "GET") state.reads++;
    return fulfillJson(route, state.cases, state.readStatus);
  });
  for (const path of ["CANCELLED", "cancellation-request?*"]) await page.route("**/order/1/" + path, route => {
    const req = route.request();
    if (req.method() === "OPTIONS") return fulfillJson(route, null);
    expect(req.method()).toBe("POST");
    const url = new URL(req.url());
    state.writes.push(url.pathname);
    if (url.pathname.endsWith("CANCELLED")) {
      expect(req.postDataJSON()).toEqual({ comment: reason });
      expect(url.search).toBe("");
      if (state.apply) recordCancellation(order);
    } else {
      expect([...url.searchParams]).toEqual([["comment", reason]]);
      expect(req.postData()).toBeNull();
      if (state.apply) state.cases.push(example(85, "OPEN"));
    }
    if (state.failControl) state.readStatus = 503;
    if (state.response === "expired") return fulfillJson(route, { code: "TOKEN_INVALID_OR_EXPIRED", message: "Токен истёк" }, 401);
    if (state.response === "conflicting-status") return fulfillJson(route, { status: 400, code: "BAD_REQUEST", message: "Ошибка маршрута" }, 503);
    if (state.response === "lost") return route.abort("connectionfailed");
    if (state.response === "already-open") return fulfillJson(route, { code: "ORDER_CASE_ALREADY_OPEN", message: "Есть открытое обращение" }, 409);
    if (state.response === "refused") return fulfillJson(route, { code: "BAD_REQUEST", message: "Отклонено" }, 400);
    if (state.response === "408" || state.response === "503") return fulfillJson(route, {}, Number(state.response));
    return fulfillJson(route, state.response === "malformed" ? {} : url.pathname.endsWith("CANCELLED") ? 1 : 85);
  });
  await prepare?.();
  await page.goto("/dashboard/purchase");
  await page.getByRole("button", { name: openLabel[kind], exact: true }).first().click();
  await dialog(page).getByLabel("Причина отмены").fill("  " + reason + "  ");
  await expect(button(page, submitLabel[kind])).toBeEnabled();
  return state;
}

const requestExisting = (page: Page) => page.getByRole("button", { name: "Запрос отмены открыт", exact: true }).first();
const submitForm = (page: Page) => dialog(page).locator("form").evaluate(form => (form as HTMLFormElement).requestSubmit());

test("F06: пропавшие OPEN №85 и №86 блокируют запись до решения именно этого обращения", async ({ page, baseURL }) => {
  const state = await setup(page, baseURL, "request", "AWAITING_PAYMENT");
  const competingWrites: string[] = [];
  page.on("request", req => {
    const path = new URL(req.url()).pathname;
    if (["POST", "PUT"].includes(req.method()) && (path.includes("/payments/") || path.includes("/delivery-terms") || path === "/images")) competingWrites.push(path);
  });
  state.apply = true;
  await button(page, submitLabel.request).click();
  await expect(requestExisting(page)).toBeVisible();
  const open = async (label = requestExisting(page)) => {
    const finished = page.waitForResponse(r => r.request().method() === "GET" && r.url().endsWith("/order/1/cases"));
    await label.click();
    await finished;
  };
  const close = async () => { await page.keyboard.press("Escape"); await expect(dialog(page)).toBeHidden(); };
  const noWriteForm = async () => {
    await expect(dialog(page).locator("form")).toHaveCount(0);
    await expect(dialog(page).getByLabel("Причина отмены")).toHaveCount(0);
    await expect(button(page, submitLabel.request)).toHaveCount(0);
  };
  state.cases = [];
  await open();
  await expect(dialog(page).getByRole("heading", { name: "Запрос отмены №85" })).toBeVisible();
  await expect(dialog(page).getByText("Причина: " + reason, { exact: true })).toBeVisible();
  await noWriteForm();
  await close();
  const next = example(86, "OPEN", 10);
  next.orderCase!.openingComment = "Новый запрос продавца";
  next.orderCase!.createdAt = "2026-12-10T12:15:00Z";
  const previous = example(85, "RESOLVED");
  previous.orderCase!.resolvedAt = "2026-12-10T12:00:00Z";
  state.cases = [previous, next];
  await open();
  await expect(dialog(page).getByText("Решение: Запрос отклонён")).toBeVisible();
  await noWriteForm();
  await close();
  await open();
  await expect(dialog(page).getByText("Причина: Новый запрос продавца")).toBeVisible();
  await noWriteForm();
  await close();
  state.cases.pop();
  await open();
  await expect(dialog(page).getByText("Причина: Новый запрос продавца")).toBeVisible();
  await noWriteForm();
  await close();
  await expect(page.getByRole("button", { name: "Подтвердить оплату", exact: true })).toHaveCount(0);
  expect(competingWrites).toEqual([]);
  expect(state.writes).toHaveLength(1);
  const closed: OrderCaseDetail = { ...next, orderCase: { ...next.orderCase, state: "RESOLVED", outcome: "REJECTED" } };
  state.cases.push(closed);
  await open();
  await expect(dialog(page).getByText("Решение: Запрос отклонён")).toBeVisible();
  await noWriteForm();
  await close();
  await open(page.getByRole("button", { name: openLabel.request, exact: true }).first());
  await dialog(page).getByLabel("Причина отмены").fill(reason);
  await expect(button(page, submitLabel.request)).toBeEnabled();
  await close();
  state.cases[1] = next;
  await open(page.getByRole("button", { name: openLabel.request, exact: true }).first());
  await dialog(page).getByLabel("Причина отмены").fill(reason);
  await expect(button(page, submitLabel.request)).toBeEnabled();
  await button(page, submitLabel.request).click();
  await expect(dialog(page).getByText("Для отмены требуется сверка данных заказа.")).toBeVisible();
  expect(state.writes).toHaveLength(1);
  state.cases[1] = closed;
  await dialog(page).getByRole("button", { name: "Обновить данные" }).click();
  await expect(button(page, submitLabel.request)).toBeEnabled();
  state.response = "refused";
  state.apply = false;
  await button(page, submitLabel.request).click();
  await expect.poll(() => state.writes.length).toBe(2);
});

test("F06: после 409 только GET даже при пустой истории или отдельном решённом обращении", async ({ page, baseURL }) => {
  const state = await setup(page, baseURL, "request");
  state.response = "already-open";
  await button(page, submitLabel.request).click();
  await expect(button(page, "Проверить результат")).toBeEnabled();
  for (const [index, cases] of [[], [example(82, "RESOLVED")], [example(86, "OPEN")], [example(86, "RESOLVED")]].entries()) {
    state.cases = cases;
    await button(page, "Проверить результат").click();
    await expect(dialog(page).getByText(/Его номер в ответе отсутствует/)).toBeVisible();
    await expect(button(page, "Проверить результат")).toBeEnabled();
    if (index < 2) await submitForm(page);
    else {
      await expect(dialog(page).locator("form")).toHaveCount(0);
      await expect(button(page, submitLabel.request)).toHaveCount(0);
    }
  }
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeHidden();
  await page.getByRole("button", { name: openLabel.request, exact: true }).first().click();
  await submitForm(page);
  await expect(button(page, "Проверить результат")).toBeEnabled();
  expect(state.writes).toHaveLength(1);
});

test("F06: принятое решение CANCELLED требует согласованного заказа и истории", async ({ page, baseURL }) => {
  const state = await setup(page, baseURL, "request");
  await button(page, submitLabel.request).click();
  await expect(button(page, "Проверить результат")).toBeEnabled();
  const approved = example(85, "RESOLVED");
  approved.orderCase!.outcome = "CANCELLED";
  state.cases.push(approved);
  await button(page, "Проверить результат").click();
  await expect(dialog(page).getByText(/Создание обращения подтверждено/)).toBeVisible();
  const close = button(page, "Закрыть окно отмены заказа");
  await expect(close).toBeEnabled();
  await close.press("Escape");
  await expect(dialog(page)).toBeHidden();
  await page.getByRole("button", { name: "Проверить отмену", exact: true }).first().click();
  await submitForm(page);
  recordCancellation(state.order);
  await button(page, "Проверить результат").click();
  await expect(dialog(page)).toBeHidden();
  expect(state.writes).toHaveLength(1);
});

test("F06: старое CANCELLED при более позднем DISPUTED сохраняет только GET", async ({ page, baseURL }) => {
  const state = await setup(page, baseURL, "direct");
  state.response = "lost";
  await button(page, submitLabel.direct).click();
  await expect(button(page, "Проверить результат")).toBeEnabled();
  recordCancellation(state.order);
  state.order.histories.unshift({ status: "DISPUTED", changedAt: "21.07.2026 10:00:00", comment: null });
  await button(page, "Проверить результат").click();
  await expect(dialog(page).getByText(/Результат отмены не подтверждён/)).toBeVisible();
  await expect(page.getByRole("region", { name: "Уведомления" }).getByRole("alert").filter({ hasText: /^Заказ отменён$/ })).toHaveCount(0);
  state.order.histories.shift();
  await button(page, "Проверить результат").click();
  await expect(page.getByRole("region", { name: "Уведомления" }).getByRole("alert").filter({ hasText: /^Заказ отменён$/ })).toBeVisible();
  expect(state.writes).toHaveLength(1);
});

test("F06: округляемый сырой caseId не подтверждает принятый запрос", async ({ page, baseURL }) => {
  const state = await setup(page, baseURL, "request");
  await button(page, submitLabel.request).click();
  await expect(button(page, "Проверить результат")).toBeEnabled();
  await page.route("**/order/1/cases", route => route.request().method() === "OPTIONS" ? fulfillJson(route, null) :
    route.fulfill({ contentType: "application/json", headers: { "Access-Control-Allow-Origin": "*" },
      body: JSON.stringify([...state.cases, example(85, "OPEN")]).replace('"id":85', '"id":85.0000000000000001') }));
  await button(page, "Проверить результат").click();
  await expect(dialog(page).getByText(/Не удалось проверить результат/)).toBeVisible();
  await expect(button(page, "Проверить результат")).toBeEnabled();
  expect(state.writes).toHaveLength(1);
});

test("F06: исчезновение одного из двух совпадений не устанавливает результат потерянного POST", async ({ page, baseURL }) => {
  const state = await setup(page, baseURL, "request");
  state.response = "lost";
  await button(page, submitLabel.request).click();
  const check = button(page, "Проверить результат");
  await expect(check).toBeEnabled();
  state.cases.push(example(85, "RESOLVED"), example(86, "RESOLVED"));
  for (let count = 0; count < 2; count++) {
    await check.click();
    await expect(dialog(page).getByText(/Результат отмены не подтверждён/)).toBeVisible();
    await expect(check).toBeEnabled();
    await submitForm(page);
    state.cases.pop();
  }
  expect(state.writes).toHaveLength(1);
});

test("F06: неизвестная стоимость товаров блокирует отмену до исправления расчёта", async ({ page, baseURL }) => {
  const state = await setup(page, baseURL, "direct");
  state.order.calculation.goodsAmount = null;
  await button(page, submitLabel.direct).click();
  await expect(dialog(page).getByText(/Для отмены требуется сверка/)).toBeVisible();
  await submitForm(page);
  expect(state.writes).toHaveLength(0);
  state.order.calculation.goodsAmount = "4000.00";
  await button(page, "Обновить данные").click();
  await expect(button(page, submitLabel.direct)).toBeEnabled();
  state.apply = true;
  await button(page, submitLabel.direct).click();
  await expect(dialog(page)).toBeHidden();
  expect(state.writes).toHaveLength(1);
});

for (const kind of ["direct", "request"] as const) {
  for (const response of ["accepted", "lost", "408", "503", "malformed", "refused", "conflicting-status"]) {
    test(`F06 ${kind} / ${response}: результат проверяется чтением заказа и обращений`, async ({ page, baseURL }) => {
      await page.setViewportSize({ width: kind === "direct" ? 1280 : 393, height: 900 });
      const state = await setup(page, baseURL, kind);
      state.response = response;
      state.failControl = response === "accepted" || response === "refused";
      const check = button(page, "Проверить результат");
      await button(page, submitLabel[kind]).click();
      await expect(check).toBeEnabled();
      const path = "/order/1/" + (kind === "direct" ? "CANCELLED" : "cancellation-request");
      expect(state.writes).toEqual([path]);
      await expect(button(page, submitLabel[kind])).toBeDisabled();
      state.readStatus = 200;
      if (response === "refused") {
        await check.click();
        await expect(button(page, submitLabel[kind])).toBeEnabled();
        expect(state.writes).toEqual([path]);
        return;
      }
      if (kind === "direct") state.order.actualStatus = "CANCELLED";
      else state.cases.push(example(68, "RESOLVED", 2));
      await check.click();
      await expect(dialog(page).getByText(/Результат отмены не подтверждён/)).toBeVisible();
      if (kind === "direct") recordCancellation(state.order);
      else state.cases.push(example(85, response === "accepted" ? "OPEN" : "RESOLVED"));
      await check.click();
      await expect(dialog(page)).toBeHidden();
      await expect(page.getByRole("alert").filter({ hasText: kind === "direct" ? /^Заказ отменён$/ : /^Запрос отмены отправлен$/ })).toBeVisible();
      if (kind === "request") expect(state.order.actualStatus).toBe("AWAITING_PAYMENT_APPROVAL");
      expect(state.writes).toEqual([path]);
    });
  }
}

test("F06: подтверждение платежа после открытия формы требует нового согласия", async ({ page, baseURL }) => {
  const state = await setup(page, baseURL, "direct");
  Object.assign(state.order, { canCancel: false, hasConfirmedPayment: true, calculation: orderCalculation(), termsVersion: 1 });
  await button(page, submitLabel.direct).click();
  await expect(button(page, submitLabel.request)).toBeDisabled();
  expect(state.writes).toEqual([]);
  await button(page, "Принять новые условия").click();
  state.apply = true;
  await button(page, submitLabel.request).click();
  await expect(dialog(page)).toBeHidden();
  expect(state.writes).toEqual(["/order/1/cancellation-request"]);
  await page.getByRole("button", { name: "Запрос отмены открыт", exact: true }).first().click();
  await expect(dialog(page).getByText("Причина: " + reason, { exact: true })).toBeVisible();
  await expect(dialog(page).getByLabel("Причина отмены")).toHaveCount(0);
  await expect(dialog(page).getByRole("button", { name: submitLabel.direct, exact: true })).toHaveCount(0);
  expect(state.writes).toEqual(["/order/1/cancellation-request"]);
});

test("F06: пересмотр расчёта не превращает запрос в прямую отмену без согласия покупателя", async ({ page, baseURL }) => {
  const state = await setup(page, baseURL, "request");
  Object.assign(state.order, { canCancel: true, hasConfirmedPayment: false, termsVersion: 1,
    calculation: orderCalculation({ confirmedPaidAmount: "0.00", remainingAmount: "4500.00" }) });
  await button(page, submitLabel.request).click();
  await expect(button(page, submitLabel.direct)).toBeDisabled();
  expect(state.writes).toEqual([]);
  await button(page, "Принять новые условия").click();
  state.order.termsVersion = 0;
  await button(page, submitLabel.direct).click();
  await expect(dialog(page).getByText(/Не удалось сверить заказ/)).toBeVisible();
  expect(state.writes).toEqual([]);
});

for (const kind of ["direct", "request"] as const) test(`F06 ${kind}: OPEN в предварительном GET останавливает POST`, async ({ page, baseURL }) => {
  const state = await setup(page, baseURL, kind);
  state.cases.push(example(61, "OPEN", 10));
  await button(page, submitLabel[kind]).click();
  await expect(dialog(page).getByText(/Запрос отмены открыт/)).toContainText(reason);
  expect(state.writes).toHaveLength(0);
});

test("F06: совпадающее обращение с другим ID не подтверждает принятый запрос", async ({ page, baseURL }) => {
  const state = await setup(page, baseURL, "request");
  await button(page, submitLabel.request).click();
  const check = button(page, "Проверить результат");
  await expect(check).toBeEnabled();
  state.cases.push(example(72, "RESOLVED"));
  await check.click();
  await expect(check).toBeEnabled();
  await expect(dialog(page).getByText(/Результат отмены не подтверждён/)).toBeVisible();
  state.cases.push(example(85, "RESOLVED"));
  await check.click();
  await expect(dialog(page)).toBeHidden();
  expect(state.writes).toEqual(["/order/1/cancellation-request"]);
});

test("F06: решение ранее открытого обращения обновляет покупки при чтении из формы отмены", async ({ page, baseURL }) => {
  const state = await setup(page, baseURL, "request");
  state.apply = true;
  await button(page, submitLabel.request).click();
  await expect(dialog(page)).toBeHidden();
  const existing = page.getByRole("button", { name: "Запрос отмены открыт", exact: true }).first();
  await expect(existing).toBeVisible();
  state.cases[1] = example(85, "RESOLVED");
  state.cases[1].orderCase!.outcome = "CANCELLED";
  recordCancellation(state.order);
  const [orders] = await Promise.all([
    page.waitForResponse(response => response.request().method() === "GET" && new URL(response.url()).pathname === "/order/customer"),
    existing.click(),
  ]);
  expect(await orders.json()).toEqual([expect.objectContaining({ actualStatus: "CANCELLED" })]);
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeHidden();
  await expect(existing).toHaveCount(0);
  await expect(page.getByRole("button", { name: openLabel.request, exact: true })).toHaveCount(0);
  expect(state.writes).toHaveLength(1);
});

for (const phase of ["order", "cases", "post", "control"] as const) {
  test(`F06: смена аккаунта при ${phase} изолирует запрос, причину и поздний ответ`, async ({ page, baseURL }) => {
    const state = await setup(page, baseURL, "request");
    let started = false, settled = false, count = 0;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const target = phase === "order" ? "**/order/customer" : phase === "post" ? "**/order/1/cancellation-request?*" : "**/order/1/cases";
    await page.route(target, async route => {
      if (route.request().method() === "OPTIONS" || started || (phase === "control" && !state.writes.length)) return route.fallback();
      started = true;
      if (phase === "post") count++;
      await gate;
      try {
        await fulfillJson(route, phase === "order" ? [state.order] : phase === "post" ? 85 : [example(85, "OPEN")]);
      } catch { /* Смена сессии может прервать старый запрос. */ }
      settled = true;
    });
    await button(page, submitLabel.request).click();
    try {
      await expect.poll(() => started).toBe(true);
      await page.getByRole("button", { name: "Выход", exact: true, includeHidden: true }).evaluate(element => (element as HTMLButtonElement).click());
      await expect(page).toHaveURL(/\/auth\/login/);
      await page.route("**/auth/login", route => fulfillJson(route, { access_token: "second", refresh_token: "refresh-second" }));
      await page.route("**/auth/profile", route => fulfillJson(route, { id: 2, role: "USER", login: "second", email: "second@example.test" }));
      state.cases = [];
      await page.getByLabel(/^Email/).fill("second@example.test");
      await page.getByLabel(/^Пароль/).fill("password");
      await page.getByRole("button", { name: "Войти", exact: true }).click();
      await openPurchasesAfterLogin(page);
      await page.getByRole("button", { name: openLabel.request, exact: true }).first().click();
    } finally { release(); }
    await expect.poll(() => settled).toBe(true);
    await expect(dialog(page).getByLabel("Причина отмены")).toHaveValue("");
    await expect(dialog(page).getByText(reason, { exact: true })).toHaveCount(0);
    await dialog(page).getByLabel("Причина отмены").fill("Причина второго покупателя");
    await expect(button(page, submitLabel.request)).toBeEnabled();
    expect(state.writes.length + count).toBe(phase === "post" || phase === "control" ? 1 : 0);
  });
}

test("F06: Enter, requestSubmit и reconnect сохраняют одну попытку запроса отмены", async ({ page, baseURL }) => {
  const state = await setup(page, baseURL, "request");
  const form = dialog(page).locator("form");
  await dialog(page).getByLabel("Причина отмены").press("Enter");
  await form.evaluate(element => (element as HTMLFormElement).requestSubmit());
  await expect(button(page, "Проверить результат")).toBeEnabled();
  await page.evaluate(() => { window.dispatchEvent(new Event("offline")); window.dispatchEvent(new Event("online")); });
  await form.evaluate(element => (element as HTMLFormElement).requestSubmit());
  expect(state.writes).toEqual(["/order/1/cancellation-request"]);
});

for (const kind of ["direct", "request"] as const) {
  test(`F06 ${kind}: refresh токена не повторяет POST`, async ({ page, baseURL }) => {
    const session = createRefreshSession(page, baseURL!);
    const state = await setup(page, baseURL, kind, undefined, session.prepare);
    state.response = "expired";
    const before = await session.beforeRefresh();
    await button(page, submitLabel[kind]).click();
    await expect(dialog(page).getByText(/Сервер отклонил действие/)).toBeVisible();
    await expect(button(page, submitLabel[kind])).toBeEnabled();
    await session.expectRefreshed(before);
    await session.reconnect();
    await session.expectRefreshed(before);
    await expect(dialog(page).getByLabel("Причина отмены")).toHaveValue("  " + reason + "  ");
    expect(state.writes).toHaveLength(1);
  });

  for (const first of ["payment", "cancellation"]) test(`F06 ${kind}: ${first} блокирует конкурирующую запись`, async ({ page, baseURL }) => {
    const state = await setup(page, baseURL, kind, "AWAITING_PAYMENT");
    let payments = 0, uploads = 0;
    await page.route("**/accounts/participant/10", route => fulfillJson(route, [{ id: 1, participantId: 10, username: "Seller", entityValue: "TEST", transferMoney: "BANK_CARD" }]));
    await page.route("**/images?tag=ORDER&entityId=1", route => {
      if (route.request().method() === "POST") uploads++;
      return fulfillJson(route, [77]);
    });
    await page.route("**/order/1/payments/full", route => {
      if (route.request().method() !== "POST") return fulfillJson(route, null);
      payments++;
      return route.abort("connectionfailed");
    });
    if (first === "cancellation") {
      await button(page, submitLabel[kind]).click();
      await expect(button(page, "Проверить результат")).toBeEnabled();
    }
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toBeHidden();
    const pay = "Подтвердить оплату";
    await page.getByRole("button", { name: pay, exact: true }).first().click();
    if (first === "payment") {
      await dialog(page).locator('input[type="file"]').setInputFiles({ name: "receipt.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
      await button(page, pay).click();
      await expect.poll(() => payments).toBe(1);
      await expect(button(page, "Проверить результат")).toBeEnabled();
      await page.keyboard.press("Escape");
      await expect(dialog(page)).toBeHidden();
      await page.getByRole("button", { name: openLabel[kind], exact: true }).first().click();
      await dialog(page).getByLabel("Причина отмены").fill(reason);
      await expect(button(page, submitLabel[kind])).toBeDisabled();
      await dialog(page).locator("form").evaluate(form => (form as HTMLFormElement).requestSubmit());
    } else {
      await expect(dialog(page).getByText(/Проверьте результат предыдущего предъявления/)).toBeVisible();
      await expect(button(page, pay)).toBeDisabled();
      await button(page, pay).dispatchEvent("click");
    }
    expect({ payments, uploads, cancellations: state.writes.length }).toEqual(first === "payment"
      ? { payments: 1, uploads: 1, cancellations: 0 } : { payments: 0, uploads: 0, cancellations: 1 });
  });
}
