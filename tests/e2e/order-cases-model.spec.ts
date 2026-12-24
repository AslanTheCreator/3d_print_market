import { expect, test } from "@playwright/test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { caseMatchesParty, getOrderCaseImageGroups, orderCasesApi, orderTermsApi, useOrderCasesQuery, useOrderTermsHistory, type OrderTermsEvent, type OrderCaseDetail, type ListOrdersDto } from "@/entities/order";
import { getSafeCaseTelegramUrl } from "@/entities/order/ui/OrderCaseCard";
import { decodeOrderTermsEvents } from "@/entities/order/lib/orderTermsHistory";
import { authClient, publicClient } from "@/shared/api";
import { createPrivateScope, PrivateScopeContext } from "@/shared/lib/query";
import { bindPrivateDataLifecycle } from "@/app/providers/privateDataLifecycle";
import { useAuthStore } from "@/entities/session/model/authStore";

test("cases use authClient, exact path and AbortSignal, preserve B2/N2 sparse data and reject foreign/malformed responses", async () => {
  const original = { get: authClient.get, publicGet: publicClient.get };
  const controller = new AbortController(); let response: unknown = [{ currency: "USD", paymentProofImageId: null, orderCase: { orderId: 42, kind: "UNKNOWN", state: "OPEN" } }, {}];
  authClient.get = (async (url, config) => { expect(url).toBe("/order/42/cases"); expect(config?.signal).toBe(controller.signal); expect(config?.responseType).toBe("text"); return { data: JSON.stringify(response) }; }) as typeof authClient.get;
  publicClient.get = async () => { throw new Error("Private cases must never use publicClient"); };
  try {
    const result = await orderCasesApi.list(42, controller.signal);
    expect(result).toEqual(response); expect(result[0].currency).toBe("USD");
    expect(result[0].paymentProofImageId).toBeNull(); expect(result[1].paymentProofImageId).toBeUndefined();
    const legacy: Pick<ListOrdersDto, "images" | "paymentProofImageId"> = { images: [] };
    expect(legacy.paymentProofImageId).toBeUndefined();
    for (const invalid of [null, {}, [{ orderCase: { orderId: 43 } }]]) {
      response = invalid; await expect(orderCasesApi.list(42, controller.signal)).rejects.toThrow("Некорректный ответ");
    }
  } finally { authClient.get = original.get; publicClient.get = original.publicGet; }
});

test("image groups deduplicate order unions, select only known positive proofs, and keep case associations", () => {
  const result = getOrderCaseImageGroups({ images: [7, 3, 7, 9], paymentProofImageId: 9 }, [
    { orderImages: [7, 5, 9, 5], paymentProofImageId: 9, caseImages: [8, 9, 8] },
    { orderImages: [7, 3], paymentProofImageId: 12, caseImages: [9, 12, 4] },
  ]);
  expect(result).toEqual({ proofIds: [9, 12], proofEvents: [], orderImageIds: [7, 3, 5], cases: [{ imageIds: [8], proofIds: [9] }, { imageIds: [4], proofIds: [12, 9] }] });
  expect(getOrderCaseImageGroups({ images: [7], paymentProofImageId: null }, [{ paymentProofImageId: null, caseImages: [9] }])).toEqual({ proofIds: [], proofEvents: [], orderImageIds: [7], cases: [{ imageIds: [9], proofIds: [] }] });
  for (const url of ["javascript:alert(1)", "http://t.me/a", "https://t.me.evil.invalid/a", "https://user:password@t.me/a", "https://t.me", "https://example.org/a"]) expect(getSafeCaseTelegramUrl(url)).toBeNull();
  expect(getSafeCaseTelegramUrl("https://telegram.me/discussion")).toBe("https://telegram.me/discussion");
});

test("historical payment proofs retain individual review events across multiple cycles and repeated IDs", () => {
  const event = (id: number, kind: string, version: number, imageId: number, reason?: string) => ({
    id, kind, actor_id: kind === "PAYMENT_SUBMITTED" ? 7 : 10,
    payload: JSON.stringify(kind === "PAYMENT_SUBMITTED" ? { expectedVersion: version, imageId } :
      { request: { expectedVersion: version, reason }, imageId, confirmedPaidAmount: "1000.00" }),
  });
  const rows = [
    event(1, "PAYMENT_SUBMITTED", 0, 40), event(2, "PAYMENT_RETURNED", 1, 40, "Первый возврат"),
    event(3, "PAYMENT_SUBMITTED", 2, 41), event(4, "PAYMENT_APPROVED", 3, 41),
    event(5, "PAYMENT_SUBMITTED", 4, 40), event(6, "PAYMENT_RETURNED", 5, 40, "Второй возврат"),
    event(7, "PAYMENT_SUBMITTED", 6, 42), event(8, "PAYMENT_APPROVED", 7, 42),
    { ...event(9, "PAYMENT_RETURNED", 8, 99), payload: "{}" },
  ];
  const groups = getOrderCaseImageGroups({ images: [40, 41, 42, 99], paymentProofImageId: 42 }, [{ caseImages: [40, 90] }],
    decodeOrderTermsEvents(JSON.stringify(rows.reverse())));
  expect(groups.proofIds).toEqual([42, 40, 41]);
  expect(groups.orderImageIds).toEqual([99]);
  expect(groups.cases).toEqual([{ imageIds: [90], proofIds: [40] }]);
  expect(groups.proofEvents.map(event => event.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  expect(groups.proofEvents.filter(event => event.kind === "PAYMENT_RETURNED").map(event => [event.imageId, event.reason]))
    .toEqual([[40, "Первый возврат"], [40, "Второй возврат"]]);
  const ambiguous = getOrderCaseImageGroups({ images: [40], paymentProofImageId: null }, [],
    decodeOrderTermsEvents(JSON.stringify([event(1, "PAYMENT_SUBMITTED", 0, 40), event(2, "PAYMENT_RETURNED", 1, 40, "Возврат"), event(3, "PAYMENT_APPROVED", 1, 40)])));
  expect(ambiguous.proofIds).toEqual([40]);
  expect(ambiguous.proofEvents.map(event => event.kind)).toEqual(["PAYMENT_SUBMITTED"]);
});

test("CR-C01-04 conflicting event identities cannot assign unrelated images; incomplete review reason retains its proof", () => {
  const submitted = (id: number, version: number, imageId: number) => ({
    id, kind: "PAYMENT_SUBMITTED", actor_id: 7, payload: JSON.stringify({ expectedVersion: version, imageId }),
  });
  const events = decodeOrderTermsEvents(JSON.stringify([
    submitted(1, 0, 40), submitted(1, 1, 41),
    submitted(2, 2, 42), submitted(3, 2, 43),
    { id: 4, actor_id: 10, kind: "PAYMENT_RETURNED", payload: '{"request":{"expectedVersion":3},"imageId":44,"confirmedPaidAmount":"0.00"}' },
    submitted(5, 4, 45),
  ]));
  const result = getOrderCaseImageGroups({ images: [40, 41, 42, 43, 44, 45, 99], paymentProofImageId: 40 }, [{ paymentProofImageId: 43 }], events);
  expect(result.proofIds).toEqual([40, 43, 44, 45]);
  expect(result.orderImageIds).toEqual([41, 42, 99]);
  expect(result.proofEvents.map(event => event.id)).toEqual([5]);
});

test("CR-C01-02 participant identity tolerates omitted fields but rejects explicit contradictory IDs", () => {
  const party = { orderId: 42, buyerId: 7, sellerId: 10 };
  expect(caseMatchesParty({ orderCase: { orderId: 42 }, buyerId: 7, sellerId: 10 }, party)).toBe(true);
  expect(caseMatchesParty({ orderCase: { orderId: null }, buyerId: null }, party)).toBe(true);
  for (const data of [{ orderCase: { orderId: 43 } }, { buyerId: 8 }, { sellerId: 11 }]) {
    expect(caseMatchesParty(data, party)).toBe(false);
  }
});

test("C01-A payment history reads are private and a late response cannot restore history after account change", async () => {
  const initial = useAuthStore.getState(), original = orderTermsApi.history;
  const client = new QueryClient();
  useAuthStore.setState({ isInitialized: true, isAuthenticated: true, accountRevision: 1 });
  const scope = createPrivateScope(1, () => useAuthStore.getState().accountRevision === 1);
  const unbind = bindPrivateDataLifecycle(client, scope, () => {}, () => {});
  let hook!: ReturnType<typeof useOrderTermsHistory>;
  let signal!: AbortSignal, finish!: (value: OrderTermsEvent[]) => void, calls = 0;
  orderTermsApi.history = (context, id, requestSignal) => {
    calls++; expect(context.role).toBe("customer"); expect(id).toBe(42); signal = requestSignal;
    return new Promise(resolve => { finish = resolve; });
  };
  function Probe() { hook = useOrderTermsHistory(42, { role: "customer" }, false); return null; }
  try {
    renderToString(createElement(QueryClientProvider, { client }, createElement(PrivateScopeContext.Provider, { value: scope }, createElement(Probe))));
    expect(calls).toBe(0);
    const pending = hook.refetch();
    await expect.poll(() => calls).toBe(1);
    useAuthStore.setState({ sessionRevision: initial.sessionRevision + 1 });
    expect(signal.aborted).toBe(false);
    useAuthStore.setState({ accountRevision: 2 });
    expect(signal.aborted).toBe(true);
    const key = ["private", 2, "orders", "terms-history", 42];
    client.setQueryData(key, []);
    finish(decodeOrderTermsEvents('[{"id":1,"actor_id":7,"kind":"PAYMENT_SUBMITTED","payload":"{\\"imageId\\":55,\\"expectedVersion\\":0}"}]'));
    await pending;
    expect(client.getQueryData(["private", 1, "orders", "terms-history", 42])).toBeUndefined();
    expect(client.getQueryData(key)).toEqual([]);
    expect(client.getQueryData(["private", 2, "orders", "terms-history", 43])).toBeUndefined();
  } finally { unbind(); client.clear(); orderTermsApi.history = original; useAuthStore.setState(initial, true); }
});

test("real cases query isolates orders/accounts, cancels late reads and retains scope on token refresh", async () => {
  const initial = useAuthStore.getState(); const original = orderCasesApi.list;
  const client = new QueryClient();
  useAuthStore.setState({ isInitialized: true, isAuthenticated: true, accountRevision: 1 });
  const scope = createPrivateScope(1, () => useAuthStore.getState().accountRevision === 1);
  const unbind = bindPrivateDataLifecycle(client, scope, () => {}, () => {});
  let hook!: ReturnType<typeof useOrderCasesQuery>;
  let signal!: AbortSignal; let finish!: (value: OrderCaseDetail[]) => void;
  orderCasesApi.list = (_, requestSignal) => { signal = requestSignal!; return new Promise(resolve => { finish = resolve; }); };
  function Probe() { hook = useOrderCasesQuery(42); return null; }
  try {
    renderToString(createElement(QueryClientProvider, { client }, createElement(PrivateScopeContext.Provider, { value: scope }, createElement(Probe))));
    expect(client.getQueryCache().getAll().map(query => query.queryKey)).toEqual([["private", 1, "orders", "cases", 42]]);
    const pending = hook.refetch(); await expect.poll(() => !!signal).toBe(true);
    client.setQueryData(["imageMetadata", 9], [{ id: 9 }]);
    useAuthStore.setState({ sessionRevision: initial.sessionRevision + 1 }); expect(signal.aborted).toBe(false);
    useAuthStore.setState({ accountRevision: 2 }); expect(signal.aborted).toBe(true);
    client.setQueryData(["private", 2, "orders", "cases", 42], [{ orderCase: { openingComment: "Account B" } }]);
    finish([{ orderCase: { openingComment: "Late account A" } }]); await pending;
    expect(client.getQueryData(["private", 1, "orders", "cases", 42])).toBeUndefined();
    expect(client.getQueryData(["private", 2, "orders", "cases", 42])).toEqual([{ orderCase: { openingComment: "Account B" } }]);
    expect(client.getQueryData(["private", 2, "orders", "cases", 43])).toBeUndefined();
    expect(client.getQueryData(["imageMetadata", 9])).toEqual([{ id: 9 }]);
    const query = client.getQueryCache().find({ queryKey: ["private", 2, "orders", "cases", 42] }); expect(query).toBeDefined();
  } finally { unbind(); client.clear(); orderCasesApi.list = original; useAuthStore.setState(initial, true); }
});
