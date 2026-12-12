import { expect, test } from "@playwright/test";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import type { InternalAxiosRequestConfig } from "axios";
import { authClient } from "@/shared/api";
import { createPrivateScope } from "@/shared/lib/query";
import { customerCancellation, competingOrderWrite, orderCaseWriteBlocked, orderQueryKeys, postCustomerCancellation, type OrderStatus } from "@/entities/order";
import { customerPaymentState } from "@/features/order-payment/model/customerPaymentState";
import { adminCaseFixture } from "./helpers/admin";
import { orderCalculation } from "./helpers/orderCalculation";
import { observeAdminCase, observeOrderCases, orderCaseEvidence, readParticipantCases } from "@/entities/order/model/orderCaseEvidence";
import { cancellationHistoryAgrees, cancellationReserved, orderCasesApi, getOrderPaymentBreakdown, type OrderCaseKind, type OrderCaseDetail } from "@/entities/order";

const direct = ["BOOKED", "AWAITING_PREPAYMENT", "AWAITING_PREPAYMENT_APPROVAL", "AWAITING_PAYMENT", "AWAITING_PAYMENT_APPROVAL"];
const request = ["AWAITING_PREPAYMENT_APPROVAL", "AWAITING_PAYMENT", "AWAITING_PAYMENT_APPROVAL", "ASSEMBLING", "ON_THE_WAY"];
const order = { orderId: 42, termsVersion: 0, actualStatus: "AWAITING_PAYMENT" as OrderStatus, canCancel: true, hasConfirmedPayment: false,
  calculation: orderCalculation({ confirmedPaidAmount: "0.00", remainingAmount: "4500.00" }) };

test("F06: каждый OPEN переживает GC и задержанный GET, решение снимает только свой резерв", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: 5 } } });
  const scope = createPrivateScope(1, () => true);
  const other = createPrivateScope(2, () => true);
  const casesKey = scope.key(orderQueryKeys.cases(42));
  const raw = orderCasesApi.list;
  const item = (id: number, kind: OrderCaseKind, state: "OPEN" | "RESOLVED"): OrderCaseDetail => ({
    orderCase: { id, orderId: 42, kind, state, outcome: state === "RESOLVED" ? (kind === "CANCELLATION_REQUEST" ? "REJECTED" : "BUYER") : null,
      version: state === "OPEN" ? 0 : 1 },
  });
  async function collect() {
    const observer = new QueryObserver(client, { queryKey: casesKey, enabled: false, gcTime: 5 });
    const unsubscribe = observer.subscribe(() => {});
    client.setQueryData(casesKey, []);
    unsubscribe();
    await expect.poll(() => client.getQueryState(casesKey)).toBeUndefined();
  }
  try {
    let id = 85;
    for (const kind of ["CANCELLATION_REQUEST", "DISPUTE", "PAYMENT_APPEAL"] as const) {
      let finish!: (data: OrderCaseDetail[]) => void;
      orderCasesApi.list = () => new Promise(resolve => { finish = resolve; });
      const delayed = readParticipantCases(client, scope, 42, scope.signal, true);
      const pending = item(id, kind, "OPEN");
      observeOrderCases(client, scope, 42, [pending]);
      finish([]);
      expect(await delayed).toEqual([pending]);
      await collect();
      expect(cancellationReserved(client, scope, 42)).toBe(true);
      expect(cancellationReserved(client, scope, 43)).toBe(false);
      expect(cancellationReserved(client, other, 42)).toBe(false);
      const payment = scope.key(["customerPaymentAttempt", 42, 1, "full"]);
      client.getQueryCache().build(client, { queryKey: payment, gcTime: Infinity });
      client.setQueryData(payment, { phase: "unknown", needsRead: true });
      const stale = item(id, kind, "RESOLVED");
      stale.orderCase!.version = 0;
      observeOrderCases(client, scope, 42, [stale]);
      expect(cancellationReserved(client, scope, 42)).toBe(true);
      observeOrderCases(client, scope, 42, [item(id, kind, "RESOLVED")]);
      await collect();
      expect(cancellationReserved(client, scope, 42)).toBe(false);
      expect(observeOrderCases(client, scope, 42, [pending])).toEqual([]);
      expect(competingOrderWrite(client, scope, 42, 10, 1)).toBe(true);
      client.removeQueries({ queryKey: payment, exact: true });
      id++;
    }
    scope.dispose();
    expect(() => observeOrderCases(client, scope, 42, [])).toThrow();
  } finally { orderCasesApi.list = raw; client.clear(); other.dispose(); }
});

test("F06: отсутствие source в JSON reviver не подтверждает ID", async () => {
  const original = authClient.get;
  const parse = JSON.parse;
  try {
    authClient.get = (async () => ({ data: '[{"orderCase":{"id":85,"orderId":42}}]' })) as typeof authClient.get;
    JSON.parse = (source, reviver) => parse(source, reviver && function (key, value) { return reviver.call(this, key, value); });
    expect(await orderCasesApi.list(42)).toEqual([{}]);
  } finally { JSON.parse = parse; authClient.get = original; }
});

test("F06: идентификаторы и версия обращения проверяются до округления JSON", async () => {
  const original = authClient.get;
  try {
    for (const field of ["id", "orderId", "openedBy", "version", "buyerId", "sellerId"]) {
      for (const token of ["85", "85.0000000000000001", "85.0", "8.5e1", '"85"', "9007199254740993"]) {
        const valid = { orderCase: { id: 11, orderId: 85, openedBy: 1, version: 0, kind: "DISPUTE", state: "RESOLVED" }, buyerId: 1, sellerId: 2 };
        const row = { ...valid, orderCase: { ...valid.orderCase, id: 85 } };
        const raw = JSON.stringify(row).replace(new RegExp('"' + field + '":\\d+'), '"' + field + '":' + token);
        authClient.get = (async () => ({ data: '[' + JSON.stringify(valid) + ',' + raw + ']' })) as typeof authClient.get;
        const rows = await orderCasesApi.list(85);
        expect(rows[0]).toEqual(valid);
        expect(!!rows[1].orderCase, field + " " + token).toBe(token === "85");
      }
    }
  } finally { authClient.get = original; }
});

test("F06: последняя дата Java, порядок событий, неоднозначное время и допустимый PAYMENT_APPEAL", () => {
  const event = (status: OrderStatus, changedAt: string) => ({ status, changedAt, comment: null });
  const cancelled = event("CANCELLED", "20.07.2026 13:00:00");
  const older = event("BOOKED", "2026-07-20T09:59:59.999999999Z");
  const disputed = event("DISPUTED", "2026-07-20T10:00:01Z");
  for (const histories of [[cancelled, older], [older, cancelled]]) expect(cancellationHistoryAgrees({ actualStatus: "CANCELLED", histories })).toBe(true);
  for (const histories of [[], [cancelled, disputed], [event("FAILED", "2026-07-20T10:00:00Z"), cancelled],
    [cancelled, event("FAILED", "31.02.2026 00:00:00")]]) expect(cancellationHistoryAgrees({ actualStatus: "CANCELLED", histories })).toBe(false);
  const order = { actualStatus: "DISPUTED" as const, histories: [disputed, cancelled] };
  expect(cancellationHistoryAgrees(order)).toBe(false);
  expect(cancellationHistoryAgrees(order, [{ orderCase: { kind: "PAYMENT_APPEAL", state: "OPEN" } }])).toBe(true);
});

test("F06: составляющие серверного расчёта блокируют обе отмены и денежные действия при противоречии", () => {
  for (const paid of [true, false]) {
    const baseline = { ...order, canCancel: !paid, hasConfirmedPayment: paid,
      calculation: paid ? orderCalculation() : order.calculation };
    for (const change of [{ goodsAmount: null }, { remainingAmount: null }, { deliveryAmount: "499.99" }]) {
      const invalid = { ...baseline, calculation: { ...baseline.calculation, ...change } };
      expect(customerCancellation(invalid)).toBe("reconcile");
      expect(getOrderPaymentBreakdown(invalid).prepaymentBlock).toBeTruthy();
      expect(getOrderPaymentBreakdown(invalid).paymentBlock).toBeTruthy();
    }
    for (const change of [{ goodsAmount: null }, { deliveryAmount: null }]) {
      const partial = { ...baseline, calculation: { ...baseline.calculation, ...change, remainingAmount: null, totalAmount: null } };
      expect(customerCancellation(partial)).toBe(paid ? "request" : "direct");
      expect(getOrderPaymentBreakdown(partial).prepaymentBlock).toBeNull();
    }
  }
});

test("F06: статусы, подтверждение оплаты, разрешение, доставка и согласованность расчёта", () => {
  for (const status of new Set([...direct, ...request, "CANCELLED", "COMPLETED", "DISPUTED", "FAILED"])) {
    const subject = { ...order, actualStatus: status as OrderStatus };
    const terminal = !direct.includes(status) && !request.includes(status);
    expect(customerCancellation(subject)).toBe(direct.includes(status) ? "direct" : terminal ? "unavailable" : "reconcile");
    for (const confirmedPaidAmount of ["1000.00", "4500.00"]) {
      const calculation = orderCalculation({ confirmedPaidAmount, remainingAmount: confirmedPaidAmount === "4500.00" ? "0.00" : "3500.00" });
      expect(customerCancellation({ ...subject, canCancel: false, hasConfirmedPayment: true, calculation })).toBe(request.includes(status) ? "request" : "unavailable");
    }
  }
  for (const changes of [{ canCancel: null }, { canCancel: undefined }, { hasConfirmedPayment: true }, { hasConfirmedPayment: null },
    { calculation: null }, { calculation: orderCalculation({ known: false }) }, { termsVersion: -1 }, { calculation: orderCalculation() }])
    expect(customerCancellation({ ...order, ...changes })).toBe("reconcile");
  expect(customerCancellation({ ...order, canCancel: false })).toBe("unavailable");
  for (const delivery of [{ deliveryAmount: null, totalAmount: null, remainingAmount: null },
    { deliveryAmount: "0.00", totalAmount: "4000.00", remainingAmount: "4000.00" }])
    expect(customerCancellation({ ...order, calculation: { ...order.calculation, ...delivery } })).toBe("direct");
  for (const kind of ["CANCELLATION_REQUEST", "DISPUTE", "PAYMENT_APPEAL"])
    expect(customerCancellation(order, [{ orderCase: { id: 7, orderId: 42, kind, state: "OPEN" } }])).toBe("open");
});

test("F06: точные маршруты, JSON, query, идентификаторы и запрет replay", async () => {
  const original = authClient.defaults.adapter;
  const sent: InternalAxiosRequestConfig[] = [];
  let body = "42";
  authClient.defaults.adapter = async config => { sent.push(config); return { data: body, status: 200, headers: {}, statusText: "OK", config }; };
  const signal = new AbortController().signal;
  try {
    const reason = "я &?=+/#" + "а".repeat(2048);
    expect(await postCustomerCancellation(42, "direct", " я ", signal)).toBe(42);
    body = " 71 ";
    expect(await postCustomerCancellation(42, "request", " " + reason + " ", signal)).toBe(71);
    expect(sent[0].url).toBe("/order/42/CANCELLED");
    expect(JSON.parse(sent[0].data)).toEqual({ comment: "я" });
    expect(sent[1].url).toBe("/order/42/cancellation-request?" + new URLSearchParams({ comment: reason }));
    expect(sent[1].data).toBeUndefined();
    for (const config of sent) { expect(config.replayAfterRefresh).toBe(false); expect(config.method).toBe("post"); expect(config.signal).toBe(signal); }
    for (const kind of ["request", "direct"] as const) {
      for (body of ["", "{}", "null", '"42"', "42.0", "42e0", "-1", "0", "9007199254740992"]) {
        await expect(postCustomerCancellation(42, kind, "я", signal)).rejects.toThrow();
      }
      const attempts = sent.length;
      await expect(postCustomerCancellation(42, kind, "  ", signal)).rejects.toThrow();
      expect(sent).toHaveLength(attempts);
    }
    body = "71";
    await expect(postCustomerCancellation(42, "direct", "я", signal)).rejects.toThrow();
  } finally { authClient.defaults.adapter = original; }
});

test("F06: взаимный резерв одной покупки и независимость соседнего заказа", () => {
  const client = new QueryClient();
  const scope = createPrivateScope(1, () => true);
  try {
    const keys = [orderQueryKeys.reviewAttempt(42), orderQueryKeys.adminReviewAttempt(10, 42),
      ["deliveryAttempt", "admin", 10, 42], ["deliveryAttempt", "seller", 42], ["orderCaseCreate", 42],
      ["customerPaymentAttempt", 42, 1, "prepayment"], ["customerPaymentAttempt", 42, 1, "full"], ["adminOrderCancel", 10, 42]];
    for (const key of keys) {
      client.setQueryData(scope.key(key), { busy: true, blocked: true });
      expect(competingOrderWrite(client, scope, 42, 10, 1)).toBe(true);
      expect(competingOrderWrite(client, scope, 43, 10, 1)).toBe(false);
      client.removeQueries({ queryKey: scope.key(key), exact: true });
    }
    for (const recovery of ["accepted", "rejected", "unknown"]) {
      client.setQueryData(scope.key(orderQueryKeys.cancelAttempt(42)), { busy: false, recovery });
      for (const stage of ["prepayment", "full"] as const) {
        expect(customerPaymentState(client, scope, 42, 10, 1, stage).otherBusy()).toBe(true);
        expect(customerPaymentState(client, scope, 43, 10, 1, stage).otherBusy()).toBe(false);
      }
    }
  } finally { client.clear(); scope.dispose(); }
});

for (const outcome of ["REJECTED", "CANCELLED"] as const) test(`F08-B: адресный ${outcome} дополняет неполную историю заказа`, () => {
  const client = new QueryClient();
  const scope = createPrivateScope(1, () => true);
  const open = adminCaseFixture(301, "CANCELLATION_REQUEST", "AWAITING_PAYMENT", 201);
  const next = adminCaseFixture(302, "DISPUTE", "AWAITING_PAYMENT", 201);
  const terminal: OrderCaseDetail = { ...open, orderStatus: outcome === "CANCELLED" ? "CANCELLED" : open.orderStatus,
    orderCase: { ...open.orderCase, state: "RESOLVED", version: 2, resolvedBy: 1, outcome } };
  try {
    observeOrderCases(client, scope, 201, outcome === "CANCELLED" ? [{}] : [open, {}]);
    observeAdminCase(client, scope, 301, terminal);
    expect(orderCaseEvidence(client, scope, 201)).toMatchObject({ incomplete: true, open: [], cancelled: outcome === "CANCELLED" });
    client.removeQueries({ queryKey: scope.key(orderQueryKeys.cases(201)), exact: true });
    observeOrderCases(client, scope, 201, []);
    expect(cancellationReserved(client, scope, 201)).toBe(outcome === "CANCELLED");
    expect(observeOrderCases(client, scope, 201, [open])).toEqual([]);
    expect(cancellationReserved(client, scope, 201)).toBe(outcome === "CANCELLED");
    observeOrderCases(client, scope, 201, [next, {}]);
    // Статус заказа в деталях относится к моменту чтения: после решения уже открыт новый спор.
    observeAdminCase(client, scope, 301, { ...terminal, orderStatus: "DISPUTED" });
    expect(orderCaseEvidence(client, scope, 201)?.open.map(row => row.orderCase?.id)).toEqual([302]);
    expect(orderCaseEvidence(client, scope, 201)?.incomplete).toBe(true);
    expect(cancellationReserved(client, scope, 202)).toBe(false);
    const unrelated = { ...open, orderCase: { ...open.orderCase, orderId: 202 } };
    observeOrderCases(client, scope, 202, [unrelated]);
    expect(orderCaseEvidence(client, scope, 202)?.open.map(row => row.orderCase?.id)).toEqual([301]);
  } finally { client.clear(); scope.dispose(); }
});

test("F08-B: создание учитывает резервы чека, review, доставки и отмены только своего заказа", () => {
  const client = new QueryClient();
  const scope = createPrivateScope(1, () => true);
  const other = createPrivateScope(2, () => true);
  try {
    const cases: [readonly unknown[], object][] = [
      [orderQueryKeys.reviewAttempt(42), { blocked: true, phase: "unknown" }],
      [orderQueryKeys.adminReviewAttempt(10, 42), { blocked: true, phase: "preparing" }],
      [["customerPaymentAttempt", 42, 1, "full"], { phase: "unknown" }],
      [["customerPaymentAttempt", 42, 1, "prepayment"], { busy: true }],
      [["deliveryAttempt", "seller", 42], { phase: "unknown" }],
      [["deliveryAttempt", "admin", 10, 42], { phase: "pending" }],
      [["adminOrderCancel", 10, 42], { unknown: true }],
    ];
    const create = scope.key(["orderCaseCreate", 42]);
    client.setQueryData(create, { busy: true });
    expect(competingOrderWrite(client, scope, 42, 10, 1, { create: "DISPUTE" })).toBe(false);
    for (const [key, value] of cases) {
      client.setQueryData(scope.key(key), value);
      expect(competingOrderWrite(client, scope, 42, 10, 1, { create: "DISPUTE" })).toBe(true);
      expect(competingOrderWrite(client, scope, 43, 10, 1, { create: "DISPUTE" })).toBe(false);
      expect(competingOrderWrite(client, other, 42, 10, 1, { create: "DISPUTE" })).toBe(false);
      client.removeQueries({ queryKey: scope.key(key), exact: true });
      expect(competingOrderWrite(client, scope, 42, 10, 1, { create: "DISPUTE" })).toBe(false);
    }
    for (const attempt of [{ busy: true }, { outcome: "unknown" }, { outcome: "accepted", checked: false }]) {
      client.setQueryData(create, attempt);
      expect(customerPaymentState(client, scope, 42, 10, 1, "full").otherBusy()).toBe(true);
      expect(orderCaseWriteBlocked(client, scope, 42)).toBe(true);
    }
    client.setQueryData(create, { outcome: "rejected", rejection: "BAD_REQUEST" });
    expect(orderCaseWriteBlocked(client, scope, 42)).toBe(false);
    client.setQueryData(create, { outcome: "accepted", checked: true });
    expect(orderCaseWriteBlocked(client, scope, 42)).toBe(false);
    client.setQueryData(create, { outcome: "rejected", rejection: "ORDER_CASE_ALREADY_OPEN" });
    expect(cancellationReserved(client, scope, 42, { ownCreate: true })).toBe(true);
  } finally { client.clear(); scope.dispose(); other.dispose(); }
});
