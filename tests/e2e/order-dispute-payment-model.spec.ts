import { expect, test } from "@playwright/test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { QueryClient, QueryClientProvider, onlineManager } from "@tanstack/react-query";
import {
  getDisputePaymentCase, hasDisputePaymentProof, checkDisputeOrderRows, cancellationReserved, competingOrderWrite, caseRejectionCode, orderApi, orderPaymentApi, orderTermsApi, orderCasesApi, orderQueryKeys, orderCaseEvidence, readParticipantCases,
  adminCaseDetailOptions, adminOrderCasesApi, useOrderCasesQuery,
  type ListOrdersDto, type OrderCaseDetail, type OrderStatus,
} from "@/entities/order";
import { caseHttpError } from "./helpers/caseError";
import { imageApi } from "@/entities/image";
import { userKeys } from "@/entities/user";
import { useDisputePayment } from "@/features/order-payment/model/useDisputePayment";
import { bindPrivateDataLifecycle } from "@/app/providers/privateDataLifecycle";
import { useAuthStore } from "@/entities/session/model/authStore";
import { createPrivateScope, PrivateScopeContext } from "@/shared/lib/query";
import { ApiError } from "@/shared/lib/errorHandler";
import { authClient, publicClient } from "@/shared/api";
import { readDeliveryOrder, rememberReviewedCalculation, useCustomerOrders } from "@/entities/order";

const order = (actualStatus: OrderStatus = "DISPUTED") => ({ orderId: 42, termsVersion: 0, paymentProofImageId: 77, actualStatus, product: { sellerId: 10 } }) as ListOrdersDto;
const detail = (): OrderCaseDetail => ({
  orderCase: { id: 8, orderId: 42, kind: "DISPUTE", state: "OPEN", previousOrderStatus: "AWAITING_PAYMENT" },
  buyerId: 1, sellerId: 10, orderStatus: "DISPUTED", paymentProofImageId: 77, caseImages: [], orderImages: [],
});
const access = { userId: 1, role: "customer" as const, inOwnList: true };

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

test("availability requires own buyer order and exactly one identified OPEN DISPUTE from each Java source status", () => {
  for (const previousOrderStatus of ["AWAITING_PREPAYMENT_APPROVAL", "AWAITING_PAYMENT", "AWAITING_PAYMENT_APPROVAL", "ASSEMBLING", "ON_THE_WAY"] as const) {
    const row = { ...detail(), orderCase: { ...detail().orderCase, previousOrderStatus } };
    expect(getDisputePaymentCase(order(), [row], access)).toEqual(row);
  }
  for (const status of ["BOOKED", "AWAITING_PREPAYMENT", "AWAITING_PREPAYMENT_APPROVAL", "AWAITING_PAYMENT", "ASSEMBLING", "ON_THE_WAY", "COMPLETED", "FAILED", "CANCELLED"] as const)
    expect(getDisputePaymentCase(order(status), [detail()], access)).toBeNull();
  for (const bad of [{ ...access, role: "seller" as const }, { ...access, userId: null }, { ...access, userId: 10 }, { ...access, inOwnList: false }])
    expect(getDisputePaymentCase(order(), [detail()], bad)).toBeNull();
  for (const patch of [{ state: "RESOLVED" }, { kind: "CANCELLATION_REQUEST" }, { kind: "PAYMENT_APPEAL" }, { outcome: "BUYER" }, { resolvedBy: 9 }, { previousOrderStatus: "BOOKED" }, { previousOrderStatus: undefined }, { id: undefined }])
    expect(getDisputePaymentCase(order(), [{ ...detail(), orderCase: { ...detail().orderCase, ...patch } } as OrderCaseDetail], access)).toBeNull();
  for (const cases of [[], [detail(), detail()], [{}], [{ ...detail(), buyerId: 2 }], [{ ...detail(), sellerId: 2 }], [{ ...detail(), orderStatus: "FAILED" as const }], [{ ...detail(), orderCase: { ...detail().orderCase, orderId: 43 } }]])
    expect(getDisputePaymentCase(order(), cases, access)).toBeNull();
});

test("recovery matches submitted image in the original dispute, including RESOLVED; upload-only orderImages or status cannot confirm POST", () => {
  expect(hasDisputePaymentProof([{ ...detail(), paymentProofImageId: 101 }], 8, 101)).toBe(false);
  expect(hasDisputePaymentProof([{ ...detail(), caseImages: [101], orderCase: { ...detail().orderCase, state: "RESOLVED" } }], 8, 101)).toBe(true);
  expect(hasDisputePaymentProof([{ ...detail(), orderImages: [101] }], 8, 101)).toBe(false);
  expect(hasDisputePaymentProof([{ ...detail(), caseImages: [101] }], 9, 101)).toBe(false);
  expect(hasDisputePaymentProof([detail()], 8, 101)).toBe(false);
});

test("new private dispute contract uses exact JSON, version zero, optional reason and strict raw order ID", async () => {
  const original = authClient.post, publicPost = publicClient.post;
  let result = { data: "42", status: 200 };
  let calls = 0;
  let reason: string | undefined;
  authClient.post = (async (url, body, config) => {
    calls++;
    expect(url).toBe("/order/42/dispute/payment-evidence");
    expect(body as unknown).toEqual({ expectedVersion: 0, imageId: 101, ...(reason && { reason }) });
    expect(config?.replayAfterRefresh).toBe(false);
    return result;
  }) as typeof authClient.post;
  publicClient.post = async () => { throw new Error("Must use authClient"); };
  const post = () => orderPaymentApi.disputeEvidence(42, { expectedVersion: 0, imageId: 101, reason }, new AbortController().signal);
  try {
    expect(await post()).toBe(42);
    reason = "Чек & ? = +"; expect(await post()).toBe(42);
    for (const data of ["8", "", "null", '"42"', '{"id":42}', "42.0", "42.0000000000000001", "9007199254740993"]) {
      result = { status: 200, data }; await expect(post()).rejects.toThrow();
    }
    result = { status: 201, data: "42" }; await expect(post()).rejects.toThrow();
    expect(calls).toBe(11);
  } finally { authClient.post = original; publicClient.post = publicPost; }
});

function setup(gcTime = Infinity) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, gcTime }, mutations: { retry: 2 } } });
  const scope = createPrivateScope(1, () => true);
  client.setQueryDefaults(scope.key(userKeys.profile()), { gcTime: Infinity });
  client.setQueryData(scope.key(userKeys.profile()), { id: 1 });
  const capture = (id = 42, available = true, shownOrder = { ...order(), orderId: id }, shownCases = [detail()]) => {
    let hook!: ReturnType<typeof useDisputePayment>;
    function Probe() { hook = useDisputePayment(shownOrder, shownCases, "customer", available); return null; }
    renderToString(createElement(QueryClientProvider, { client }, createElement(PrivateScopeContext.Provider, { value: scope }, createElement(Probe))));
    return hook;
  };
  const original = { orders: orderApi.getCustomerOrders, cases: orderCasesApi.list, upload: imageApi.saveOrderImage, post: orderPaymentApi.disputeEvidence, history: orderTermsApi.disputeHistory };
  const state = { orders: [order()], cases: [detail()], events: [] as Awaited<ReturnType<typeof orderTermsApi.disputeHistory>>, posts: 0, uploads: 0, readsFail: false };
  orderApi.getCustomerOrders = async () => { if (state.readsFail) throw new Error("GET failed"); return state.orders; };
  orderCasesApi.list = async () => { if (state.readsFail) throw new Error("GET failed"); return state.cases; };
  imageApi.saveOrderImage = async () => { state.uploads++; return [101]; };
  orderTermsApi.disputeHistory = async () => state.events;
  const record = () => {
    state.orders[0].termsVersion = 1;
    state.orders[0].paymentProofImageId = 101;
    Object.assign(state.cases[0], { caseImages: [101], paymentProofImageId: 101 });
    state.events.push({ id: 7, kind: "DISPUTE_PAYMENT_EVIDENCE", actor: 1, imageId: 101, expectedVersion: 0, reason: "Чек & ? = +" });
  };
  orderPaymentApi.disputeEvidence = async () => { state.posts++; record(); return 42; };
  const begin = () => {
    const hook = capture(); hook.start(); hook.setComment("Чек & ? = +"); hook.setFile(new File(["png"], "proof.png")); return hook;
  };
  const restore = () => {
    orderApi.getCustomerOrders = original.orders; orderPaymentApi.disputeEvidence = original.post; orderTermsApi.disputeHistory = original.history;
    orderCasesApi.list = original.cases; imageApi.saveOrderImage = original.upload; client.clear(); scope.dispose();
  };
  return { client, scope, capture, state, begin, restore, record };
}

test("one operation survives concurrent instances and pending remount; accepted POST plus failed GET remains accepted and cannot repeat", async () => {
  const ctx = setup(); let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
  orderPaymentApi.disputeEvidence = async () => { ctx.state.posts++; await gate; ctx.state.readsFail = true; return 42; };
  try {
    const first = ctx.begin(); const pending = first.submit();
    await expect.poll(() => ctx.state.posts).toBe(1);
    expect(ctx.capture().state.busy).toBe(true); await ctx.capture().submit(); expect(ctx.state.posts).toBe(1);
    release(); await pending;
    const restored = ctx.capture(); expect(restored.state).toMatchObject({ outcome: "accepted", checked: false, imageId: 101, comment: "Чек & ? = +", busy: false });
    await restored.submit(); expect(ctx.state.posts).toBe(1);
    ctx.state.readsFail = false; ctx.record(); await restored.checkResult();
    expect(ctx.capture().state.checked).toBe(true); expect(ctx.state.orders[0].actualStatus).toBe("DISPUTED");
    expect(ctx.capture(43).state.imageId).toBeNull(); expect(ctx.state.uploads).toBe(1);
  } finally { release(); ctx.restore(); }
});

for (const failure of [new ApiError("Lost", "NETWORK_ERROR"), new ApiError("Timeout", "TIMEOUT"), new ApiError("Server error", "SERVER_ERROR", 500), new ApiError("Timeout", "TIMEOUT", 408)])
  test(`ambiguous ${failure.code}/${failure.statusCode}: negative GET never authorizes retry; same proof later confirms`, async () => {
    const ctx = setup();
    orderPaymentApi.disputeEvidence = async () => { ctx.state.posts++; ctx.state.cases[0].orderImages = [101]; throw failure; };
    try {
      await ctx.begin().submit(); expect(ctx.capture().state.outcome, ctx.capture().state.message).toBe("unknown");
      const restored = ctx.capture(); await restored.checkResult(); await restored.submit(); expect(ctx.state.posts).toBe(1);
      expect(ctx.capture().state.outcome).toBe("unknown");
      ctx.state.orders = [order("FAILED")]; ctx.state.cases = [{ ...detail(), orderStatus: "FAILED", caseImages: [101], orderCase: { ...detail().orderCase, state: "RESOLVED", outcome: "BUYER" } }]; ctx.record();
      await restored.checkResult(); expect(ctx.capture().state).toMatchObject({ outcome: "accepted", checked: true });
      expect(ctx.state.posts).toBe(1); expect(ctx.state.uploads).toBe(1);
    } finally { ctx.restore(); }
  });

test("known rejection with failed GET blocks retry until fresh read; reuses uploaded image and preserves input", async () => {
  const ctx = setup();
  orderPaymentApi.disputeEvidence = async () => { ctx.state.posts++; ctx.state.readsFail = true; throw caseHttpError(400, "ORDER_PAYMENT_INVALID"); };
  try {
    await ctx.begin().submit(); expect(ctx.capture().state.outcome).toBe("rejected"); await ctx.capture().submit(); expect(ctx.state.posts).toBe(1);
    ctx.state.readsFail = false; await ctx.capture().checkResult(); expect(ctx.capture().state.outcome).toBe("draft");
    await ctx.capture().submit(); expect(ctx.state.posts).toBe(2); expect(ctx.state.uploads).toBe(1);
  } finally { ctx.restore(); }
});

test("offline operation fails immediately without leaving a queued POST to run after remount or reconnect", async () => {
  const ctx = setup(); const online = onlineManager.isOnline();
  orderPaymentApi.disputeEvidence = async () => { ctx.state.posts++; throw new ApiError("Offline", "NETWORK_ERROR"); };
  try {
    const hook = ctx.begin(); onlineManager.setOnline(false);
    await hook.submit();
    expect(ctx.capture().state).toMatchObject({ outcome: "draft", busy: false, imageId: null });
    onlineManager.setOnline(true); await Promise.resolve(); expect(ctx.state.posts).toBe(0); expect(ctx.state.uploads).toBe(0);
  } finally { onlineManager.setOnline(online); ctx.restore(); }
});

test("fresh preflight rejects stale cache, foreign buyer and replaced dispute; resolution during upload prevents POST", async () => {
  const ctx = setup();
  try {
    const hook = ctx.begin(); ctx.client.setQueryData(ctx.scope.key(orderQueryKeys.customerOrders()), [order()]);
    ctx.state.orders = [order("FAILED")]; await hook.submit(); expect(ctx.state.posts).toBe(0); expect(ctx.state.uploads).toBe(0);
    ctx.state.orders = [order()]; ctx.state.cases = [{ ...detail(), buyerId: 999 }]; await hook.submit(); expect(ctx.state.posts).toBe(0);
    ctx.state.cases = [{ ...detail(), orderCase: { ...detail().orderCase, id: 9 } }]; await hook.submit(); expect(ctx.state.uploads).toBe(0);
    ctx.state.cases = [{ ...detail(), orderCase: { ...detail().orderCase, createdAt: "2026-12-10T12:15:00Z" } }];
    await hook.submit();
    expect(ctx.state.uploads).toBe(0);
    expect(ctx.state.posts).toBe(0);
    ctx.state.cases.push({ ...detail(), orderCase: { ...detail().orderCase, id: 9, state: "RESOLVED", resolvedAt: "2026-12-10T12:00:00Z" } });
    // Пользователь обновил историю после снятия противоречия. Резерв сам не запускает запись.
    await readParticipantCases(ctx.client, ctx.scope, 42, ctx.scope.signal);
    imageApi.saveOrderImage = async () => { ctx.state.uploads++; ctx.state.orders = [order("FAILED")]; ctx.state.cases = [{ ...detail(), orderStatus: "FAILED", orderCase: { ...detail().orderCase, state: "RESOLVED" } }]; return [101]; };
    await hook.submit(); expect(ctx.state.posts).toBe(0); expect(ctx.capture().state.imageId).toBe(101);
  } finally { ctx.restore(); }
});

test("refresh preserves operation; late POST after account teardown cannot recreate private data; unrelated queries stay fresh", async () => {
  const ctx = setup(); const auth = useAuthStore.getState();
  useAuthStore.setState({ isInitialized: true, isAuthenticated: true, accountRevision: 1 });
  const unbind = bindPrivateDataLifecycle(ctx.client, ctx.scope, () => {}, () => {});
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
  orderPaymentApi.disputeEvidence = async () => { ctx.state.posts++; await gate; return 42; };
  try {
    ctx.client.setQueryData(["catalog"], ["unchanged"]);
    const pending = ctx.begin().submit(); await expect.poll(() => ctx.state.posts).toBe(1);
    useAuthStore.setState({ sessionRevision: auth.sessionRevision + 1 }); expect(ctx.capture().state.imageId).toBe(101);
    useAuthStore.setState({ accountRevision: 2 }); release(); await pending;
    expect(ctx.client.getQueryCache().getAll().map(query => query.queryKey)).toEqual([["catalog"]]);
    expect(ctx.client.getQueryState(["catalog"])?.isInvalidated).toBe(false);
  } finally { release(); unbind(); ctx.restore(); useAuthStore.setState(auth, true); }
});

for (const phase of ["before upload", "after upload", "disconnect during upload"] as const) test(`F08-C prevents stale writes ${phase}`, async () => {
  const ctx = setup(); const connected = onlineManager.isOnline();
  try {
    if (phase === "before upload") ctx.state.orders[0].termsVersion = 1;
    imageApi.saveOrderImage = async () => {
      ctx.state.uploads++;
      if (phase === "after upload") ctx.state.orders[0].termsVersion = 1;
      if (phase === "disconnect during upload") { onlineManager.setOnline(false); onlineManager.setOnline(true); }
      return [101];
    };
    await ctx.begin().submit();
    expect(ctx.state.posts).toBe(0); expect(ctx.state.uploads).toBe(phase === "before upload" ? 0 : 1);
    expect(ctx.capture().state.file?.name).toBe("proof.png");
  } finally { onlineManager.setOnline(connected); ctx.restore(); }
});

test("F08-C strictly classifies Java errors and requires a higher version after stale", async () => {
  const ctx = setup();
  try {
    for (const [status, code] of [[400, "ORDER_PAYMENT_INVALID"], [404, "IMAGE_NOT_FOUND"], [409, "ORDER_TERMS_STALE"]] as const) {
      expect(caseRejectionCode(caseHttpError(status, code), "disputeEvidence")).toBe(code);
      expect(caseRejectionCode(caseHttpError(503, code), "disputeEvidence")).toBeUndefined();
    }
    expect(caseRejectionCode(caseHttpError(400, "INVALID_REQUEST"), "disputeEvidence")).toBeUndefined();
    orderPaymentApi.disputeEvidence = async () => { ctx.state.posts++; throw caseHttpError(409, "ORDER_TERMS_STALE"); };
    await ctx.begin().submit(); await ctx.capture().submit();
    expect(ctx.capture().state.outcome).toBe("rejected"); expect(ctx.state.posts).toBe(1);
    ctx.state.orders[0].termsVersion = 1;
    await ctx.capture().checkResult();
    expect(ctx.capture().state).toMatchObject({ outcome: "draft", version: 1, imageId: null });
    expect(ctx.state.posts).toBe(1);
  } finally { ctx.restore(); }
});

test("F08-C ambiguity survives a failed control GET and collection of ordinary query data", async () => {
  const ctx = setup(10);
  try {
    orderPaymentApi.disputeEvidence = async () => {
      ctx.state.posts++; ctx.record();
      ctx.state.events.push({ ...ctx.state.events[0], id: 8 }); ctx.state.readsFail = true;
      throw caseHttpError(503, "ORDER_PAYMENT_INVALID");
    };
    await ctx.begin().submit();
    const ordinary = ctx.scope.key(["ordinary"]);
    ctx.client.setQueryData(ordinary, true);
    await expect.poll(() => ctx.client.getQueryState(ordinary)).toBeUndefined();
    expect(ctx.capture().state).toMatchObject({ outcome: "unknown", ambiguous: true });
    ctx.state.readsFail = false; ctx.state.events.pop();
    await ctx.capture().checkResult(); await ctx.capture().submit();
    expect(ctx.capture().state).toMatchObject({ outcome: "unknown", checked: false });
    expect(ctx.state.posts).toBe(1);
  } finally { ctx.restore(); }
});

test("F08-C correlates a later replacement and rejects old or inconsistent events", async () => {
  const ctx = setup();
  try {
    ctx.state.events.push({ id: 4, actor: 1, kind: "DISPUTE_PAYMENT_EVIDENCE", expectedVersion: 0, imageId: 101, reason: "Чек & ? = +" });
    orderPaymentApi.disputeEvidence = async () => { ctx.state.posts++; throw new Error("Malformed 200"); };
    await ctx.begin().submit();
    ctx.record();
    const ours = ctx.state.events.pop()!;
    await ctx.capture().checkResult(); expect(ctx.capture().state.checked).toBe(false);
    ctx.state.events.push({ ...ours, actor: 2 });
    await ctx.capture().checkResult(); expect(ctx.capture().state.checked).toBe(false);
    ctx.state.events.pop(); ctx.state.events.push(ours, { ...ours, id: 8, expectedVersion: 1, imageId: 102 });
    Object.assign(ctx.state.orders[0], { termsVersion: 2, paymentProofImageId: 102 });
    Object.assign(ctx.state.cases[0], { caseImages: [101, 102], paymentProofImageId: 102 });
    await ctx.capture().checkResult(); expect(ctx.capture().state.checked).toBe(true);
    expect(ctx.state.posts).toBe(1);
  } finally { ctx.restore(); }
});

test("F08-C recovery requires no open case after a terminal dispute decision", async () => {
  const ctx = setup();
  try {
    orderPaymentApi.disputeEvidence = async () => { ctx.state.posts++; throw caseHttpError(503, "ORDER_PAYMENT_INVALID"); };
    await ctx.begin().submit();
    ctx.record();
    ctx.state.orders[0].actualStatus = "FAILED";
    const resolved = ctx.state.cases[0];
    resolved.orderStatus = "FAILED";
    Object.assign(resolved.orderCase!, { state: "RESOLVED", outcome: "BUYER" });
    const competingCase: OrderCaseDetail = {
      ...detail(),
      orderStatus: "FAILED",
      paymentProofImageId: 101,
      orderCase: { ...detail().orderCase, id: 9, kind: "CANCELLATION_REQUEST" },
    };
    const list = orderCasesApi.list;
    orderCasesApi.list = async (...args) => [...await list(...args), competingCase];
    await ctx.capture().checkResult();
    expect(ctx.capture().state).toMatchObject({ outcome: "unknown", checked: false });
    orderCasesApi.list = async (...args) => [...await list(...args), {
      ...competingCase,
      orderCase: { ...competingCase.orderCase, state: "RESOLVED", outcome: "REJECTED" },
    }];
    await ctx.capture().checkResult();
    expect(ctx.capture().state).toMatchObject({ outcome: "accepted", checked: true });
    expect(ctx.state.posts).toBe(1);
  } finally { ctx.restore(); }
});

test("F08-C selecting a new file discards the previous upload ID", async () => {
  const ctx = setup();
  const uploads: string[] = [];
  const sentImages: number[] = [];
  try {
    imageApi.saveOrderImage = async file => {
      uploads.push(file.name);
      if (uploads.length === 1) ctx.state.readsFail = true;
      return [100 + uploads.length];
    };
    orderPaymentApi.disputeEvidence = async (_id, request) => {
      sentImages.push(request.imageId);
      return 42;
    };
    await ctx.begin().submit();
    expect(ctx.capture().state).toMatchObject({ outcome: "draft", imageId: 101 });
    expect(sentImages).toEqual([]);
    ctx.state.readsFail = false;
    const restored = ctx.capture();
    restored.setFile(new File(["new png"], "replacement.png"));
    expect(ctx.capture().state).toMatchObject({ imageId: null, comment: "Чек & ? = +" });
    await restored.submit();
    expect(uploads).toEqual(["proof.png", "replacement.png"]);
    expect(sentImages).toEqual([102]);
  } finally { ctx.restore(); }
});

test("F08-C incompatible reserves in both orders, independent order and unresolved POST", async () => {
  const ctx = setup();
  try {
    const hook = ctx.begin();
    for (const [key, value] of [
      [["orderCaseCreate", 42], { rejection: "ORDER_CASE_ALREADY_OPEN" }],
      [orderQueryKeys.cancelAttempt(42), { recovery: "unknown" }],
      [orderQueryKeys.reviewAttempt(42), { blocked: true }],
      [orderQueryKeys.adminReviewAttempt(10, 42), { blocked: true }],
      [["customerPaymentAttempt", 42, 1, "full"], { phase: "unknown" }],
      [["deliveryAttempt", "seller", 42], { phase: "unknown" }],
      [["orderCaseCreate", 42], { busy: true }],
    ] as const) {
      const queryKey = ctx.scope.key(key); ctx.client.setQueryData(queryKey, value);
      await hook.submit(); expect(ctx.state.uploads).toBe(0); expect(ctx.state.posts).toBe(0);
      expect(ctx.client.getQueryData(queryKey)).toEqual(value);
      ctx.client.removeQueries({ queryKey, exact: true });
    }
    orderPaymentApi.disputeEvidence = async () => { ctx.state.posts++; throw new Error("Network"); };
    const pending = hook.submit();
    expect(competingOrderWrite(ctx.client, ctx.scope, 42, 10, 1)).toBe(true);
    expect(cancellationReserved(ctx.client, ctx.scope, 43)).toBe(false);
    await pending;
    expect(cancellationReserved(ctx.client, ctx.scope, 42)).toBe(true);
    expect(competingOrderWrite(ctx.client, ctx.scope, 42, 10, 1, { create: "DISPUTE" })).toBe(true);
    expect(ctx.state.posts).toBe(1);
  } finally { ctx.restore(); }
});

test("F08-C late GET cannot replace confirmed version, proof or evidence membership", async () => {
  const ctx = setup();
  try {
    await ctx.begin().submit();
    expect(ctx.capture().state.checked).toBe(true);
    expect(() => checkDisputeOrderRows(ctx.client, ctx.scope, [order()])).toThrow();
    expect(() => checkDisputeOrderRows(ctx.client, ctx.scope, [{ ...order(), termsVersion: 1 }])).toThrow();
    expect(checkDisputeOrderRows(ctx.client, ctx.scope, ctx.state.orders)).toEqual(ctx.state.orders);
    ctx.state.cases[0].caseImages = [];
    await expect(readParticipantCases(ctx.client, ctx.scope, 42, ctx.scope.signal)).rejects.toThrow();
    expect(ctx.state.posts).toBe(1);
  } finally { ctx.restore(); }
});

test("F08-C private user changes or original case is replaced during upload", async () => {
  for (const change of ["buyer", "case"] as const) {
    const ctx = setup();
    try {
      imageApi.saveOrderImage = async () => {
        ctx.state.uploads++;
        if (change === "buyer") ctx.client.setQueryData(ctx.scope.key(userKeys.profile()), { id: 2 });
        else ctx.state.cases = [
          { ...detail(), orderCase: { ...detail().orderCase, state: "RESOLVED", outcome: "BUYER" } },
          { ...detail(), orderCase: { ...detail().orderCase, id: 9 } },
        ];
        return [101];
      };
      await ctx.begin().submit();
      expect({ uploads: ctx.state.uploads, posts: ctx.state.posts }).toEqual({ uploads: 1, posts: 0 });
      if (change === "case") expect(ctx.capture().state).toMatchObject({ caseId: 8, imageId: 101 });
    } finally { ctx.restore(); }
  }
});

test("review: late OPEN after a cached RESOLVED cannot authorize upload or POST", async () => {
  const ctx = setup();
  const late = deferred<OrderCaseDetail[]>();
  const started = deferred<void>();
  orderCasesApi.list = async () => { started.resolve(); return late.promise; };
  const key = ctx.scope.key(orderQueryKeys.cases(42));
  try {
    const pending = ctx.begin().submit();
    await started.promise;
    const terminal = { ...detail(), orderCase: { ...detail().orderCase, state: "RESOLVED" as const, outcome: "BUYER" as const }, orderStatus: "FAILED" as const };
    ctx.client.setQueryData(key, [terminal]);
    late.resolve([detail()]);
    await pending;
    expect({ uploads: ctx.state.uploads, posts: ctx.state.posts }).toEqual({ uploads: 0, posts: 0 });
    expect(ctx.client.getQueryData(key)).toEqual([terminal]);
  } finally { late.resolve([]); ctx.restore(); }
});

for (const reverse of [false, true]) {
  test(`F08-C #3: unverified mixed history blocks upload and POST in row order ${reverse ? 2 : 1}`, async () => {
    const ctx = setup();
    const other: OrderCaseDetail = { ...detail(), orderCase: { ...detail().orderCase, id: 9,
      kind: "CANCELLATION_REQUEST", state: "RESOLVED", outcome: "REJECTED" } };
    try {
      ctx.state.cases = reverse ? [other, detail()] : [detail(), other];
      await ctx.begin().submit();
      expect({ uploads: ctx.state.uploads, posts: ctx.state.posts }).toEqual({ uploads: 0, posts: 0 });
      expect(orderCaseEvidence(ctx.client, ctx.scope, 42)).toMatchObject({ incomplete: true, resolved: [] });
    } finally { ctx.restore(); }
  });
}

test("F08-C #3: case timestamps permit a new dispute with a lower ID", async () => {
  const ctx = setup();
  const active: OrderCaseDetail = { ...detail(), orderCase: { ...detail().orderCase, createdAt: "2026-12-10T12:15:00Z" } };
  const older: OrderCaseDetail = { ...detail(), orderCase: { ...detail().orderCase, id: 99,
    kind: "CANCELLATION_REQUEST", state: "RESOLVED", outcome: "REJECTED", resolvedAt: "2026-12-10T12:00:00Z" } };
  try {
    ctx.state.cases = [active, older];
    orderPaymentApi.disputeEvidence = async () => { ctx.state.posts++; ctx.record(); older.paymentProofImageId = 101; return 42; };
    const form = ctx.capture(42, true, order(), ctx.state.cases);
    form.start();
    form.setComment("Чек & ? = +");
    form.setFile(new File(["receipt"], "receipt.png"));
    await form.submit();
    expect({ uploads: ctx.state.uploads, posts: ctx.state.posts }).toEqual({ uploads: 1, posts: 1 });
    expect(ctx.capture().state).toMatchObject({ outcome: "accepted", checked: true });
  } finally { ctx.restore(); }
});

test("F08-C #3: invalid terminal SELLER never prevents recovery after a valid BUYER resolution", async () => {
  const ctx = setup();
  orderPaymentApi.disputeEvidence = async () => { ctx.state.posts++; throw new Error("Lost response"); };
  try {
    await ctx.begin().submit();
    ctx.record();
    ctx.state.orders[0].actualStatus = "FAILED";
    const invalid: OrderCaseDetail = { ...ctx.state.cases[0], orderStatus: "FAILED",
      orderCase: { ...detail().orderCase, state: "RESOLVED", outcome: "SELLER" } };
    ctx.state.cases = [invalid];
    await ctx.capture().checkResult();
    expect(ctx.capture().state).toMatchObject({ outcome: "unknown", checked: false });
    expect(orderCaseEvidence(ctx.client, ctx.scope, 42)?.resolved).toEqual([]);
    ctx.state.cases = [{ ...invalid, orderCase: { ...invalid.orderCase, outcome: "BUYER" } }];
    await ctx.capture().checkResult();
    expect(ctx.capture().state).toMatchObject({ outcome: "accepted", checked: true });
    expect(orderCaseEvidence(ctx.client, ctx.scope, 42)?.resolved[0].orderCase?.outcome).toBe("BUYER");
    expect({ uploads: ctx.state.uploads, posts: ctx.state.posts }).toEqual({ uploads: 1, posts: 1 });
  } finally { ctx.restore(); }
});

test("F08-C follow-up: contradictory SELLER for a shipped dispute cannot poison BUYER recovery", async () => {
  const ctx = setup();
  const shipped: OrderCaseDetail = { ...detail(), orderCase: { ...detail().orderCase, previousOrderStatus: "ON_THE_WAY", version: 0 } };
  ctx.state.cases = [shipped];
  orderPaymentApi.disputeEvidence = async () => { ctx.state.posts++; throw new Error("Lost response"); };
  try {
    const form = ctx.capture(42, true, order(), [shipped]);
    form.start();
    form.setComment("Чек & ? = +");
    form.setFile(new File(["receipt"], "receipt.png"));
    await form.submit();
    ctx.record();
    ctx.state.orders[0].actualStatus = "FAILED";
    const seller: OrderCaseDetail = { ...shipped, orderStatus: "COMPLETED",
      orderCase: { ...shipped.orderCase, version: 1, state: "RESOLVED", outcome: "SELLER" } };
    for (const orderStatus of ["COMPLETED", "FAILED"] as const) {
      ctx.state.cases = [{ ...seller, orderStatus }];
      if (orderStatus === "FAILED") await readParticipantCases(ctx.client, ctx.scope, 42, ctx.scope.signal, true);
      await ctx.capture().checkResult();
      expect(ctx.capture().state).toMatchObject({ outcome: "unknown", checked: false });
      expect(orderCaseEvidence(ctx.client, ctx.scope, 42)?.resolved).toEqual([]);
      expect(cancellationReserved(ctx.client, ctx.scope, 42, { evidenceOwner: { caseId: 8 } })).toBe(true);
    }
    ctx.state.cases = [{ ...seller, orderStatus: "FAILED", orderCase: { ...seller.orderCase, outcome: "BUYER" } }];
    await ctx.capture().checkResult();
    expect(ctx.capture().state).toMatchObject({ outcome: "accepted", checked: true });
    expect(orderCaseEvidence(ctx.client, ctx.scope, 42)?.resolved[0].orderCase?.outcome).toBe("BUYER");
    expect([ctx.state.uploads, ctx.state.posts]).toEqual([1, 1]);
  } finally { ctx.restore(); }
});

test("F08-C final: only a fresh order read can confirm the pending dispute across case readers", async () => {
  const ctx = setup();
  const shipped: OrderCaseDetail = { ...detail(), orderCase: { ...detail().orderCase, previousOrderStatus: "ON_THE_WAY", version: 0 } };
  ctx.state.cases = [shipped];
  ctx.client.setQueryData(["admin", 1, "access"], { role: "ADMIN" });
  let background!: ReturnType<typeof useOrderCasesQuery>;
  function Probe() { background = useOrderCasesQuery(42); return null; }
  const originalDetail = adminOrderCasesApi.detail;
  const admin = adminCaseDetailOptions(ctx.client, ctx.scope, 1, 8);
  const factsKey = ctx.scope.key(["adminCaseEvidence", 8]);
  const displayKey = ctx.scope.key(orderQueryKeys.cases(42));
  orderPaymentApi.disputeEvidence = async () => { ctx.state.posts++; throw new Error("Lost response"); };
  try {
    const form = ctx.capture(42, true, order(), [shipped]);
    form.start();
    form.setComment("Чек & ? = +");
    form.setFile(new File(["receipt"], "receipt.png"));
    await form.submit();
    ctx.record();
    ctx.state.orders[0].actualStatus = "FAILED";
    const seller: OrderCaseDetail = { ...ctx.state.cases[0], orderStatus: "COMPLETED",
      orderCase: { ...shipped.orderCase, version: 1, state: "RESOLVED", outcome: "SELLER" } };
    ctx.state.cases = [seller];
    await ctx.capture().checkResult();
    expect(ctx.capture().state).toMatchObject({ outcome: "unknown", checked: false });
    expect(orderCaseEvidence(ctx.client, ctx.scope, 42)?.resolved).toEqual([]);

    let orderReads = 0;
    orderApi.getCustomerOrders = async () => { orderReads++; return ctx.state.orders; };
    renderToString(createElement(QueryClientProvider, { client: ctx.client },
      createElement(PrivateScopeContext.Provider, { value: ctx.scope }, createElement(Probe))));
    expect((await background.refetch({ throwOnError: true })).data?.[0].orderCase?.state).toBe("OPEN");
    await expect(readParticipantCases(ctx.client, ctx.scope, 42, ctx.scope.signal)).rejects.toThrow();
    for (const candidate of [seller, { ...seller, buyerId: null }]) {
      adminOrderCasesApi.detail = async () => candidate;
      await expect(ctx.client.fetchQuery(admin)).rejects.toThrow("сверки");
      expect(ctx.client.getQueryData(factsKey)).toBeUndefined();
    }

    // Даже при позднем OPEN показанный ранее терминальный DTO не становится доказательством.
    ctx.client.setQueryData(displayKey, [seller]);
    ctx.state.cases = [shipped];
    expect((await background.refetch({ throwOnError: true })).data?.[0].orderCase?.state).toBe("OPEN");
    expect(orderCaseEvidence(ctx.client, ctx.scope, 42)).toMatchObject({ resolved: [], incomplete: false });
    expect(cancellationReserved(ctx.client, ctx.scope, 42, { evidenceOwner: { caseId: 8 } })).toBe(true);

    const buyer: OrderCaseDetail = { ...seller, orderStatus: "FAILED", orderCase: { ...seller.orderCase, outcome: "BUYER" } };
    ctx.state.cases = [buyer];
    await background.refetch({ throwOnError: true });
    expect(orderCaseEvidence(ctx.client, ctx.scope, 42)?.resolved).toEqual([]);
    expect(orderReads).toBe(0);
    await ctx.capture().checkResult();
    expect(ctx.capture().state).toMatchObject({ outcome: "accepted", checked: true });
    expect(orderCaseEvidence(ctx.client, ctx.scope, 42)?.resolved[0].orderCase?.outcome).toBe("BUYER");
    expect([ctx.state.uploads, ctx.state.posts]).toEqual([1, 1]);

    const historical: OrderCaseDetail = { ...buyer, orderStatus: "DISPUTED" };
    ctx.state.cases = [historical];
    adminOrderCasesApi.detail = async () => historical;
    expect(await ctx.client.fetchQuery(admin)).toEqual(historical);
    expect((await background.refetch({ throwOnError: true })).data?.[0].orderCase?.outcome).toBe("BUYER");
  } finally { adminOrderCasesApi.detail = originalDetail; ctx.restore(); }
});

for (const acceptedByHttp of [false, true]) {
  test(`F08-C #4: omitted joint image owner cannot confirm ${acceptedByHttp ? "HTTP-accepted" : "unknown"} evidence`, async () => {
    const ctx = setup();
    orderPaymentApi.disputeEvidence = async () => {
      ctx.state.posts++;
      if (!acceptedByHttp) throw new Error("Lost response");
      return 42;
    };
    const expected = acceptedByHttp ? "accepted" : "unknown";
    try {
      await ctx.begin().submit();
      ctx.record();
      ctx.state.events.push({ ...ctx.state.events[0], id: 8, expectedVersion: 1, imageId: 102 });
      Object.assign(ctx.state.orders[0], { termsVersion: 2, paymentProofImageId: 102 });
      Object.assign(ctx.state.cases[0], { caseImages: [101, 102], paymentProofImageId: 102 });
      const sibling: OrderCaseDetail = { ...detail(), paymentProofImageId: 102, caseImages: [102],
        orderCase: { ...detail().orderCase, id: 5, previousOrderStatus: "ON_THE_WAY", state: "RESOLVED", outcome: "BUYER",
          resolvedAt: "2026-12-10T12:00:00Z" } };
      ctx.state.cases[0].orderCase!.createdAt = "2026-12-10T12:15:00Z";
      ctx.state.cases.push(sibling);
      await ctx.capture().checkResult();
      expect(ctx.capture().state).toMatchObject({ outcome: expected, checked: false });
      ctx.state.cases = [ctx.state.cases[0]];
      await ctx.capture().checkResult();
      expect(ctx.capture().state).toMatchObject({ outcome: expected, checked: false });
      expect(orderCaseEvidence(ctx.client, ctx.scope, 42)?.imageOwners).toContainEqual({ caseId: 5, imageIds: [102] });
      expect(cancellationReserved(ctx.client, ctx.scope, 42, { evidenceOwner: { caseId: 8 }, sellerId: 10, buyerId: 1 })).toBe(true);
      expect({ uploads: ctx.state.uploads, posts: ctx.state.posts }).toEqual({ uploads: 1, posts: 1 });
    } finally { ctx.restore(); }
  });
}

for (const mode of ["OPEN outcome", "resolution comment", "repeat image", "shared original", "shared replacement", "version gap", "intervening write", "valid replacement"] as const) {
  test(`review: recovery after lost POST, ${mode}`, async () => {
    const ctx = setup();
    orderPaymentApi.disputeEvidence = async () => { ctx.state.posts++; throw new Error("Lost response"); };
    try {
      await ctx.begin().submit();
      ctx.record();
      const last = mode === "repeat image" ? 101 : 102;
      ctx.state.events.push({ ...ctx.state.events[0], id: 8, expectedVersion: mode === "version gap" ? 2 : 1, imageId: last });
      Object.assign(ctx.state.orders[0], { termsVersion: 2, paymentProofImageId: last });
      Object.assign(ctx.state.cases[0], { paymentProofImageId: last, caseImages: [101, 102] });
      if (mode === "intervening write") ctx.state.events.push({ ...ctx.state.events[0], id: 9, kind: "DELIVERY_CHANGED" });
      if (mode === "OPEN outcome") ctx.state.cases[0].orderCase!.outcome = "BUYER";
      if (mode === "resolution comment") ctx.state.cases[0].orderCase!.resolutionComment = "Завершено";
      if (mode.startsWith("shared")) ctx.state.cases.push({ ...ctx.state.cases[0], caseImages: [mode === "shared original" ? 101 : 102],
        orderCase: { ...detail().orderCase, id: 5, kind: "CANCELLATION_REQUEST", state: "RESOLVED", outcome: "REJECTED" } });
      await ctx.capture().checkResult();
      const valid = mode === "valid replacement";
      expect(ctx.capture().state).toMatchObject({ outcome: valid ? "accepted" : "unknown", checked: valid });
      expect(cancellationReserved(ctx.client, ctx.scope, 42, { evidenceOwner: { caseId: 8 }, sellerId: 10, buyerId: 1 })).toBe(!valid);
      await ctx.capture().submit();
      if (mode === "OPEN outcome" || mode === "resolution comment") {
        Object.assign(ctx.state.cases[0].orderCase!, { outcome: null, resolutionComment: null });
        await ctx.capture().checkResult();
        expect(ctx.capture().state).toMatchObject({ outcome: "accepted", checked: true });
      }
      expect({ uploads: ctx.state.uploads, posts: ctx.state.posts }).toEqual({ uploads: 1, posts: 1 });
    } finally { ctx.restore(); }
  });
}

test("review: alternate delivery writer cannot publish an older protected row or return it as fresh", async () => {
  const ctx = setup();
  const previous = orderApi.getSellerOrders;
  const late = deferred<ListOrdersDto[]>();
  const started = deferred<void>();
  const key = ctx.scope.key(orderQueryKeys.sellerOrders());
  try {
    orderApi.getSellerOrders = async () => { started.resolve(); return late.promise; };
    const pending = readDeliveryOrder(ctx.client, ctx.scope, 42);
    await started.promise;
    const protectedRow = { ...order(), termsVersion: 2, paymentProofImageId: 102 };
    ctx.client.setQueryData(key, [protectedRow]);
    rememberReviewedCalculation(ctx.client, ctx.scope, protectedRow, { caseId: 8, imageId: 102 });
    late.resolve([{ ...order(), termsVersion: 1 }]);
    await expect(pending).rejects.toThrow();
    expect(ctx.client.getQueryData(key)).toEqual([protectedRow]);
    const higher = { ...protectedRow, termsVersion: 3, paymentProofImageId: 103 };
    orderApi.getSellerOrders = async () => [higher];
    expect(await readDeliveryOrder(ctx.client, ctx.scope, 42)).toEqual(higher);
    orderApi.getSellerOrders = async () => [protectedRow];
    await expect(readDeliveryOrder(ctx.client, ctx.scope, 42)).rejects.toThrow();
    expect(ctx.client.getQueryData(key)).toEqual([higher]);
  } finally { late.resolve([]); orderApi.getSellerOrders = previous; ctx.restore(); }
});

test("review: stale neighbour does not block a fresh purchase or roll back its own row", async () => {
  const ctx = setup();
  const key = ctx.scope.key(orderQueryKeys.customerOrders());
  const other = { ...order(), orderId: 43, termsVersion: 2, paymentProofImageId: 201 };
  const bodies: unknown[] = [];
  try {
    ctx.client.setQueryData(key, [order(), other]);
    rememberReviewedCalculation(ctx.client, ctx.scope, other, { caseId: 18, imageId: 201 });
    ctx.state.orders.push({ ...other, termsVersion: 1, paymentProofImageId: 200 });
    orderPaymentApi.disputeEvidence = async (_id, body) => { bodies.push(body); ctx.state.posts++; ctx.record(); return 42; };
    await ctx.begin().submit();
    expect(bodies).toEqual([{ expectedVersion: 0, imageId: 101, reason: "Чек & ? = +" }]);
    expect(ctx.state.uploads).toBe(1);
    expect(ctx.capture().state).toMatchObject({ outcome: "accepted", checked: true });
    expect(ctx.client.getQueryData<ListOrdersDto[]>(key)?.find(row => row.orderId === 43)).toEqual(other);
  } finally { ctx.restore(); }
});

for (const response of ["older", "missing", "duplicate", "foreign seller"] as const) {
  test(`review: protected display cannot authorize a ${response} target`, async () => {
    const ctx = setup();
    const key = ctx.scope.key(orderQueryKeys.customerOrders());
    const row = { ...order(), termsVersion: 2 };
    try {
      rememberReviewedCalculation(ctx.client, ctx.scope, row, { caseId: 8, imageId: 77 });
      ctx.client.setQueryData(key, [row]);
      const shown = { ...detail(), caseImages: [77] };
      ctx.state.cases = [shown];
      const hook = ctx.capture(42, true, row, [shown]);
      hook.start(); hook.setFile(new File(["receipt"], "new.png"));
      ctx.state.orders = response === "older" ? [{ ...row, termsVersion: 1 }] : response === "missing" ? [] :
        response === "duplicate" ? [row, row] : [{ ...row, product: { ...row.product, sellerId: 11 } }];
      await hook.submit();
      expect({ uploads: ctx.state.uploads, posts: ctx.state.posts }).toEqual({ uploads: 0, posts: 0 });
      if (response !== "missing") expect(ctx.client.getQueryData(key)).toEqual([row]);
    } finally { ctx.restore(); }
  });
}

test("review: resolution observed while first order GET is pending blocks upload and allows a different dispute", async () => {
  const ctx = setup();
  const gate = deferred<ListOrdersDto[]>();
  const casesRead = deferred<void>();
  const key = ctx.scope.key(orderQueryKeys.cases(42));
  try {
    orderApi.getCustomerOrders = async () => gate.promise;
    const unsub = ctx.client.getQueryCache().subscribe(event => {
      if (event.type === "updated" && event.action.type === "success" && event.query.queryKey.at(-1) === 42 &&
          event.query.queryKey.includes("cases")) casesRead.resolve();
    });
    const first = ctx.begin().submit();
    await casesRead.promise;
    unsub();
    const terminal: OrderCaseDetail = { ...detail(), orderCase: { ...detail().orderCase, state: "RESOLVED", outcome: "BUYER" } };
    ctx.state.cases = [terminal];
    ctx.client.setQueryData(key, await readParticipantCases(ctx.client, ctx.scope, 42, ctx.scope.signal));
    gate.resolve([order()]);
    await first;
    expect({ uploads: ctx.state.uploads, posts: ctx.state.posts }).toEqual({ uploads: 0, posts: 0 });
    const next = { ...detail(), orderCase: { ...detail().orderCase, id: 9 } };
    ctx.state.cases = [next, terminal];
    orderApi.getCustomerOrders = async () => ctx.state.orders;
    const fresh = ctx.capture(42, true, order(), ctx.state.cases);
    fresh.start(); fresh.setFile(new File(["new"], "new.png"));
    await fresh.submit();
    expect({ uploads: ctx.state.uploads, posts: ctx.state.posts }).toEqual({ uploads: 1, posts: 1 });
  } finally { gate.resolve([]); ctx.restore(); }
});

for (const switchAccount of [false, true]) {
  test(`review: deferred list refetch across ${switchAccount ? "logout and login" : "token refresh"}`, async () => {
    const ctx = setup();
    const initialAuth = useAuthStore.getState();
    useAuthStore.setState({ isInitialized: true, isAuthenticated: true, accountRevision: 1 });
    const unbind = bindPrivateDataLifecycle(ctx.client, ctx.scope, () => {}, () => {});
    const next = createPrivateScope(2, () => useAuthStore.getState().accountRevision === 2);
    const key = ctx.scope.key(orderQueryKeys.customerOrders());
    const nextKey = next.key(orderQueryKeys.customerOrders());
    const started = deferred<void>();
    const gate = deferred<ListOrdersDto[]>();
    const verified = { ...order(), paymentProofImageId: 102, termsVersion: 2, deliveryAddress: "Проверенный адрес" };
    const stale = { ...order(), paymentProofImageId: 101, termsVersion: 1, deliveryAddress: "Старый адрес" };
    const neighbour = { ...order(), orderId: 43 };
    const nextRows = [{ ...order(), deliveryAddress: "Адрес другого аккаунта" }];
    orderApi.getCustomerOrders = async () => { started.resolve(); return gate.promise; };
    let list!: ReturnType<typeof useCustomerOrders>;
    function Probe() { list = useCustomerOrders(); return null; }
    try {
      renderToString(createElement(QueryClientProvider, { client: ctx.client },
        createElement(PrivateScopeContext.Provider, { value: ctx.scope }, createElement(Probe))));
      const pending = list.refetch();
      await started.promise;
      ctx.client.setQueryData(key, [verified]);
      rememberReviewedCalculation(ctx.client, ctx.scope, verified, { caseId: 8, imageId: 102 });
      if (switchAccount) {
        useAuthStore.setState({ isAuthenticated: false });
        useAuthStore.setState({ isAuthenticated: true, accountRevision: 2 });
        ctx.client.setQueryData(nextKey, nextRows);
      } else {
        useAuthStore.setState({ sessionRevision: initialAuth.sessionRevision + 1 });
      }
      gate.resolve([stale, neighbour]);
      await pending;
      if (switchAccount) {
        expect(ctx.client.getQueryData(key)).toBeUndefined();
        expect(ctx.client.getQueryData(nextKey)).toEqual(nextRows);
        expect(ctx.client.getQueryData(next.key(["reviewedOrderCalculation", 10, 42]))).toBeUndefined();
      } else {
        expect(ctx.client.getQueryData(key)).toEqual([verified, neighbour]);
      }
    } finally {
      gate.resolve([]); unbind(); next.dispose(); ctx.restore(); useAuthStore.setState(initialAuth, true);
    }
  });
}
