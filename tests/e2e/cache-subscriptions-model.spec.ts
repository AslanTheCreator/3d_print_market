import { expect, test } from "@playwright/test";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { createPrivateScope, subscribeToCache, subscribeToRelatedQueries } from "@/shared/lib/query";
import { cancellationReserved, cancellationReservationKeys, competingOrderWrite, competingOrderWriteDependencies, orderQueryKeys } from "@/entities/order";
import { observeOrderCases } from "@/entities/order/model/orderCaseEvidence";
import { subscribeCustomerTerms } from "@/features/order-payment/model/customerTermsSubscription";

test("PERF-01: один dispatcher на client, exact/prefix, lifecycle observers не пересчитывает snapshot", () => {
  const client = new QueryClient();
  const otherClient = new QueryClient();
  const scope = createPrivateScope(1, () => true);
  const key = scope.key(["guard", 42]);
  client.setQueryData(key, 0);
  const cache = client.getQueryCache();
  const originalSubscribe = cache.subscribe.bind(cache);
  const mutationCache = client.getMutationCache();
  const originalMutationSubscribe = mutationCache.subscribe.bind(mutationCache);
  let attached = 0, detached = 0, exact = 0, prefix = 0, unrelated = 0;
  let mutationsAttached = 0, mutationsDetached = 0;
  cache.subscribe = listener => {
    attached++;
    const unsubscribe = originalSubscribe(listener);
    return () => { detached++; unsubscribe(); };
  };
  mutationCache.subscribe = listener => {
    mutationsAttached++;
    const unsubscribe = originalMutationSubscribe(listener);
    return () => { mutationsDetached++; unsubscribe(); };
  };
  const exactCleanup = subscribeToCache(client, { queries: [key], prefixes: [scope.key(["guard"])] }, () => exact++);
  const prefixCleanup = subscribeToCache(client, { prefixes: [scope.key(["guard", { group: "a" }])] }, () => prefix++);
  const cleanups = Array.from({ length: 200 }, (_, id) =>
    subscribeToCache(client, { queries: [scope.key(["unrelated", id])] }, () => unrelated++));
  const observer = new QueryObserver(client, { queryKey: key, enabled: false });
  const stop = observer.subscribe(() => {});
  observer.setOptions({ queryKey: key, enabled: false, staleTime: 123 });
  stop();
  expect([exact, prefix, unrelated, attached]).toEqual([0, 0, 0, 1]);
  expect(mutationsAttached).toBe(1);
  otherClient.setQueryData(key, 1);
  client.setQueryData(createPrivateScope(2, () => true).key(["guard", 42]), 1);
  expect(exact).toBe(0);
  client.setQueryData(key, 1);
  expect(exact).toBe(1);
  client.setQueryData(scope.key(["guard", { group: "a", page: 2 }]), 1);
  // Новый query генерирует added и updated; широкий prefix получает оба события.
  expect([exact, prefix, unrelated]).toEqual([3, 2, 0]);
  exactCleanup(); exactCleanup(); prefixCleanup(); cleanups.forEach(cleanup => cleanup());
  expect(detached).toBe(1);
  expect(mutationsDetached).toBe(1);
  client.setQueryData(key, 2);
  expect([exact, prefix, unrelated]).toEqual([3, 2, 0]);
  const beforeRemount = exact;
  const remount = subscribeToCache(client, { queries: [key] }, () => exact++);
  client.setQueryData(key, 3);
  expect(exact - beforeRemount).toBe(1);
  expect([prefix, unrelated]).toEqual([2, 0]);
  remount();
  client.setQueryData(key, 4);
  expect(exact - beforeRemount).toBe(1);
  expect([attached, detached]).toEqual([2, 2]);
  expect([mutationsAttached, mutationsDetached]).toEqual([2, 2]);
  client.clear(); otherClient.clear(); scope.dispose();
});

test("PERF-01: изменения fetch/error/reset и удаление query доставляются синхронно", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const key = ["list"];
  client.setQueryData(key, ["existing"]);
  const states: (string | undefined)[] = [];
  const stop = subscribeToCache(client, { queries: [key] }, () => {
    const state = client.getQueryState(key);
    states.push(state && state.status + "/" + state.fetchStatus);
  });
  let reject!: (error: Error) => void;
  const request = client.fetchQuery({ queryKey: key, queryFn: () => new Promise<never>((_, fail) => { reject = fail; }) });
  expect(states.at(-1)).toBe("success/fetching");
  reject(new Error("network"));
  await expect(request).rejects.toThrow("network");
  expect(states.at(-1)).toBe("error/idle");
  await client.resetQueries({ queryKey: key, exact: true });
  expect(states.at(-1)).toBe("pending/idle");
  client.removeQueries({ queryKey: key, exact: true });
  expect(states.at(-1)).toBeUndefined();
  stop(); client.clear();
});

test("PERF-01: резерв группы переподписывается до следующей записи и изолирован scope", () => {
  const client = new QueryClient();
  const scope = createPrivateScope(1, () => true);
  const own = scope.key(orderQueryKeys.cancelAttempt(42));
  const owner = scope.key(orderQueryKeys.cancelAttempt(43));
  const next = scope.key(orderQueryKeys.cancelAttempt(44));
  const related = () => {
    const id = client.getQueryData<{ groupOwner?: number }>(own)?.groupOwner;
    return id === undefined ? [] : [scope.key(orderQueryKeys.cancelAttempt(id))];
  };
  const read = () => client.getQueryData(related()[0] ?? own);
  const seen: unknown[] = [];
  const stop = subscribeToRelatedQueries(client, [own], related, () => seen.push(read()));
  client.setQueryData(own, { groupOwner: 43 });
  client.setQueryData(owner, { recovery: "unknown", busy: true });
  expect(seen.at(-1)).toEqual({ recovery: "unknown", busy: true });
  client.setQueryData(own, { groupOwner: 44 });
  const previous = seen.length;
  client.setQueryData(owner, { recovery: "none", busy: false });
  expect(seen).toHaveLength(previous);
  client.setQueryData(next, { recovery: "accepted" });
  expect(seen.at(-1)).toEqual({ recovery: "accepted" });
  client.removeQueries({ queryKey: own, exact: true });
  expect(seen.at(-1)).toBeUndefined();
  stop();
  client.setQueryData(next, { recovery: "none" });
  expect(seen.at(-1)).toBeUndefined();
  client.clear(); scope.dispose();
});

test("PERF-01: OPEN и pending/settled mutations адресно обновляют реальные guards", async () => {
  const client = new QueryClient();
  const scope = createPrivateScope(1, () => true);
  const id = 42, seller = 10, buyer = 1;
  const facts: boolean[] = [], competing: boolean[] = [];
  const cancel = subscribeToCache(client, { queries: cancellationReservationKeys(scope, id) },
    () => facts.push(cancellationReserved(client, scope, id)));
  const guard = subscribeToCache(client, competingOrderWriteDependencies(scope, id, seller, buyer),
    () => competing.push(competingOrderWrite(client, scope, id, seller, buyer)));
  observeOrderCases(client, scope, id, [{ orderCase: { id: 8, orderId: id, kind: "DISPUTE", state: "OPEN", version: 0 } }]);
  expect(facts.at(-1)).toBe(true);
  const confirmed = facts.length;
  observeOrderCases(client, scope, id, []);
  expect(cancellationReserved(client, scope, id)).toBe(true);
  expect(facts.slice(confirmed)).not.toContain(false);
  let finish!: () => void;
  const gate = new Promise<void>(resolve => { finish = resolve; });
  const mutation = client.getMutationCache().build(client, {
    mutationKey: scope.key(orderQueryKeys.participantTransition()), mutationFn: async (_: { orderId: number }) => gate,
  });
  const operation = mutation.execute({ orderId: id });
  expect(competing.at(-1)).toBe(true);
  const before = competing.length;
  const unrelated = client.getMutationCache().build(client, {
    mutationKey: scope.key(orderQueryKeys.participantTransition()), mutationFn: async (_: { orderId: number }) => {},
  });
  await unrelated.execute({ orderId: id + 1 });
  expect(competing).toHaveLength(before);
  finish();
  await operation;
  expect(competing.at(-1)).toBe(false);
  cancel(); guard(); client.clear(); scope.dispose();
});

test("PERF-01: общие purchases, profile и version floors покрывают фактические зависимости возврата", () => {
  const client = new QueryClient();
  const scope = createPrivateScope(1, () => true);
  const list = scope.key(orderQueryKeys.customerOrders());
  const seen = new Map<number, number>();
  const stop = [42, 43].map(id => subscribeCustomerTerms(client, scope, id, 10, () => seen.set(id, (seen.get(id) ?? 0) + 1)));
  client.setQueryData(list, [{ orderId: 42, product: { sellerId: 11 } }, { orderId: 43, product: { sellerId: 10 } }]);
  const first = seen.get(42)!, second = seen.get(43)!;
  expect(first).toBeGreaterThan(0); expect(second).toBeGreaterThan(0);
  client.setQueryData(scope.key(["customerPaymentVersion", 11, 42]), 2);
  expect(seen.get(42)).toBeGreaterThan(first); expect(seen.get(43)).toBe(second);
  const floor = seen.get(42)!;
  client.setQueryData(scope.key(["deliveryChangedVersion", 43]), 5);
  expect(seen.get(42)).toBe(floor); expect(seen.get(43)).toBeGreaterThan(second);
  const counts = [seen.get(42)!, seen.get(43)!];
  client.setQueryData(scope.key(["users", "profile"]), { id: 1 });
  expect(seen.get(42)).toBeGreaterThan(counts[0]); expect(seen.get(43)).toBeGreaterThan(counts[1]);
  stop.forEach(cleanup => cleanup()); client.clear(); scope.dispose();
});
