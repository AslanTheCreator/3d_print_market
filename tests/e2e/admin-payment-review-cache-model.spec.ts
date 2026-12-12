import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { observeAdminCase } from "@/entities/order/model/orderCaseEvidence";
import { usePaymentReview } from "@/features/order-payment/model/usePaymentReview";
import { reviewTerms } from "@/features/order-payment/model/reviewEvidence";
import { adminCaseFixture, adminOrderFixture } from "./helpers/admin";
import { expect, test } from "@playwright/test";
import { QueryClient, QueryClientProvider, QueryObserver } from "@tanstack/react-query";
import { adminOrderKeys, invalidateDeliveryReads, orderPaymentApi, orderQueryKeys, type AdminOrderDto } from "@/entities/order";
import { createPrivateScope, PrivateScopeContext } from "@/shared/lib/query";

test("admin review refreshes visible global, agent and participant reads without touching another agent or session", async () => {
  const client = new QueryClient();
  const scope = createPrivateScope(1, () => true);
  client.setQueryData(["admin", 1, "access"], { id: 8, role: "ADMIN" });
  const pending = scope.key(orderQueryKeys.adminReviewAttempt(2, 201));
  client.setQueryData(pending, { blocked: true });
  const cases = [
    { key: adminOrderKeys.list(1, { page: 0 }), reads: 1 },
    { key: adminOrderKeys.list(1, { page: 3, agentId: 2 }), reads: 1 },
    { key: adminOrderKeys.list(1, { page: 0, agentId: 3 }), reads: 0 },
    { key: adminOrderKeys.list(2, { page: 0, agentId: 2 }), reads: 0 },
    { key: adminOrderKeys.history(1, 2, 201), reads: 1 },
    { key: adminOrderKeys.history(1, 3, 201), reads: 0 },
    { key: scope.key(orderQueryKeys.sellerOrders()), reads: 1 },
    { key: scope.key(orderQueryKeys.customerOrders()), reads: 1 },
    { key: scope.key(orderQueryKeys.termsHistory(201)), reads: 1 },
  ];
  const counts = cases.map(() => 0);
  const subscriptions = cases.map(({ key }, i) => new QueryObserver(client, {
    queryKey: key, initialData: [], staleTime: Infinity, queryFn: () => { counts[i]++; return []; },
  }).subscribe(() => {}));
  try {
    await invalidateDeliveryReads(client, scope, 201, { role: "admin", agentId: 2 }, 0);
    expect(counts).toEqual(cases.map(item => item.reads));
    expect(client.getQueryData(pending)).toEqual({ blocked: true });
  } finally {
    subscriptions.forEach(unsubscribe => unsubscribe());
    scope.dispose();
    client.clear();
  }
});

test("admin clears only the participant row belonging to the reviewed agent", async () => {
  const client = new QueryClient();
  const scope = createPrivateScope(1, () => true);
  const key = scope.key(orderQueryKeys.customerOrders());
  const rows = [2, 3].map(sellerId => ({ orderId: 201, product: { sellerId }, calculation: { known: true } }));
  client.setQueryData(key, rows);
  try {
    await invalidateDeliveryReads(client, scope, 201, { role: "admin", agentId: 2 });
    expect(client.getQueryData(key)).toEqual([{ ...rows[0], calculation: null }, rows[1]]);
  } finally {
    scope.dispose();
    client.clear();
  }
});

test("F08-B: уже открытый review ADMIN проверяет серверную отмену при прямом submit", async () => {
  const client = new QueryClient();
  const scope = createPrivateScope(1, () => true);
  const order = { ...adminOrderFixture(201, "AWAITING_PAYMENT_APPROVAL"), paymentProofImageId: 77 } as AdminOrderDto;
  const context = { role: "admin", session: 1, agentId: 2, filter: { page: 0 } } as const;
  client.setQueryData(["admin", 1, "access"], { role: "ADMIN", id: 1 });
  client.setQueryData(adminOrderKeys.list(1, context.filter), { rows: [order], serverCount: 1 });
  let hook!: ReturnType<typeof usePaymentReview>;
  function Probe() { hook = usePaymentReview(order, true, context, 1); return null; }
  const original = { approve: orderPaymentApi.approve, returnPayment: orderPaymentApi.returnPayment };
  let posts = 0;
  const unexpected = async () => { posts++; throw new Error("Несовместимая запись"); };
  try {
    Object.assign(orderPaymentApi, { approve: unexpected, returnPayment: unexpected });
    renderToString(createElement(QueryClientProvider, { client }, createElement(PrivateScopeContext.Provider, { value: scope }, createElement(Probe))));
    expect(hook.actions.actions).toEqual(["approve", "return"]);
    const detail = adminCaseFixture(301, "CANCELLATION_REQUEST", "AWAITING_PAYMENT_APPROVAL", 201);
    detail.orderStatus = "CANCELLED";
    Object.assign(detail.orderCase!, { state: "RESOLVED", version: 5, outcome: "CANCELLED", resolvedBy: 9 });
    observeAdminCase(client, scope, 301, detail);
    for (const action of ["approve", "return"] as const) await hook.submit(action, "Чек", reviewTerms(order), () => true);
    expect(client.getQueryState(scope.key(orderQueryKeys.adminReviewAttempt(2, 201)))).toBeUndefined();
    expect(posts).toBe(0);
  } finally { Object.assign(orderPaymentApi, original); client.clear(); scope.dispose(); }
});
