import { expect, test } from "@playwright/test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { createPrivateScope, PrivateScopeContext } from "@/shared/lib/query";
import { bindPrivateDataLifecycle } from "@/app/providers/privateDataLifecycle";
import { useAuthStore } from "@/entities/session/model/authStore";
import {
  adminCaseDetailOptions, adminOrderApi, adminOrderCaseKeys, adminOrderCasesApi, adminOrderKeys, hasCurrentDeliveryVersion,
  knownOpenAdminCase, orderCaseEvidence, orderCasesApi, orderQueryKeys, readAdminOrderPage, readDeliveryCases,
  readLocatedOrder, readParticipantCases, rememberReviewedCalculation, shareLocatedOrder, shareOrderRows, shareParticipantCases,
  useAdminOrders, validateOrderRead, type AdminOrderDto, type AdminOrderFilter, type ListOrdersDto, type OrderCaseDetail,
} from "@/entities/order";
import { orderCalculation } from "./helpers/orderCalculation";

const row = (version: number) => ({
  orderId: 42, product: { sellerId: 10 }, termsVersion: version, actualStatus: "DISPUTED",
  paymentProofImageId: 100 + version, calculation: orderCalculation(), deliveryAddress: `Адрес ${version}`,
}) as ListOrdersDto;
const adminRow = (version: number) => ({ ...row(version), sellerId: 10, sellerLogin: "agent" }) as AdminOrderDto;
const filter = { agentId: 10, page: 0 };

const open: OrderCaseDetail = {
  buyerId: 1, sellerId: 10, orderStatus: "DISPUTED",
  orderCase: { orderId: 42, id: 8, version: 0, kind: "DISPUTE", state: "OPEN", previousOrderStatus: "AWAITING_PAYMENT" },
};
const resolved: OrderCaseDetail = {
  ...open, orderStatus: "FAILED",
  orderCase: { ...open.orderCase, version: 1, state: "RESOLVED", outcome: "BUYER", resolvedBy: 12 },
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const scope = createPrivateScope(1, () => true);
  client.setQueryData(["admin", 1, "access"], { role: "ADMIN" });
  const usePage = (pageFilter: AdminOrderFilter, passive = false) => {
    let result!: ReturnType<typeof useAdminOrders>;
    function Probe() { result = useAdminOrders(scope.id, pageFilter, passive); return null; }
    renderToString(createElement(QueryClientProvider, { client },
      createElement(PrivateScopeContext.Provider, { value: scope }, createElement(Probe))));
    return result;
  };
  return { client, scope, usePage };
}

const saved = { list: adminOrderApi.list, find: adminOrderApi.find, detail: adminOrderCasesApi.detail, cases: orderCasesApi.list };
let ctx: ReturnType<typeof setup>;
test.beforeEach(() => { ctx = setup(); });
test.afterEach(() => {
  adminOrderApi.list = saved.list;
  adminOrderApi.find = saved.find;
  adminOrderCasesApi.detail = saved.detail;
  orderCasesApi.list = saved.cases;
  ctx.scope.dispose();
  ctx.client.clear();
});

test("F08-C #1: concurrent ADMIN list v3 prevents publication of located v2", async () => {
  const { client, scope, usePage } = ctx;
  rememberReviewedCalculation(client, scope, row(1), { caseId: 8 });
  const list = deferred<AdminOrderDto[]>();
  const located = deferred<AdminOrderDto>();
  adminOrderApi.list = () => list.promise;
  adminOrderApi.find = () => located.promise;
  const key = adminOrderKeys.located(1, 10, 42);
  const options = { queryKey: key, structuralSharing: shareLocatedOrder(client, scope),
    queryFn: ({ signal }: { signal: AbortSignal }) => readLocatedOrder(client, scope, 10, 42, signal) };
  const found = expect(client.fetchQuery(options)).rejects.toThrow("устаревшая версия");
  const page = usePage(filter).refetch();
  located.resolve(adminRow(2));
  list.resolve([adminRow(3)]);
  await found;
  expect((await page).data?.rows).toEqual([adminRow(3)]);
  expect(client.getQueryData(key)).toBeUndefined();
  adminOrderApi.find = async () => adminRow(3);
  expect(await client.fetchQuery(options)).toEqual(adminRow(3));
  expect(client.getQueryData(key)).toEqual(adminRow(3));
});

test("F08-C #1: passive ADMIN reviewer shares publication protection during refetch", async () => {
  const { client, scope, usePage } = ctx;
  rememberReviewedCalculation(client, scope, row(2), { caseId: 8 });
  const key = adminOrderKeys.list(1, filter);
  client.setQueryData(key, { rows: [adminRow(2)], serverCount: 1 });
  const gate = deferred<AdminOrderDto[]>();
  adminOrderApi.list = () => gate.promise;
  const pending = usePage(filter).refetch();
  usePage(filter, true);
  gate.resolve([adminRow(1)]);
  expect((await pending).data?.rows).toEqual([adminRow(2)]);
  expect(client.getQueryData(key)).toEqual({ rows: [adminRow(2)], serverCount: 1 });
});

for (const switchAccount of [false, true]) {
  test(`F08-C #1: pending ADMIN reads after ${switchAccount ? "account replacement" : "token refresh"}`, async () => {
    const { client, scope, usePage } = ctx;
    const auth = useAuthStore.getState();
    useAuthStore.setState({ isInitialized: true, isAuthenticated: true, accountRevision: 1 });
    const unbind = bindPrivateDataLifecycle(client, scope, () => {}, () => {});
    try {
      rememberReviewedCalculation(client, scope, row(2), { caseId: 8 });
      const locationKey = adminOrderKeys.located(1, 10, 42);
      const pageKey = adminOrderKeys.list(1, filter);
      const list = deferred<AdminOrderDto[]>();
      const located = deferred<AdminOrderDto>();
      adminOrderApi.list = () => list.promise;
      adminOrderApi.find = () => located.promise;
      const reads = Promise.allSettled([usePage(filter).refetch(), client.fetchQuery({
        queryKey: locationKey, structuralSharing: shareLocatedOrder(client, scope),
        queryFn: ({ signal }) => readLocatedOrder(client, scope, 10, 42, signal),
      })]);
      if (switchAccount) {
        useAuthStore.setState({ isAuthenticated: false });
        useAuthStore.setState({ isAuthenticated: true, accountRevision: 2 });
        client.setQueryData(adminOrderKeys.list(2, filter), { rows: [adminRow(9)], serverCount: 1 });
      } else {
        useAuthStore.setState({ sessionRevision: auth.sessionRevision + 1 });
      }
      list.resolve([adminRow(1)]);
      located.resolve(adminRow(1));
      await reads;
      expect(client.getQueryData(locationKey)).toBeUndefined();
      if (switchAccount) {
        expect(client.getQueryState(locationKey)).toBeUndefined();
        expect(client.getQueryState(pageKey)).toBeUndefined();
        expect(client.getQueryData(adminOrderKeys.list(2, filter))).toEqual({ rows: [adminRow(9)], serverCount: 1 });
      } else {
        expect(client.getQueryState(locationKey)?.status).toBe("error");
        expect(client.getQueryData(pageKey)).toEqual({ rows: [], serverCount: 1 });
        expect(hasCurrentDeliveryVersion(client, scope, row(1))).toBe(false);
      }
    } finally { unbind(); useAuthStore.setState(auth, true); }
  });
}

test("F08-C #5: an incomplete higher ADMIN calculation permits repair at the same version", async () => {
  const { client, scope, usePage } = ctx;
  rememberReviewedCalculation(client, scope, row(1), { caseId: 8 });
  adminOrderApi.list = async () => [{ ...adminRow(2), calculation: null }];
  const page = usePage(filter);
  expect((await page.refetch()).data?.rows[0].calculation).toBeNull();
  expect(hasCurrentDeliveryVersion(client, scope, row(1))).toBe(false);
  adminOrderApi.list = async () => [adminRow(2)];
  expect(await readAdminOrderPage(client, scope, 10, 42, filter, scope.isCurrent)).toEqual(adminRow(2));
  expect((await page.refetch()).data?.rows[0].calculation).toEqual(adminRow(2).calculation);
});

test("F08-C #5: conflicting delivery address or carrier at the same version keeps the reviewed row", async () => {
  const { client, scope, usePage } = ctx;
  const good = adminRow(2);
  rememberReviewedCalculation(client, scope, good, { caseId: 8 });
  adminOrderApi.list = async () => [good];
  const observer = usePage(filter);
  await observer.refetch();
  for (const bad of [{ ...good, deliveryAddress: "Другой адрес" }, { ...good, deliveryCarrier: "OZON" as const }]) {
    adminOrderApi.list = async () => [bad];
    await expect(readAdminOrderPage(client, scope, 10, 42, filter, scope.isCurrent)).rejects.toThrow();
    expect((await observer.refetch()).data?.rows).toEqual([good]);
  }
});

for (const role of ["customer", "seller"] as const) {
  test(`F08-C #6: same-version ${role} refresh survives list GC after ADMIN advances the floor`, async () => {
    const { client, scope, usePage } = ctx;
    rememberReviewedCalculation(client, scope, row(1), { caseId: 8 });
    adminOrderApi.list = async () => [adminRow(2)];
    await usePage(filter).refetch();
    const key = scope.key(role === "customer" ? orderQueryKeys.customerOrders() : orderQueryKeys.sellerOrders());
    const snapshot = { ...row(2), images: [201] };
    let server = [snapshot];
    const options = { queryKey: key, gcTime: 0, staleTime: 0, structuralSharing: shareOrderRows(client, scope, role),
      queryFn: async () => validateOrderRead(client, scope, key, server) };
    await client.fetchQuery(options);
    expect(client.getQueryData(key)).toEqual([snapshot]);
    await expect.poll(() => client.getQueryData(key)).toBeUndefined();
    server = [row(1)];
    await client.fetchQuery(options);
    expect(client.getQueryData(key)).toEqual([snapshot]);
  });
}

test("F08-C #6: a full ADMIN page keeps its server count after a row is hidden", async () => {
  const { client, scope, usePage } = ctx;
  rememberReviewedCalculation(client, scope, row(2), { caseId: 8 });
  adminOrderApi.list = async () => [adminRow(1), ...Array.from({ length: 49 }, (_, i) => ({ ...adminRow(1), orderId: 100 + i }))];
  const page = (await usePage({ ...filter, page: 1 }).refetch()).data;
  expect(page?.serverCount).toBe(50);
  expect(page?.rows).toHaveLength(49);
  expect(page?.rows.some(order => order.orderId === 42)).toBe(false);
});

test("F08-C #2: raw ADMIN OPEN rejects verification and keeps the open-case guard", async () => {
  const { client, scope } = ctx;
  const detail = adminCaseDetailOptions(client, scope, 1, 8);
  adminOrderCasesApi.detail = async () => resolved;
  await client.fetchQuery(detail);
  const queue = adminOrderCaseKeys.list(1, "OPEN", 0);
  client.setQueryData(queue, [{ orderId: 42, caseId: 8, state: "OPEN" }], { updatedAt: Date.now() + 1 });
  adminOrderCasesApi.detail = async () => open;
  await expect(client.fetchQuery(detail)).rejects.toThrow();
  expect(client.getQueryData(detail.queryKey)).toEqual(resolved);
  client.removeQueries({ queryKey: queue, exact: true });
  expect(knownOpenAdminCase(client, 1, 10, 42)).toBe(8);
  adminOrderCasesApi.detail = async () => resolved;
  expect(await client.fetchQuery(detail)).toEqual(resolved);
  expect(knownOpenAdminCase(client, 1, 10, 42)).toBeUndefined();
});

test("F08-C #2: participant delivery verification never turns OPEN cancellation into an empty history", async () => {
  const { client, scope } = ctx;
  const pending: OrderCaseDetail = { ...open, orderCase: { ...open.orderCase, kind: "CANCELLATION_REQUEST" } };
  const closed: OrderCaseDetail = { ...pending, orderCase: { ...pending.orderCase, state: "RESOLVED", version: 1, outcome: "REJECTED" } };
  adminOrderCasesApi.detail = async () => closed;
  await client.fetchQuery(adminCaseDetailOptions(client, scope, 1, 8));
  orderCasesApi.list = async () => [pending];
  await expect(readDeliveryCases(client, scope, 42)).rejects.toThrow();
  expect(orderCaseEvidence(client, scope, 42)?.incomplete).toBe(true);
  orderCasesApi.list = async () => [closed];
  expect(await readDeliveryCases(client, scope, 42)).toEqual([closed]);
  expect(orderCaseEvidence(client, scope, 42)?.incomplete).toBe(false);
});

test("F08-C #7: participant cache publishes the latest verified terminal details even under concurrent reads", async () => {
  const { client, scope } = ctx;
  const key = scope.key(orderQueryKeys.cases(42));
  const first = deferred<OrderCaseDetail[]>();
  const second = deferred<OrderCaseDetail[]>();
  const later = { ...resolved, orderCase: { ...resolved.orderCase, version: 2 }, caseImages: [102, 103] };
  orderCasesApi.list = () => first.promise;
  const share = shareParticipantCases(client, scope, 42);
  const read = client.fetchQuery({ queryKey: key, structuralSharing: share,
    queryFn: ({ signal }) => readParticipantCases(client, scope, 42, signal, true) });
  orderCasesApi.list = () => second.promise;
  const newer = readParticipantCases(client, scope, 42, scope.signal, "evidence")
    .then(rows => client.setQueryData(key, previous => share(previous, rows)));
  first.resolve([resolved]);
  second.resolve([later]);
  await Promise.all([read, newer]);
  expect(client.getQueryData(key)).toEqual([later]);
  expect(orderCaseEvidence(client, scope, 42)?.resolved[0]).toEqual(later);
});

test("F08-C #7: an omitted terminal author stays known and a conflicting author blocks reconciliation", async () => {
  const { client, scope } = ctx;
  adminOrderCasesApi.detail = async () => resolved;
  await client.fetchQuery(adminCaseDetailOptions(client, scope, 1, 8));
  orderCasesApi.list = async () => [{ ...resolved, orderCase: { ...resolved.orderCase, resolvedBy: null } }];
  const raw = await readParticipantCases(client, scope, 42, scope.signal, "evidence");
  expect(raw[0].orderCase?.resolvedBy).toBeNull();
  orderCasesApi.list = async () => [{ ...resolved, orderCase: { ...resolved.orderCase, resolvedBy: 13 } }];
  await expect(readParticipantCases(client, scope, 42, scope.signal, "evidence")).rejects.toThrow();
  expect(orderCaseEvidence(client, scope, 42)?.resolved[0].orderCase?.resolvedBy).toBe(12);
});

test("F08-C follow-up: an incomplete ADMIN detail preserves the author from earlier ADMIN evidence", async () => {
  const { client, scope } = ctx;
  orderCasesApi.list = async () => [{ ...resolved, orderCase: { ...resolved.orderCase, resolvedBy: null } }];
  await readParticipantCases(client, scope, 42, scope.signal, "evidence");
  const adminKey = scope.key(["adminCaseEvidence", 8]);
  const options = adminCaseDetailOptions(client, scope, 1, 8);
  const partial = { ...resolved, buyerId: null };
  adminOrderCasesApi.detail = async () => partial;
  expect((await client.fetchQuery(options)).orderCase?.resolvedBy).toBe(12);
  adminOrderCasesApi.detail = async () => ({ ...partial, orderCase: { ...partial.orderCase, resolvedBy: null } });
  expect((await client.fetchQuery(options)).orderCase?.resolvedBy).toBeNull();
  expect(client.getQueryData<OrderCaseDetail>(adminKey)?.orderCase?.resolvedBy).toBe(12);
  expect(client.getQueryData<OrderCaseDetail>(options.queryKey)?.orderCase?.resolvedBy).toBe(12);
  adminOrderCasesApi.detail = async () => ({ ...resolved, orderCase: { ...resolved.orderCase, resolvedBy: 13 } });
  await expect(client.fetchQuery(options)).rejects.toThrow("противоречат");
  expect(client.getQueryData<OrderCaseDetail>(adminKey)?.orderCase?.resolvedBy).toBe(12);
  expect(orderCaseEvidence(client, scope, 42)?.resolved[0].orderCase?.resolvedBy).toBeNull();
});
