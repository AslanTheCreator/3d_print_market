import { expect, test } from "@playwright/test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { QueryClient, QueryClientProvider, onlineManager } from "@tanstack/react-query";
import {
  getDisputePaymentCase, hasDisputePaymentProof, checkDisputeOrderRows, cancellationReserved, competingOrderWrite, caseRejectionCode, orderApi, orderPaymentApi, orderTermsApi, orderCasesApi, orderQueryKeys, readParticipantCases,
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

const order = (actualStatus: OrderStatus = "DISPUTED") => ({ orderId: 42, termsVersion: 0, paymentProofImageId: 77, actualStatus, product: { sellerId: 10 } }) as ListOrdersDto;
const detail = (): OrderCaseDetail => ({
  orderCase: { id: 8, orderId: 42, kind: "DISPUTE", state: "OPEN", previousOrderStatus: "AWAITING_PAYMENT" },
  buyerId: 1, sellerId: 10, orderStatus: "DISPUTED", paymentProofImageId: 77, caseImages: [], orderImages: [],
});
const access = { userId: 1, role: "customer" as const, inOwnList: true };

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
  const capture = (id = 42, available = true) => {
    let hook!: ReturnType<typeof useDisputePayment>;
    function Probe() { hook = useDisputePayment({ ...order(), orderId: id }, [detail()], "customer", available); return null; }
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
    ctx.state.cases = [detail()];
    await hook.submit();
    expect(ctx.state.uploads).toBe(0);
    expect(ctx.state.posts).toBe(0);
    ctx.state.cases.push({ ...detail(), orderCase: { ...detail().orderCase, id: 9, state: "RESOLVED" } });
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
