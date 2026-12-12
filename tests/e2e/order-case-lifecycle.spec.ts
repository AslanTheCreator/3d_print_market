import { expect, test } from "@playwright/test";
import { adminCaseFixture, setupAdmin } from "./helpers/admin";
import { fulfillJson, orderFixture, png, setupMobileAccount } from "./helpers/mobileAccount";

const labels = { BUYER: "В пользу покупателя", SELLER: "В пользу продавца", CANCELLED: "Отменить заказ", REJECTED: "Отклонить запрос отмены" };

for (const [kind, outcome] of [
  ["DISPUTE", "BUYER"], ["DISPUTE", "SELLER"], ["PAYMENT_APPEAL", "BUYER"], ["PAYMENT_APPEAL", "SELLER"],
  ["CANCELLATION_REQUEST", "CANCELLED"], ["CANCELLATION_REQUEST", "REJECTED"],
] as const) test(`F08-B: покупатель → ADMIN → покупатель, ${kind}/${outcome}`, async ({ page, browser, baseURL }) => {
  const adminContext = await browser.newContext({ baseURL });
  try {
    const admin = await adminContext.newPage();
    const server = await setupAdmin(admin, baseURL);
    const customer = await setupMobileAccount(page, baseURL);
    const cancel = kind === "CANCELLATION_REQUEST";
    const dispute = kind === "DISPUTE";
    const initial = cancel ? "AWAITING_PAYMENT_APPROVAL" : dispute ? "ON_THE_WAY" : "CANCELLED";
    const order = { ...orderFixture(1, initial, 1), paymentProofImageId: dispute ? 55 : null, canCancel: false, hasConfirmedPayment: cancel };
    customer.customerOrders = [order];
    server.cases = [];
    const reason = `Причина ${kind}`;
    const comment = `Решение ${outcome}`;
    const posts: string[] = [];
    let uploads = 0;
    const attach = dispute && outcome === "BUYER";
    const evidencePosts: unknown[] = [];
    const wire: string[] = [];
    const readPosts = new Set(["/basket/find", "/favorites/find", "/products/my"]);
    for (const participant of [page, admin]) participant.on("request", req => {
      const method = req.method();
      const path = new URL(req.url()).pathname;
      if (method === "PUT" || (method === "POST" && !readPosts.has(path))) wire.push(method + " " + path);
    });
    const events: { id: number; actor_id: number; kind: string; payload: string }[] = [];
    const originalPaid = order.calculation?.confirmedPaidAmount;
    await page.route("**/order/1/terms-history", route => fulfillJson(route, events));
    await page.route("**/order/1/dispute/payment-evidence", route => {
      if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
      const body = route.request().postDataJSON();
      evidencePosts.push(body);
      expect(route.request().method()).toBe("POST");
      expect(body).toEqual({ expectedVersion: 0, imageId: 602, reason: "Перевод" });
      expect(server.cases[0].orderCase?.state).toBe("OPEN");
      order.paymentProofImageId = 602;
      order.termsVersion = 1;
      Object.assign(server.cases[0], { paymentProofImageId: 602, caseImages: [77, 602] });
      events.push({ id: 1, actor_id: 1, kind: "DISPUTE_PAYMENT_EVIDENCE", payload: JSON.stringify(body) });
      return fulfillJson(route, 1);
    });
    if (attach) await admin.route("**/images?ids=602", route => fulfillJson(route,
      [{ fileName: "dispute-602.png", contentType: "image/png", imageData: png }]));
    await page.route("**/order/1/cases", route => fulfillJson(route, server.cases));
    await page.route("**/order/customer", route => {
      const status = server.cases[0]?.orderStatus;
      if (status && status !== order.actualStatus) {
        order.actualStatus = status;
        order.histories.push({ status, changedAt: "01.12.2026 14:00:00", comment: null });
      }
      return fulfillJson(route, [order]);
    });
    await page.route("**/images?tag=ORDER&entityId=1", route => {
      if (route.request().method() === "POST") uploads++;
      return fulfillJson(route, [uploads === 2 ? 602 : 77]);
    });
    const endpoint = cancel ? "order/1/cancellation-request" : dispute ? "order/orders/1/DISPUTED" : "order/1/payment-appeal";
    await page.route("**/" + endpoint + "?*", route => {
      if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
      const params = new URL(route.request().url()).searchParams;
      posts.push(route.request().method());
      expect(params.get("comment")).toBe(reason);
      const item = adminCaseFixture(301, kind, initial, 1);
      Object.assign(item, { buyerId: 1, sellerId: 10, orderStatus: cancel ? initial : "DISPUTED",
        caseImages: params.getAll("imageIds").map(Number), orderImages: dispute ? [55, 77] : [], paymentProofImageId: order.paymentProofImageId });
      Object.assign(item.orderCase!, { openingComment: reason, openedBy: 1, version: 0 });
      if (dispute) expect(item.caseImages).toEqual([77]);
      server.cases.push(item);
      order.actualStatus = item.orderStatus!;
      return fulfillJson(route, 301);
    });
    await page.goto("/dashboard/purchase");
    const details = page.getByRole("button", { name: "Подробнее о заказе №1", exact: true }).first();
    if (cancel) {
      await page.getByRole("button", { name: "Запросить отмену", exact: true }).first().click();
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel("Причина отмены").fill(reason);
      await dialog.getByRole("button", { name: "Отправить запрос на отмену" }).click();
      await expect(dialog).toBeHidden();
    } else {
      await details.click();
      const form = page.getByTestId("order-case-create");
      await form.getByRole("button", { name: dispute ? "Открыть спор" : "Сообщить об оплате после отмены" }).click();
      await form.getByLabel("Комментарий обращения").fill(reason);
      if (dispute) await form.getByLabel("Доказательства обращения").setInputFiles({ name: "photo.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
      await form.getByRole("button", { name: "Отправить обращение" }).click();
      await expect(form.getByText(/Обращение создано/)).toBeVisible();
      if (attach) {
        await page.getByRole("button", { name: "Приложить подтверждение оплаты к спору" }).click();
        const dialog = page.getByRole("dialog", { name: "Подтверждение оплаты в споре" });
        await dialog.getByLabel("Комментарий к подтверждению (необязательно)").fill("Перевод");
        await dialog.locator('input[type="file"]').setInputFiles({ name: "proof.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
        await dialog.getByRole("button", { name: "Добавить подтверждение к спору" }).click();
        await expect(dialog.getByRole("status")).toHaveText("Доказательство оплаты добавлено к спору.");
        expect(order.actualStatus).toBe("DISPUTED");
        expect(order.termsVersion).toBe(1);
        expect(order.calculation?.confirmedPaidAmount).toBe(originalPaid);
        expect(events).toHaveLength(1);
        await dialog.getByRole("button", { name: "Закрыть", exact: true }).click();
      }
      await page.getByRole("button", { name: "Закрыть детали заказа" }).click();
    }
    await admin.goto("/admin/order-cases");
    await admin.getByRole("button", { name: "Открыть обращение #301", exact: true }).click();
    const drawer = admin.getByRole("dialog", { name: "Обращение №301" });
    await expect(drawer.getByTestId("order-case-card")).toContainText(reason);
    if (attach) await expect(drawer.getByRole("img", { name: "dispute-602.png" })).toBeVisible();
    if (dispute) await expect(drawer.getByRole("img").first()).toBeVisible();
    const form = drawer.getByTestId("admin-case-forms");
    await form.getByRole("combobox", { name: "Исход" }).click();
    await admin.getByRole("option", { name: labels[outcome], exact: true }).click();
    await form.getByLabel("Комментарий решения").fill(comment);
    await form.getByRole("button", { name: "Принять решение" }).click();
    await expect(form.getByRole("status")).toContainText("Результат операции подтверждён");
    await drawer.getByRole("button", { name: "Закрыть обращение" }).click();
    await admin.getByRole("tab", { name: "Завершённые" }).click();
    await expect(admin.getByRole("button", { name: "Открыть обращение #301" })).toBeVisible();
    await details.click();
    await expect(page.getByTestId("order-case-card")).toContainText(comment);
    const expected = cancel ? (outcome === "CANCELLED" ? "CANCELLED" : initial) : dispute ? (outcome === "BUYER" ? "FAILED" : "COMPLETED") : "CANCELLED";
    expect(order.actualStatus).toBe(expected);
    await page.getByRole("button", { name: "Закрыть детали заказа" }).click();
    if (cancel) {
      const request = page.getByRole("button", { name: "Запросить отмену", exact: true }).first();
      if (outcome === "REJECTED") await expect(request).toBeEnabled();
      else await expect(request).toBeHidden();
    }
    expect(posts).toEqual(["POST"]);
    expect(server.writes.map(write => write.method)).toEqual(["POST"]);
    expect(uploads).toBe(attach ? 2 : dispute ? 1 : 0);
    expect(evidencePosts).toHaveLength(attach ? 1 : 0);
    if (attach) expect(wire).toEqual(["POST /images", "POST /order/orders/1/DISPUTED", "POST /images",
      "POST /order/1/dispute/payment-evidence", "POST /admin/actions/order-cases/301/resolve"]);
  } finally { await adminContext.close(); }
});
