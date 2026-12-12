import { expect, test } from "@playwright/test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { rememberReviewedCalculation, readParticipantCases, getAvailableOrderCaseKinds, orderApi, orderCasesApi, orderQueryKeys, type CreateOrderCaseRequest, type ListOrdersDto, type OrderCaseDetail, type OrderCaseKind, type OrderStatus } from "@/entities/order";
import { userKeys } from "@/entities/user";
import { authClient, publicClient } from "@/shared/api";
import { ApiError } from "@/shared/lib/errorHandler";
import { createPrivateScope, PrivateScopeContext } from "@/shared/lib/query";
import { getOrderCaseFailure, matchCreatedCase, type CreationIntent } from "@/features/order-case-create/model/result";
import { useOrderCaseCreate } from "@/features/order-case-create/model/useOrderCaseCreate";
import { bindPrivateDataLifecycle } from "@/app/providers/privateDataLifecycle";
import { useAuthStore } from "@/entities/session/model/authStore";
import { caseHttpError } from "./helpers/caseError";
import { imageApi } from "@/entities/image";

const order = (actualStatus: OrderStatus = "AWAITING_PAYMENT", proof: number | null | undefined = null, prepaymentAmount: number | null = 0) => ({
  orderId: 42, actualStatus, paymentProofImageId: proof, prepaymentAmount, images: [88], product: { sellerId: 10 },
}) as ListOrdersDto;
const access = { userId: 1, role: "customer" as const, inOwnList: true };
const detail = (kind: OrderCaseKind = "DISPUTE", state: "OPEN" | "RESOLVED" = "OPEN"): OrderCaseDetail => ({ orderCase: { id: 8, orderId: 42, kind, state, openingComment: "Причина & ? = +", openedBy: 1 } });
const statuses: OrderStatus[] = ["BOOKED", "AWAITING_PREPAYMENT", "AWAITING_PREPAYMENT_APPROVAL", "AWAITING_PAYMENT", "AWAITING_PAYMENT_APPROVAL", "ASSEMBLING", "ON_THE_WAY", "DISPUTED", "COMPLETED", "FAILED", "CANCELLED"];

// @ts-expect-error cancellation-request does not accept imageIds
const invalidCancellation: CreateOrderCaseRequest = { orderId: 42, kind: "CANCELLATION_REQUEST", comment: "Reason", imageIds: [1] };
void invalidCancellation;

test("B1/B2: exhaustive status/role/proof/prepayment matrix, first case and unknown proof", () => {
  for (const role of ["customer", "seller"] as const) for (const status of statuses) for (const proof of [undefined, null, 77, 0]) for (const prepayment of [undefined, null, 0, 50]) {
    const subject = { ...order(status, proof), prepaymentAmount: prepayment } as ListOrdersDto;
    // Passing undefined explicitly must preserve an absent legacy field.
    subject.paymentProofImageId = proof;
    const expected: OrderCaseKind[] = [];
    if (role === "seller" && proof === null && (status === "AWAITING_PREPAYMENT" || (status === "AWAITING_PAYMENT" && (prepayment === null || prepayment === 0)))) expected.push("CANCELLATION_REQUEST");
    if (proof === 77 && ["AWAITING_PREPAYMENT_APPROVAL", "AWAITING_PAYMENT", "AWAITING_PAYMENT_APPROVAL", "ASSEMBLING", "ON_THE_WAY"].includes(status)) expected.push("DISPUTE");
    if (role === "customer" && status === "CANCELLED") expected.push("PAYMENT_APPEAL");
    expect(getAvailableOrderCaseKinds(subject, [], { ...access, role, userId: role === "seller" ? 10 : 1 })).toEqual(expected);
  }
});

test("OPEN of any kind/state, previous resolved appeal, role ownership and sparse cases fail closed", () => {
  for (const kind of ["DISPUTE", "CANCELLATION_REQUEST", "PAYMENT_APPEAL", "FUTURE"])
    expect(getAvailableOrderCaseKinds(order(), [{ orderCase: { kind, state: "OPEN" } }], access)).toEqual([]);
  expect(getAvailableOrderCaseKinds(order("CANCELLED"), [detail("PAYMENT_APPEAL", "RESOLVED")], access)).toEqual([]);
  expect(getAvailableOrderCaseKinds(order("CANCELLED"), [detail("DISPUTE", "RESOLVED")], access)).toEqual(["PAYMENT_APPEAL"]);
  for (const wrong of [{ ...access, userId: null }, { ...access, inOwnList: false }, { ...access, userId: 10 }, { ...access, role: "seller" as const }]) expect(getAvailableOrderCaseKinds(order(), [], wrong)).toEqual([]);
  for (const item of [{}, { orderCase: {} }, { ...detail("DISPUTE", "RESOLVED"), buyerId: 999 }, { orderCase: { orderId: 999, state: "RESOLVED" as const } }]) expect(getAvailableOrderCaseKinds(order(), [item], access)).toEqual([]);
});

test("three exact private POST contracts encode unicode/comment and repeated imageIds without JSON or brackets", async () => {
  const original = { post: authClient.post, publicPost: publicClient.post };
  const requests: CreateOrderCaseRequest[] = [
    { orderId: 42, kind: "CANCELLATION_REQUEST", comment: " Причина & ? = + " },
    { orderId: 42, kind: "DISPUTE", comment: "Причина & ? = +", imageIds: [7, 9] },
    { orderId: 42, kind: "PAYMENT_APPEAL", comment: "Причина & ? = +" },
  ];
  const paths = ["/order/42/cancellation-request", "/order/orders/42/DISPUTED", "/order/42/payment-appeal"];
  let calls = 0;
  authClient.post = (async (url, body) => {
    const parsed = new URL(String(url), "https://fixture.invalid");
    expect(parsed.pathname).toBe(paths[calls]); expect(parsed.searchParams.get("comment")).toBe("Причина & ? = +");
    expect(parsed.searchParams.getAll("imageIds")).toEqual(calls === 1 ? ["7", "9"] : []);
    expect(parsed.searchParams.has("imageIds[]")).toBe(false); expect(body).toBeUndefined(); calls++; return { data: "8", status: 200 };
  }) as typeof authClient.post;
  publicClient.post = async () => { throw new Error("Private writes must not use publicClient"); };
  try {
    for (const request of requests) expect(await orderCasesApi.create(request)).toBe(8);
    await expect(orderCasesApi.create({ ...requests[0], comment: "   " })).rejects.toThrow();
    await expect(orderCasesApi.create({ ...requests[0], imageIds: [7] } as unknown as CreateOrderCaseRequest)).rejects.toThrow();
    await expect(orderCasesApi.create({ orderId: 42, kind: "DISPUTE", comment: "Reason", imageIds: [0] })).rejects.toThrow();
    expect(calls).toBe(3);
  } finally { authClient.post = original.post; publicClient.post = original.publicPost; }
});

test("N1 classifies code independently of generic 400/409; only new matching history confirms unknown POST", () => {
  const cases = [detail()];
  const intent: CreationIntent = { orderId: 42, actor: 1, floor: 0, baselineKnown: true, images: [], kind: "DISPUTE", comment: "Причина & ? = +", previousStatus: "AWAITING_PAYMENT" };
  expect(matchCreatedCase(cases, intent, "DISPUTED").confirmed).toBe(true);
  for (const [ids, kind, comment, user] of [[[8], "DISPUTE", "Причина & ? = +", 1], [[], "PAYMENT_APPEAL", "Причина & ? = +", 1], [[], "DISPUTE", "Other", 1], [[], "DISPUTE", "Причина & ? = +", 2]] as const)
    expect(matchCreatedCase(cases, { ...intent, floor: Math.max(0, ...ids), kind, comment, actor: user }, "DISPUTED").confirmed).toBe(false);
  const messages = new Set(["ORDER_CASE_ALREADY_OPEN", "PAYMENT_APPEAL_ALREADY_EXISTS", "ORDER_CASE_INVALID_TRANSITION", "BAD_REQUEST", "INVALID_REQUEST"].map(code => getOrderCaseFailure(caseHttpError(code.includes("ALREADY") ? 409 : 400, code), "PAYMENT_APPEAL").message));
  expect(messages.size).toBe(5);
  expect(getOrderCaseFailure(caseHttpError(409, "UNKNOWN"), "DISPUTE").outcome).toBe("unknown");
  for (const status of [undefined, 408, 500]) expect(getOrderCaseFailure(new ApiError("Lost", undefined, status), "DISPUTE").outcome).toBe("unknown");
});

function capture(client: QueryClient, scope: ReturnType<typeof createPrivateScope>, orderId = 42, role: "seller" | "customer" = "customer") {
  let hook!: ReturnType<typeof useOrderCaseCreate>;
  function Probe() { hook = useOrderCaseCreate(orderId, role, true); return null; }
  renderToString(createElement(QueryClientProvider, { client }, createElement(PrivateScopeContext.Provider, { value: scope }, createElement(Probe))));
  return hook;
}
function setup() {
  const client = new QueryClient(); const scope = createPrivateScope(1, () => true);
  client.setQueryData(scope.key(userKeys.profile()), { id: 1 });
  return { client, scope };
}

test("F08-A: краткая потеря сети между upload останавливает исходный заказ и сохраняет подтверждённые ID", async () => {
  const { client, scope } = setup();
  const original = { list: orderCasesApi.list, orders: orderApi.getCustomerOrders, create: orderCasesApi.create, upload: imageApi.saveOrderImage };
  const posts: CreateOrderCaseRequest[] = [], uploaded: string[] = [];
  const rows = new Map<number, OrderCaseDetail[]>();
  const wasOnline = onlineManager.isOnline();
  orderApi.getCustomerOrders = async () => [42, 43].map(orderId => ({ ...order("ON_THE_WAY", 77), orderId }));
  orderCasesApi.list = async id => rows.get(id) ?? [];
  imageApi.saveOrderImage = async file => {
    uploaded.push(file.name);
    if (uploaded.length === 2) {
      onlineManager.setOnline(false);
      onlineManager.setOnline(true);
    }
    return [100 + uploaded.length];
  };
  orderCasesApi.create = async request => {
    posts.push(request);
    rows.set(request.orderId, [{ orderCase: { ...detail().orderCase, orderId: request.orderId, openingComment: request.comment } }]);
    return 8;
  };
  try {
    const first = capture(client, scope);
    first.select("DISPUTE");
    first.addFiles(["one", "two", "three"].map(name => new File([name], name)));
    await first.submit("Первый");
    expect(uploaded).toEqual(["one", "two"]);
    expect(posts).toEqual([]);
    const second = capture(client, scope, 43);
    second.select("DISPUTE");
    await second.submit("Второй");
    expect(posts.map(request => request.orderId)).toEqual([43]);
    const restored = capture(client, scope);
    expect(restored.state).toMatchObject({ outcome: "draft", busy: false, comment: "Первый" });
    await restored.submit("Первый");
    expect(uploaded).toEqual(["one", "two", "three"]);
    expect(posts[1]).toMatchObject({ orderId: 42, imageIds: [101, 102, 103] });
    expect(posts).toHaveLength(2);
  } finally {
    onlineManager.setOnline(wasOnline);
    Object.assign(orderCasesApi, { list: original.list, create: original.create });
    orderApi.getCustomerOrders = original.orders;
    imageApi.saveOrderImage = original.upload;
    client.clear();
    scope.dispose();
  }
});

test("real workflow retains partial uploads across remount and does not repeat successful evidence uploads", async () => {
  const { client, scope } = setup(); const original = { list: orderCasesApi.list, orders: orderApi.getCustomerOrders, create: orderCasesApi.create, upload: imageApi.saveOrderImage };
  let uploads = 0, posts = 0; let cases: OrderCaseDetail[] = [];
  orderApi.getCustomerOrders = async () => [order(posts ? "DISPUTED" : "AWAITING_PAYMENT", 77)]; orderCasesApi.list = async () => cases;
  imageApi.saveOrderImage = async () => { uploads++; if (uploads === 2) throw new Error("Upload failed"); return [uploads + 100]; };
  orderCasesApi.create = async request => { posts++; expect(request.imageIds).toEqual([101, 103]); cases = [{ ...detail(), caseImages: request.imageIds }]; return 8; };
  try {
    const first = capture(client, scope); first.select("DISPUTE"); first.addFiles([new File(["a"], "a.png"), new File(["b"], "b.png")]);
    await first.submit("Причина & ? = +"); expect(uploads).toBe(2); expect(posts).toBe(0);
    const restored = capture(client, scope); expect(restored.state.files[0].imageIds).toEqual([101]);
    await restored.submit("Причина & ? = +"); expect(uploads).toBe(3); expect(posts).toBe(1);
    expect(capture(client, scope).state).toMatchObject({ outcome: "accepted", checked: true, returnedCaseId: 8 });
  } finally { Object.assign(orderCasesApi, { list: original.list, create: original.create }); orderApi.getCustomerOrders = original.orders; imageApi.saveOrderImage = original.upload; client.clear(); scope.dispose(); }
});

test("shared busy/unknown guard blocks duplicate submits after remount; GET without new case never proves rejection", async () => {
  const { client, scope } = setup(); const original = { list: orderCasesApi.list, orders: orderApi.getCustomerOrders, create: orderCasesApi.create };
  let posts = 0; let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
  orderApi.getCustomerOrders = async () => [order("AWAITING_PAYMENT", 77)]; orderCasesApi.list = async () => [];
  orderCasesApi.create = async () => { posts++; await gate; throw new ApiError("Lost", "NETWORK_ERROR"); };
  try {
    const first = capture(client, scope); first.select("DISPUTE");
    const pending = first.submit("Причина & ? = +"); await expect.poll(() => posts).toBe(1);
    await capture(client, scope).submit("Duplicate"); expect(posts).toBe(1);
    release(); await pending;
    const restored = capture(client, scope); expect(restored.state.outcome).toBe("unknown");
    await restored.checkResult(); await restored.submit("Duplicate"); expect(posts).toBe(1);
    expect(capture(client, scope, 43).state.comment).toBe("");
    orderApi.getCustomerOrders = async () => [order("DISPUTED", 77)];
    orderCasesApi.list = async () => [detail("DISPUTE")]; await restored.checkResult();
    expect(capture(client, scope).state.outcome).toBe("accepted");
  } finally { Object.assign(orderCasesApi, { list: original.list, create: original.create }); orderApi.getCustomerOrders = original.orders; client.clear(); scope.dispose(); }
});

test("stale successful cache and foreign ownership cannot authorize POST; a late old-scope result cannot recreate private state", async () => {
  const { client, scope } = setup(); const initial = useAuthStore.getState();
  const original = { list: orderCasesApi.list, orders: orderApi.getCustomerOrders, create: orderCasesApi.create };
  let posts = 0; let fresh = order("BOOKED"); let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
  orderApi.getCustomerOrders = async () => [fresh]; orderCasesApi.list = async () => [];
  orderCasesApi.create = async () => { posts++; await gate; return 8; };
  client.setQueryData(scope.key(orderQueryKeys.customerOrders()), [order("AWAITING_PAYMENT", 77)]);
  useAuthStore.setState({ isInitialized: true, isAuthenticated: true, accountRevision: 1 });
  const unbind = bindPrivateDataLifecycle(client, scope, () => {}, () => {});
  try {
    const hook = capture(client, scope); hook.select("DISPUTE"); await hook.submit("Reason"); expect(posts).toBe(0);
    fresh = { ...order("AWAITING_PAYMENT", 77), product: { sellerId: 1 } } as ListOrdersDto; await hook.submit("Reason"); expect(posts).toBe(0);
    fresh = order("AWAITING_PAYMENT", 77); const pending = hook.submit("Reason"); await expect.poll(() => posts).toBe(1);
    useAuthStore.setState({ sessionRevision: initial.sessionRevision + 1 }); expect(scope.signal.aborted).toBe(false);
    useAuthStore.setState({ accountRevision: 2 }); release(); await pending;
    expect(client.getQueryCache().getAll().filter(query => query.queryKey[0] === "private")).toEqual([]);
  } finally { unbind(); Object.assign(orderCasesApi, { list: original.list, create: original.create }); orderApi.getCustomerOrders = original.orders; client.clear(); scope.dispose(); useAuthStore.setState(initial, true); }
});

test("missing baseline IDs never let an old matching case prove success after an unknown POST", async () => {
  const { client, scope } = setup(); const original = { list: orderCasesApi.list, orders: orderApi.getCustomerOrders, create: orderCasesApi.create };
  let cases: OrderCaseDetail[] = [{ orderCase: { kind: "DISPUTE", state: "RESOLVED", openedBy: 1, openingComment: "Old reason" } }];
  orderApi.getCustomerOrders = async () => [order("AWAITING_PAYMENT", 77)]; orderCasesApi.list = async () => cases;
  orderCasesApi.create = async () => { cases = [{ orderCase: { ...cases[0].orderCase, id: 8 } }]; throw new ApiError("Lost", "NETWORK_ERROR"); };
  try {
    const hook = capture(client, scope); hook.select("DISPUTE"); await hook.submit("Old reason");
    expect(capture(client, scope).state.outcome).toBe("unknown");
    await capture(client, scope).checkResult(); expect(capture(client, scope).state.outcome).toBe("unknown");
  } finally { Object.assign(orderCasesApi, { list: original.list, create: original.create }); orderApi.getCustomerOrders = original.orders; client.clear(); scope.dispose(); }
});

test("known rejection with failed GET blocks POST until explicit successful read, then permits explicit retry", async () => {
  const { client, scope } = setup(); const original = { list: orderCasesApi.list, orders: orderApi.getCustomerOrders, create: orderCasesApi.create };
  let posts = 0, readFailure = false;
  orderApi.getCustomerOrders = async () => [order("AWAITING_PAYMENT", 77)]; orderCasesApi.list = async () => { if (readFailure) throw new Error("GET unavailable"); return []; };
  orderCasesApi.create = async () => { posts++; readFailure = true; throw caseHttpError(400, "INVALID_REQUEST"); };
  try {
    const hook = capture(client, scope); hook.select("DISPUTE"); await hook.submit("Saved reason");
    expect(capture(client, scope).state.outcome).toBe("rejected"); await hook.submit("Duplicate"); expect(posts).toBe(1);
    readFailure = false; await hook.checkResult(); expect(capture(client, scope).state.outcome).toBe("draft");
    await hook.submit("Saved reason"); expect(posts).toBe(2);
  } finally { Object.assign(orderCasesApi, { list: original.list, create: original.create }); orderApi.getCustomerOrders = original.orders; client.clear(); scope.dispose(); }
});

for (const malformed of [false, true]) test(`F08-A: контроль истории с возвращённым ID или повреждённым ответом (${malformed})`, async () => {
  const { client, scope } = setup();
  const original = { list: orderCasesApi.list, orders: orderApi.getCustomerOrders, adapter: authClient.defaults.adapter };
  let rows: OrderCaseDetail[] = [], posts = 0;
  orderCasesApi.list = async () => rows;
  orderApi.getCustomerOrders = async () => [order(posts ? "DISPUTED" : "AWAITING_PAYMENT", 77)];
  authClient.defaults.adapter = async config => {
    posts++; rows = [detail()];
    return { config, status: 200, statusText: "OK", headers: {}, data: malformed ? "8.0" : "90" };
  };
  try {
    const hook = capture(client, scope); hook.select("DISPUTE"); await hook.submit("Причина & ? = +");
    expect(capture(client, scope).state).toMatchObject({ outcome: malformed ? "unknown" : "accepted", checked: false, returnedCaseId: malformed ? undefined : 90 });
    rows = [{ ...detail(), orderCase: { ...detail().orderCase, id: 90, createdAt: "2026-12-10T12:15:00Z" } }];
    await capture(client, scope).checkResult();
    // Исчезнувший OPEN #8 делает историю неполной даже при точном ID ответа.
    expect(capture(client, scope).state.checked).toBe(false);
    const terminal = detail("DISPUTE", "RESOLVED");
    terminal.orderCase!.resolvedAt = "2026-12-10T12:00:00Z";
    rows = [terminal, ...rows];
    await capture(client, scope).checkResult();
    expect(capture(client, scope).state.checked).toBe(!malformed);
    await capture(client, scope).submit("Ещё раз"); expect(posts).toBe(1);
  } finally {
    orderCasesApi.list = original.list; orderApi.getCustomerOrders = original.orders; authClient.defaults.adapter = original.adapter;
    client.clear(); scope.dispose();
  }
});

for (const kind of ["DISPUTE", "PAYMENT_APPEAL"] as const) {
  const previousStatus = kind === "DISPUTE" ? "ON_THE_WAY" : "CANCELLED";
  const finalStatus = kind === "DISPUTE" ? "FAILED" : "CANCELLED";
  const resolved = (id: number): OrderCaseDetail => ({ caseImages: [77], orderStatus: finalStatus,
    orderCase: { ...detail(kind, "RESOLVED").orderCase, id, previousOrderStatus: previousStatus, outcome: "BUYER", version: 1 } });
  test(`F08-B ${kind}: граница, ID ответа, автор, доказательства и завершение до GET`, () => {
    const intent: CreationIntent = { kind, previousStatus, actor: 1, floor: 8, orderId: 42, images: [77], comment: "Причина & ? = +", baselineKnown: true };
    const row = resolved(9);
    for (const patch of [{ actor: 3 }, { orderId: 88 }, { images: [78] }, { floor: 9 }, { baselineKnown: false }]) {
      expect(matchCreatedCase([row], { ...intent, ...patch }, finalStatus).confirmed).toBe(false);
    }
    expect(matchCreatedCase([row], intent, "BOOKED").confirmed).toBe(false);
    expect(matchCreatedCase([row], intent, finalStatus, 10).confirmed).toBe(false);
    expect(matchCreatedCase([row, resolved(10)], intent, finalStatus, 9).confirmed).toBe(true);
    expect(matchCreatedCase([row], intent, finalStatus).confirmed).toBe(true);
  });
  for (const orderRead of ["fresh", "stale", "failed"]) test(`F08-B ${kind}: исчезновение кандидата после remount, GET заказа ${orderRead}`, async () => {
    const { client, scope } = setup();
    const original = { list: orderCasesApi.list, orders: orderApi.getCustomerOrders, create: orderCasesApi.create };
    let posts = 0;
    let rows: OrderCaseDetail[] = [];
    orderApi.getCustomerOrders = async () => {
      if (rows.length === 2 && orderRead === "failed") throw new Error("GET заказа недоступен");
      return [order(rows.length === 2 && orderRead === "stale" ? "DISPUTED" : posts ? finalStatus : previousStatus, 77)];
    };
    orderCasesApi.list = async () => rows;
    orderCasesApi.create = async () => { posts++; rows = [resolved(9), resolved(10)]; throw new Error("Нет ответа"); };
    try {
      const hook = capture(client, scope);
      hook.select(kind);
      await hook.submit("Причина & ? = +");
      expect(capture(client, scope).state).toMatchObject({ outcome: "unknown", ambiguous: true, checked: false });
      client.removeQueries({ queryKey: scope.key(orderQueryKeys.cases(42)), exact: true });
      client.removeQueries({ queryKey: scope.key(orderQueryKeys.customerOrders()), exact: true });
      const nextScope = createPrivateScope(2, () => true);
      expect(capture(client, nextScope).state.outcome).toBe("draft");
      nextScope.dispose();
      rows = [resolved(9)];
      await capture(client, scope).checkResult();
      await capture(client, scope).submit("Повтор");
      expect(capture(client, scope).state).toMatchObject({ ambiguous: true, checked: false, outcome: "unknown" });
      expect(posts).toBe(1);
    } finally { Object.assign(orderCasesApi, { list: original.list, create: original.create }); orderApi.getCustomerOrders = original.orders; client.clear(); scope.dispose(); }
  });
  test(`F08-B ${kind}: пустая история и постороннее решение после 409 не разрешают второй POST`, async () => {
    const { client, scope } = setup();
    const original = { list: orderCasesApi.list, orders: orderApi.getCustomerOrders, create: orderCasesApi.create };
    let posts = 0;
    let rows: OrderCaseDetail[] = [];
    orderApi.getCustomerOrders = async () => [order(previousStatus, 77)];
    orderCasesApi.list = async () => rows;
    orderCasesApi.create = async request => {
      posts++;
      if (kind === "PAYMENT_APPEAL") rows = [9, 10].map(id => {
        const row = resolved(id);
        return { ...row, orderCase: { ...row.orderCase, openingComment: request.comment } };
      });
      throw caseHttpError(409, kind === "DISPUTE" ? "ORDER_CASE_ALREADY_OPEN" : "PAYMENT_APPEAL_ALREADY_EXISTS");
    };
    try {
      const hook = capture(client, scope);
      hook.select(kind);
      await hook.submit("Причина");
      if (kind === "PAYMENT_APPEAL") expect(capture(client, scope).state).toMatchObject({ outcome: "draft", ambiguous: false, appealExists: true });
      await capture(client, scope).checkResult();
      rows = [detail("CANCELLATION_REQUEST", "RESOLVED")];
      await capture(client, scope).checkResult();
      await capture(client, scope).submit("Повтор");
      expect(posts).toBe(1);
      if (kind === "PAYMENT_APPEAL") {
        expect(capture(client, scope).appealExists).toBeTruthy();
        orderApi.getCustomerOrders = async () => [order("ON_THE_WAY", 77)];
        orderCasesApi.create = async request => { expect(request.kind).toBe("DISPUTE"); posts++; return 99; };
        capture(client, scope).select("DISPUTE");
        await capture(client, scope).submit("Новый спор");
        expect(posts).toBe(2);
      } else expect(capture(client, scope).state.outcome).toBe("rejected");
    } finally { Object.assign(orderCasesApi, { list: original.list, create: original.create }); orderApi.getCustomerOrders = original.orders; client.clear(); scope.dispose(); }
  });
}

test("F08-C opening a dispute: both parties and five source statuses respect OPEN, anonymous 409 and a pending payment", async () => {
  const original = { list: orderCasesApi.list, create: orderCasesApi.create, buyer: orderApi.getCustomerOrders, seller: orderApi.getSellerOrders };
  let posts = 0;
  orderCasesApi.create = async () => { posts++; throw new Error("Unexpected write"); };
  try {
    for (const role of ["customer", "seller"] as const) {
      for (const previous of ["AWAITING_PREPAYMENT_APPROVAL", "AWAITING_PAYMENT", "AWAITING_PAYMENT_APPROVAL", "ASSEMBLING", "ON_THE_WAY"] as const) {
        const { client, scope } = setup();
        try {
          const actor = role === "customer" ? 1 : 10;
          client.setQueryData(scope.key(userKeys.profile()), { id: actor });
          const subject = { ...order(previous, 77), userInfo: { id: 1 } } as ListOrdersDto;
          orderApi.getSellerOrders = orderApi.getCustomerOrders = async () => [subject];
          orderCasesApi.list = async () => [detail()];
          const hook = capture(client, scope, 42, role);
          hook.select("DISPUTE"); await hook.submit("Причина");
          expect(posts).toBe(0);
          const resolved = detail("DISPUTE", "RESOLVED");
          orderCasesApi.list = async () => [resolved];
          await readParticipantCases(client, scope, 42, scope.signal);
          client.setQueryData(scope.key(["orderCaseCreate", 42]), { ...capture(client, scope, 42, role).state, rejection: "ORDER_CASE_ALREADY_OPEN" });
          await hook.submit("Причина"); expect(posts).toBe(0);
          client.removeQueries({ queryKey: scope.key(["orderCaseCreate", 42]), exact: true });
          hook.select("DISPUTE");
          client.setQueryData(scope.key(["disputePayment", 42]), { busy: true });
          await hook.submit("Причина"); expect(posts).toBe(0);
          expect(getAvailableOrderCaseKinds(subject, [resolved], { userId: actor, role, inOwnList: true })).toContain("DISPUTE");
        } finally { client.clear(); scope.dispose(); }
      }
    }
  } finally {
    orderCasesApi.list = original.list; orderCasesApi.create = original.create;
    orderApi.getCustomerOrders = original.buyer; orderApi.getSellerOrders = original.seller;
  }
});

test("review: creation preflight cannot replace a protected purchase with its late response", async () => {
  const { client, scope } = setup();
  const original = { orders: orderApi.getCustomerOrders, cases: orderCasesApi.list, post: orderCasesApi.create, upload: imageApi.saveOrderImage };
  const key = scope.key(orderQueryKeys.customerOrders());
  const current = { ...order("DISPUTED", 102), termsVersion: 2 };
  const stale = { ...order("ON_THE_WAY", 77), termsVersion: 1 };
  let release!: () => void;
  let start!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const started = new Promise<void>(resolve => { start = resolve; });
  let uploads = 0, posts = 0;
  try {
    orderApi.getCustomerOrders = async () => { start(); await gate; return [stale]; };
    orderCasesApi.list = async () => [];
    imageApi.saveOrderImage = async () => { uploads++; return [103]; };
    orderCasesApi.create = async () => { posts++; return 9; };
    const hook = capture(client, scope);
    hook.select("DISPUTE");
    hook.addFiles([new File(["proof"], "dispute.png")]);
    const pending = hook.submit("Причина");
    await started;
    client.setQueryData(key, [current]);
    rememberReviewedCalculation(client, scope, current, { caseId: 8, imageId: 102 });
    release(); await pending;
    expect(client.getQueryData(key)).toEqual([current]);
    expect({ uploads, posts }).toEqual({ uploads: 0, posts: 0 });
  } finally {
    release();
    orderApi.getCustomerOrders = original.orders;
    orderCasesApi.list = original.cases;
    orderCasesApi.create = original.post;
    imageApi.saveOrderImage = original.upload;
    client.clear(); scope.dispose();
  }
});
