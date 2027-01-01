import { expect, test } from "@playwright/test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { QueryClient, QueryClientProvider, onlineManager } from "@tanstack/react-query";
import { authClient, publicClient } from "@/shared/api";
import {
  adminOrderCasesApi, adminOrderCaseKeys, adminOrderKeys, readAdminCase, caseRejectionCode, getAdminOrderCaseOutcomes, getSafeCaseTelegramUrl,
  orderQueryKeys, type OrderCaseDetail, type OrderCaseKind, type OrderCaseResolutionOutcome, type OrderStatus,
} from "@/entities/order";
import { cartKeys } from "@/entities/cart";
import { productKeys } from "@/entities/product";
import { userApi } from "@/entities/user";
import { useAuthStore } from "@/entities/session/model/authStore";
import { bindPrivateDataLifecycle } from "@/app/providers/privateDataLifecycle";
import { createPrivateScope, PrivateScopeContext } from "@/shared/lib/query";
import { ApiError } from "@/shared/lib/errorHandler";
import { useAdminCaseManagement } from "@/features/admin-order-case-management/model/useAdminCaseManagement";
import { caseHttpError } from "./helpers/caseError";
import { caseIdentity, matchesCaseAttempt, getAdminCaseFailure } from "@/features/admin-order-case-management/model/result";
import { formatCaseAmount } from "@/widgets/admin-orders/model/formatCaseAmount";
import { adminCaseFixture } from "./helpers/admin";

test("decision matrix uses kind/state and permits SELLER only for a dispute from ON_THE_WAY; LEGACY is read-only", () => {
  const statuses: OrderStatus[] = ["BOOKED", "AWAITING_PREPAYMENT", "AWAITING_PREPAYMENT_APPROVAL", "AWAITING_PAYMENT", "ASSEMBLING", "ON_THE_WAY", "DISPUTED", "COMPLETED", "FAILED", "CANCELLED"];
  for (const kind of ["CANCELLATION_REQUEST", "DISPUTE", "PAYMENT_APPEAL"] as const) for (const previous of [...statuses, undefined]) {
    const detail = adminCaseFixture(301, kind); detail.orderCase!.previousOrderStatus = previous;
    expect(getAdminOrderCaseOutcomes(detail)).toEqual(kind === "CANCELLATION_REQUEST" ? ["CANCELLED", "REJECTED"] : kind === "PAYMENT_APPEAL" || previous === "ON_THE_WAY" ? ["BUYER", "SELLER"] : ["BUYER"]);
    detail.orderCase!.state = "RESOLVED"; expect(getAdminOrderCaseOutcomes(detail)).toEqual([]);
  }
  for (const detail of [{}, { orderCase: { state: "OPEN", kind: "FUTURE" } }, { orderCase: { state: "OPEN", kind: "DISPUTE", outcome: "LEGACY" } }] as OrderCaseDetail[])
    expect(getAdminOrderCaseOutcomes(detail)).toEqual([]);
});

test("Telegram accepts only exact HTTPS Telegram hosts and money uses the order snapshot, without guessing missing/CREATE currency", () => {
  for (const url of ["https://t.me/discussion", "https://telegram.me/discussion?x=1&y=2"]) expect(getSafeCaseTelegramUrl(url)).toBe(url);
  for (const url of ["http://t.me/discussion", "https://t.me.evil.test/a", "https://evil.test/t.me/a", "https://user@t.me/a", "javascript:alert(1)", "https://t.me/"]) expect(getSafeCaseTelegramUrl(url)).toBeNull();
  expect(formatCaseAmount(6000.25, "USD")).toContain("6");
  expect(formatCaseAmount(6000.125, "USD")).toMatch(/6\s000,125/);
  expect(formatCaseAmount(6000.125, "XXX" as OrderCaseDetail["currency"])).toBe("6000.125 (неизвестная валюта XXX)");
  expect(formatCaseAmount(6000, undefined)).toBe("6000 (валюта не указана)");
  expect(formatCaseAmount(6000, "CREATE")).toBe("6000 (техническая валюта CREATE)");
  expect(formatCaseAmount(null, "RUB")).toBe("Не указана");
});

test("four exact private contracts use signals, offset=page*50 and encoded query; no JSON/version or LEGACY writes", async () => {
  const original = { get: authClient.get, put: authClient.put, post: authClient.post, publicPost: publicClient.post };
  const signal = new AbortController().signal; let reads = 0, writes = 0;
  authClient.get = (async (url, config) => {
    expect(config?.signal).toBe(signal); reads++;
    if (String(url).endsWith("/order-cases")) { expect(config?.params as Record<string, unknown>).toEqual({ state: "RESOLVED", limit: 50, offset: 100 }); return { data: "[]" }; }
    expect(url).toBe("/admin/actions/order-cases/301"); return { data: JSON.stringify(adminCaseFixture()) };
  }) as typeof authClient.get;
  authClient.put = (async (url, body) => { const value = new URL(String(url), "https://fixture.invalid"); expect(value.pathname).toBe("/admin/actions/order-cases/301/telegram-url"); expect([...value.searchParams]).toEqual([["url", "https://t.me/case?x=1&y=2"]]); expect(body).toBeUndefined(); writes++; return { data: "301", status: 200 }; }) as typeof authClient.put;
  authClient.post = (async (url, body) => { const value = new URL(String(url), "https://fixture.invalid"); expect(value.pathname).toBe("/admin/actions/order-cases/301/resolve"); expect([...value.searchParams]).toEqual([["outcome", "REJECTED"], ["comment", "Решение & ? = +"]]); expect(body).toBeUndefined(); writes++; return { data: "301", status: 200 }; }) as typeof authClient.post;
  publicClient.post = async () => { throw new Error("Must not use public client"); };
  try {
    await adminOrderCasesApi.list("RESOLVED", 2, signal); await adminOrderCasesApi.detail(301, signal);
    await adminOrderCasesApi.telegram(301, "https://t.me/case?x=1&y=2"); await adminOrderCasesApi.resolve(301, { outcome: "REJECTED", comment: " Решение & ? = + " });
    await expect(adminOrderCasesApi.resolve(301, { outcome: "LEGACY" as OrderCaseResolutionOutcome, comment: "test" })).rejects.toThrow();
    await expect(adminOrderCasesApi.telegram(301, "https://t.me.evil.test/a")).rejects.toThrow();
    await expect(adminOrderCasesApi.list("OPEN", Number.MAX_SAFE_INTEGER)).rejects.toThrow();
    authClient.get = (async () => ({ data: JSON.stringify({ orderCase: { id: 999 } }) })) as typeof authClient.get;
    await expect(adminOrderCasesApi.detail(301)).rejects.toThrow(); expect([reads, writes]).toEqual([2, 2]);
  } finally { Object.assign(authClient, { get: original.get, put: original.put, post: original.post }); publicClient.post = original.publicPost; }
});

test("N1 codes are distinct from generic HTTP errors; matching resolution requires the matching terminal state, outcome, actor, order status and exact comment", () => {
  const detail = adminCaseFixture(301, "CANCELLATION_REQUEST"); detail.orderCase = { ...detail.orderCase, state: "RESOLVED", outcome: "REJECTED", resolutionComment: "Причина", resolvedBy: 1, version: 2 };
  const command = { caseId: 301, kind: "resolve", outcome: "REJECTED", comment: "Причина", actor: 1, identity: caseIdentity(detail), version: 1, orderStatus: detail.orderStatus, status: "unknown", checked: false, synced: false } as const;
  expect(matchesCaseAttempt(detail, command)).toBe(true);
  for (const patch of [{ state: "OPEN" }, { outcome: "CANCELLED" }, { resolutionComment: "Other" }, { id: 999 }]) expect(matchesCaseAttempt({ ...detail, orderCase: { ...detail.orderCase, ...patch } } as OrderCaseDetail, command)).toBe(false);
  expect(new Set(["ORDER_CASE_ALREADY_RESOLVED", "ORDER_CASE_INVALID_TRANSITION", "ORDER_CASE_INVALID_OUTCOME"].map(code => getAdminCaseFailure(caseHttpError(code === "ORDER_CASE_ALREADY_RESOLVED" ? 409 : 400, code), "resolve").message)).size).toBe(3);
  expect(getAdminCaseFailure(caseHttpError(409, "OTHER"), "resolve").status).toBe("unknown");
});

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity }, mutations: { retry: 2 } } });
  const scope = createPrivateScope(1, () => true);
  const state = { detail: adminCaseFixture(301, "CANCELLATION_REQUEST", "AWAITING_PAYMENT"), readsFail: false, posts: 0, puts: 0, role: "ADMIN" };
  client.setQueryData(["admin", 1, "access"], { role: "ADMIN", id: 1 }); client.setQueryData(adminOrderCaseKeys.detail(1, 301), state.detail);
  const original = { detail: adminOrderCasesApi.detail, resolve: adminOrderCasesApi.resolve, telegram: adminOrderCasesApi.telegram, profile: userApi.getProfileUser };
  userApi.getProfileUser = async () => ({ id: 1, role: state.role }) as Awaited<ReturnType<typeof userApi.getProfileUser>>;
  adminOrderCasesApi.detail = async () => { if (state.readsFail) throw new Error("GET failed"); return state.detail; };
  adminOrderCasesApi.resolve = async (_, request) => { state.posts++; state.detail = { ...state.detail, orderCase: { ...state.detail.orderCase, state: "RESOLVED", outcome: request.outcome, resolutionComment: request.comment, version: 2, resolvedBy: 1 } }; return 301; };
  adminOrderCasesApi.telegram = async (_, url) => { state.puts++; state.detail = { ...state.detail, orderCase: { ...state.detail.orderCase, telegramUrl: url } }; return 301; };
  const capture = () => {
    let hook!: ReturnType<typeof useAdminCaseManagement>;
    function Probe() { hook = useAdminCaseManagement(301, 1); return null; }
    renderToString(createElement(QueryClientProvider, { client }, createElement(PrivateScopeContext.Provider, { value: scope }, createElement(Probe)))); return hook;
  };
  const begin = () => { const hook = capture(); hook.edit({ outcome: "REJECTED", comment: "Решение & ? = +", url: "https://t.me/case" }); return hook; };
  const restore = () => { Object.assign(adminOrderCasesApi, { detail: original.detail, resolve: original.resolve, telegram: original.telegram }); userApi.getProfileUser = original.profile; client.clear(); scope.dispose(); };
  return { client, scope, state, capture, begin, restore };
}

test("one shared guard survives pending remount and blocks competing Telegram/resolve; accepted write stays accepted after GET fails", async () => {
  const ctx = setup(); let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
  adminOrderCasesApi.resolve = async () => { ctx.state.posts++; await gate; ctx.state.readsFail = true; return 301; };
  try {
    const pending = ctx.begin().submit("resolve"); await expect.poll(() => ctx.state.posts).toBe(1);
    await ctx.capture().submit("resolve"); await ctx.capture().submit("telegram"); expect(ctx.state.puts).toBe(0); expect(ctx.state.posts).toBe(1);
    release(); await pending; expect(ctx.capture().state.attempt).toMatchObject({ status: "accepted", checked: false });
    await ctx.capture().submit("resolve"); expect(ctx.state.posts).toBe(1);
    ctx.state.readsFail = false; ctx.state.detail.orderCase = { ...ctx.state.detail.orderCase, state: "RESOLVED", resolvedBy: 1, version: 2, outcome: "REJECTED", resolutionComment: "Решение & ? = +" };
    await ctx.capture().checkResult(); expect(ctx.capture().state.attempt).toMatchObject({ status: "accepted", checked: true, synced: true });
  } finally { release(); ctx.restore(); }
});

for (const status of [undefined, 408, 500]) test(`unknown POST ${status}: OPEN never proves failure, later REJECTED with unchanged order status confirms without replay`, async () => {
  const ctx = setup(); adminOrderCasesApi.resolve = async () => { ctx.state.posts++; throw new ApiError("Lost", "TIMEOUT", status); };
  try {
    await ctx.begin().submit("resolve"); await ctx.capture().checkResult(); await ctx.capture().submit("resolve");
    expect(ctx.capture().state.attempt?.status).toBe("unknown"); expect(ctx.state.posts).toBe(1);
    ctx.state.detail = { ...ctx.state.detail, orderCase: { ...ctx.state.detail.orderCase, state: "RESOLVED", resolvedBy: 1, version: 2, outcome: "REJECTED", resolutionComment: "Решение & ? = +" } };
    await ctx.capture().checkResult(); expect(ctx.capture().state.attempt?.checked).toBe(true); expect(ctx.state.detail.orderStatus).toBe("AWAITING_PAYMENT");
  } finally { ctx.restore(); }
});

test("Telegram loss compares saved URL, preserves draft through remount and unlocks subsequent resolution only after confirmation", async () => {
  const ctx = setup(); adminOrderCasesApi.telegram = async () => { ctx.state.puts++; throw new ApiError("Lost", "NETWORK_ERROR"); };
  try {
    await ctx.begin().submit("telegram"); await ctx.capture().submit("resolve"); expect(ctx.state.posts).toBe(0);
    expect(ctx.capture().state).toMatchObject({ url: "https://t.me/case", comment: "Решение & ? = +" });
    ctx.state.detail.orderCase!.telegramUrl = "https://t.me/case"; await ctx.capture().checkResult();
    ctx.capture().continueAfterTelegram(); await ctx.capture().submit("resolve"); expect(ctx.state.posts).toBe(1); expect(ctx.state.puts).toBe(1);
  } finally { ctx.restore(); }
});

test("ALREADY_RESOLVED never unlocks either command even if a lagging GET still returns OPEN", async () => {
  const ctx = setup();
  adminOrderCasesApi.telegram = async () => { ctx.state.puts++; throw caseHttpError(409, "ORDER_CASE_ALREADY_RESOLVED"); };
  try {
    await ctx.begin().submit("telegram"); await ctx.capture().checkResult(); await ctx.capture().submit("resolve"); await ctx.capture().submit("telegram");
    expect(ctx.capture().state.attempt).toMatchObject({ status: "rejected", terminal: true });
    expect(ctx.state.puts).toBe(1); expect(ctx.state.posts).toBe(0);
  } finally { ctx.restore(); }
});

test("Telegram preflight detects a newer saved baseline and preserves dirty URL until explicit review; an equal URL never repeats PUT", async () => {
  const ctx = setup();
  try {
    ctx.begin(); ctx.state.detail.orderCase!.telegramUrl = "https://t.me/newer";
    await ctx.capture().submit("telegram"); expect(ctx.state.puts).toBe(0);
    expect(ctx.capture().state).toMatchObject({ baselineUrl: "https://t.me/newer", url: "https://t.me/case" });
    await ctx.capture().submit("telegram"); expect(ctx.state.puts).toBe(1);
    ctx.capture().continueAfterTelegram(); await ctx.capture().submit("telegram"); expect(ctx.state.puts).toBe(1);
  } finally { ctx.restore(); }
});

test("fresh preflight rejects stale policy, changed case context and revoked/failed ADMIN access without a POST", async () => {
  const ctx = setup();
  try {
    ctx.begin(); ctx.state.detail.orderCase!.state = "RESOLVED"; await ctx.capture().submit("resolve"); expect(ctx.state.posts).toBe(0);
    ctx.state.detail = adminCaseFixture(301, "DISPUTE", "ASSEMBLING"); await ctx.capture().submit("resolve"); expect(ctx.state.posts).toBe(0);
    ctx.state.detail = adminCaseFixture(301, "CANCELLATION_REQUEST", "AWAITING_PAYMENT"); ctx.state.role = "USER";
    await ctx.capture().submit("resolve"); expect(ctx.state.posts).toBe(0);
    ctx.client.setQueryData(["admin", 1, "access"], { role: "ADMIN" }); userApi.getProfileUser = async () => { throw new Error("Profile unavailable"); };
    await ctx.capture().submit("resolve"); expect(ctx.state.posts).toBe(0); expect(ctx.capture().state.comment).toBe("Решение & ? = +");
  } finally { ctx.restore(); }
});

test("known rejection stays locked after failed control GET, then permits only an explicit retry; competing decision retains original input", async () => {
  const ctx = setup(); adminOrderCasesApi.resolve = async () => { ctx.state.posts++; ctx.state.readsFail = true; throw caseHttpError(400, "ORDER_CASE_INVALID_OUTCOME"); };
  try {
    await ctx.begin().submit("resolve"); expect(ctx.capture().state.attempt?.status).toBe("rejected"); await ctx.capture().submit("resolve"); expect(ctx.state.posts).toBe(1);
    ctx.state.readsFail = false; await ctx.capture().checkResult(); expect(ctx.capture().state.attempt).toBeNull();
    adminOrderCasesApi.resolve = async () => { ctx.state.posts++; ctx.state.detail.orderCase = { ...ctx.state.detail.orderCase, state: "RESOLVED", outcome: "CANCELLED", resolvedBy: 9, version: 2, resolutionComment: "Other admin" }; throw caseHttpError(409, "ORDER_CASE_ALREADY_RESOLVED"); };
    await ctx.capture().submit("resolve"); expect(ctx.capture().state).toMatchObject({ comment: "Решение & ? = +", attempt: { status: "conflict", checked: true } }); expect(ctx.state.posts).toBe(2);
  } finally { ctx.restore(); }
});

test("resolution refreshes both queues, cached admin/buyer/seller orders and this case history; late old GET cannot overwrite and unrelated data stays fresh", async () => {
  const ctx = setup(); const calls: string[] = [];
  const keys = [adminOrderCaseKeys.list(1, "OPEN", 0), adminOrderCaseKeys.list(1, "RESOLVED", 0), adminOrderKeys.list(1, { page: 0 }), ctx.scope.key(orderQueryKeys.customerOrders()), ctx.scope.key(orderQueryKeys.sellerOrders()), ctx.scope.key(orderQueryKeys.cases(201))];
  const unrelated = [["catalog"], adminOrderCaseKeys.list(2, "OPEN", 0), ctx.scope.key(orderQueryKeys.cases(202))];
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
  try {
    for (const key of [...keys, ...unrelated]) await ctx.client.fetchQuery({ queryKey: key, queryFn: async () => { calls.push(JSON.stringify(key)); return { fresh: ctx.state.detail.orderCase?.state }; } });
    let first = true;
    const late = ctx.client.fetchQuery({ queryKey: keys[0], staleTime: 0, queryFn: async () => {
      calls.push(JSON.stringify(keys[0]));
      if (first) { first = false; await gate; return { fresh: "OPEN" }; }
      return { fresh: ctx.state.detail.orderCase?.state };
    } }).catch(() => undefined);
    calls.length = 0; await ctx.begin().submit("resolve"); release(); await late;
    expect(new Set(calls)).toEqual(new Set(keys.map(key => JSON.stringify(key))));
    for (const key of keys) expect(ctx.client.getQueryData(key)).toEqual({ fresh: "RESOLVED" });
    for (const key of unrelated) expect(ctx.client.getQueryState(key)?.isInvalidated).toBe(false);
  } finally { release(); ctx.restore(); }
});

const stockCases = [
  ["CANCELLATION_REQUEST", "AWAITING_PAYMENT", "CANCELLED", "CANCELLED", true],
  ["CANCELLATION_REQUEST", "AWAITING_PAYMENT", "REJECTED", "AWAITING_PAYMENT", false],
  ["DISPUTE", "ON_THE_WAY", "BUYER", "FAILED", false],
  ["DISPUTE", "ASSEMBLING", "BUYER", "FAILED", true],
  ["DISPUTE", "ON_THE_WAY", "SELLER", "COMPLETED", false],
  ["PAYMENT_APPEAL", "CANCELLED", "BUYER", "CANCELLED", false],
  ["PAYMENT_APPEAL", "CANCELLED", "SELLER", "CANCELLED", false],
] satisfies [OrderCaseKind, OrderStatus, OrderCaseResolutionOutcome, OrderStatus, boolean][];

async function observeStockQueries(ctx: ReturnType<typeof setup>) {
  const affected = [
    productKeys.catalog(1),
    productKeys.detail(101),
    ctx.scope.key(cartKeys.all),
  ];
  const unrelated = [productKeys.catalog(2), productKeys.detail(102), ["private", 2, ...cartKeys.all]];
  let serverCount: number | null = 0;
  for (const queryKey of [...affected, ...unrelated]) {
    await ctx.client.fetchQuery({ queryKey, queryFn: async () => ({ count: serverCount }) });
  }
  return {
    setServerCount: (value: number | null) => { serverCount = value; },
    expectCounts: (expected: number | null) => {
      for (const key of affected) expect(ctx.client.getQueryData(key)).toEqual({ count: expected });
      for (const key of unrelated) expect(ctx.client.getQueryData(key)).toEqual({ count: 0 });
    },
  };
}

for (const [kind, previous, outcome, finalStatus, refresh] of stockCases) {
  test(`F08-D stock refresh after ${kind}/${previous}/${outcome}`, async () => {
    const ctx = setup();
    try {
      ctx.state.detail = adminCaseFixture(301, kind, previous);
      ctx.client.setQueryData(adminOrderCaseKeys.detail(1, 301), ctx.state.detail);
      const stock = await observeStockQueries(ctx);
      const resolve = adminOrderCasesApi.resolve;
      adminOrderCasesApi.resolve = async (id, command) => {
        const receipt = await resolve(id, command);
        ctx.state.detail.orderStatus = finalStatus;
        stock.setServerCount(7);
        return receipt;
      };
      const hook = ctx.begin();
      hook.edit({ outcome });
      await hook.submit("resolve");
      expect(ctx.capture().state.attempt).toMatchObject({ status: "accepted", checked: true, synced: true });
      expect(ctx.state.posts).toBe(1);
      stock.expectCounts(refresh ? 7 : 0);
    } finally { ctx.restore(); }
  });
}

for (const receipt of ["accepted", "lost"] as const) {
  test(`F08-D cancels pre-resolution stock reads at the ${receipt === "accepted" ? "POST receipt" : "GET confirmation"}`, async () => {
    const ctx = setup();
    const deferred = <T,>() => {
      let release!: (value: T) => void;
      const promise = new Promise<T>(resolve => { release = resolve; });
      return { promise, release };
    };
    const stockReply = deferred<number>();
    const control = deferred<void>();
    const controlStarted = deferred<void>();
    const keys = [
      [...productKeys.catalog(1), 50, {}, "DATE_DESC"],
      productKeys.detail(101),
      ctx.scope.key(cartKeys.all),
    ];
    const otherAccountKeys = [[...productKeys.catalog(2), 50, {}, "DATE_DESC"], ["private", 2, ...cartKeys.all]];
    const signals: AbortSignal[] = [];
    const readDetail = adminOrderCasesApi.detail;
    const resolve = adminOrderCasesApi.resolve;
    let active: Promise<void> | undefined;
    let staleReads: Promise<number>[] = [];
    try {
      const cachedCount = 3;
      let serverCount = 0;
      for (const key of [...keys, ...otherAccountKeys]) ctx.client.setQueryData(key, cachedCount);
      staleReads = keys.map((queryKey, index) => ctx.client.fetchQuery({
        queryKey,
        staleTime: 0,
        queryFn: context => {
          // Product details use a query function that does not consume the signal.
          if (index !== 1) signals.push(context.signal);
          return serverCount === 0 ? stockReply.promise : Promise.resolve(serverCount);
        },
      }));
      adminOrderCasesApi.detail = async (...args) => {
        if (ctx.state.posts) { controlStarted.release(); await control.promise; }
        return readDetail(...args);
      };
      adminOrderCasesApi.resolve = async (...args) => {
        const result = await resolve(...args);
        ctx.state.detail.orderStatus = "CANCELLED";
        delete ctx.state.detail.productId;
        serverCount = 7;
        if (receipt === "lost") throw new ApiError("Lost", "NETWORK_ERROR");
        return result;
      };
      const hook = ctx.begin();
      hook.edit({ outcome: "CANCELLED" });
      active = hook.submit("resolve");
      await controlStarted.promise;
      expect(ctx.capture().state.attempt).toMatchObject({ status: receipt === "accepted" ? "accepted" : "unknown", checked: false });
      if (receipt === "accepted") {
        expect(ctx.capture().state.attempt?.returnedCaseId).toBe(301);
        for (const key of keys) expect(ctx.client.getQueryState(key)).toMatchObject({ fetchStatus: "idle", isInvalidated: true });
        stockReply.release(0);
        // TanStack resolves a cancelled refetch with the reverted data when a cache entry exists.
        expect(await Promise.all(staleReads)).toEqual(keys.map(() => cachedCount));
        for (const key of keys) expect(ctx.client.getQueryData(key)).toBe(cachedCount);
      } else {
        for (const key of keys) expect(ctx.client.getQueryState(key)).toMatchObject({ fetchStatus: "fetching", isInvalidated: false });
        expect(signals.slice(0, 2).map(signal => signal.aborted)).toEqual([false, false]);
      }

      control.release();
      await active;
      stockReply.release(0);
      expect(await Promise.all(staleReads)).toEqual(keys.map(() => cachedCount));
      expect(signals.slice(0, 2).map(signal => signal.aborted)).toEqual([true, true]);
      for (const key of keys) expect(ctx.client.getQueryData(key)).toBe(7);
      for (const key of otherAccountKeys) {
        expect(ctx.client.getQueryData(key)).toBe(cachedCount);
        expect(ctx.client.getQueryState(key)?.isInvalidated).toBe(false);
      }
      expect(ctx.capture().state.attempt).toMatchObject({ status: "accepted", checked: true, synced: true });
      expect(ctx.state.posts).toBe(1);
    } finally {
      control.release();
      stockReply.release(0);
      await Promise.allSettled([active, ...staleReads]);
      ctx.restore();
    }
  });
}

for (const receipt of ["accepted", "rejected", "lost"] as const) {
  test(`F08-D stock refresh for cancellation with ${receipt} receipt and a failed control GET`, async () => {
    const ctx = setup();
    try {
      const stock = await observeStockQueries(ctx);
      const resolve = adminOrderCasesApi.resolve;
      adminOrderCasesApi.resolve = async (id, command) => {
        ctx.state.readsFail = true;
        if (receipt === "rejected") {
          ctx.state.posts++;
          throw caseHttpError(400, "ORDER_CASE_INVALID_TRANSITION");
        }
        await resolve(id, command);
        ctx.state.detail.orderStatus = "CANCELLED";
        if (receipt === "lost") throw new ApiError("Lost", "NETWORK_ERROR");
        return id;
      };
      const hook = ctx.begin();
      hook.edit({ outcome: "CANCELLED" });
      stock.setServerCount(null);
      await hook.submit("resolve");
      stock.expectCounts(receipt === "accepted" ? null : 0);
      ctx.state.readsFail = false;
      await ctx.capture().checkResult();
      stock.expectCounts(receipt === "rejected" ? 0 : null);
      expect(ctx.state.posts).toBe(1);
    } finally { ctx.restore(); }
  });
}

test("refresh keeps draft; account teardown discards all private/admin state and late POST cannot recreate it", async () => {
  const ctx = setup(); const auth = useAuthStore.getState(); useAuthStore.setState({ isInitialized: true, isAuthenticated: true, accountRevision: 1 });
  const unbind = bindPrivateDataLifecycle(ctx.client, ctx.scope, () => {}, () => {});
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
  adminOrderCasesApi.resolve = async () => { ctx.state.posts++; await gate; return 301; };
  try {
    const pending = ctx.begin().submit("resolve"); await expect.poll(() => ctx.state.posts).toBe(1);
    useAuthStore.setState({ sessionRevision: auth.sessionRevision + 1 }); expect(ctx.capture().state.comment).toBe("Решение & ? = +");
    useAuthStore.setState({ accountRevision: 2 }); release(); await pending; expect(ctx.client.getQueryCache().getAll()).toEqual([]);
  } finally { release(); unbind(); ctx.restore(); useAuthStore.setState(auth, true); }
});

test("offline does not queue POST for a later reconnect", async () => {
  const ctx = setup(); const online = onlineManager.isOnline(); adminOrderCasesApi.resolve = async () => { ctx.state.posts++; throw new ApiError("Offline", "NETWORK_ERROR"); };
  try { const hook = ctx.begin(); onlineManager.setOnline(false); await hook.submit("resolve"); expect(ctx.capture().state.busy).toBe(false); expect(ctx.state.posts).toBe(0); onlineManager.setOnline(true); await ctx.capture().submit("resolve"); expect(ctx.state.posts).toBe(1); }
  finally { onlineManager.setOnline(online); ctx.restore(); }
});

for (const unknown of [false, true]) test(`settled Telegram accepted=${!unknown} keeps its own replay guard while OPEN/B permits independent resolve`, async () => {
  const ctx = setup();
  adminOrderCasesApi.telegram = async (_, url) => {
    ctx.state.puts++; ctx.state.readsFail = true;
    ctx.state.detail = { ...ctx.state.detail, orderCase: { ...ctx.state.detail.orderCase, telegramUrl: url } };
    if (unknown) throw new ApiError("Lost", "NETWORK_ERROR");
    return 301;
  };
  try {
    await ctx.begin().submit("telegram");
    ctx.capture().continueAfterTelegram(); await ctx.capture().submit("resolve"); expect(ctx.state.posts).toBe(0);
    ctx.state.readsFail = false; ctx.state.detail.orderCase!.telegramUrl = "https://t.me/newer_B";
    await ctx.capture().checkResult();
    expect(ctx.capture().state.attempt).toMatchObject({ status: unknown ? "unknown" : "accepted", checked: false, openChecked: true, synced: true });
    ctx.capture().continueAfterTelegram();
    expect(ctx.capture().state.telegramAttempt).toMatchObject({ url: "https://t.me/case", status: unknown ? "unknown" : "accepted", checked: false });
    await ctx.capture().submit("telegram"); expect(ctx.state.puts).toBe(1);
    await ctx.capture().submit("resolve"); expect(ctx.state.posts).toBe(1);
    expect(ctx.state.detail.orderCase!.telegramUrl).toBe("https://t.me/newer_B");
  } finally { ctx.restore(); }
});

test("late Telegram PUT after account teardown cannot restore a guard or permit a resolve in the next scope", async () => {
  const ctx = setup(); const auth = useAuthStore.getState(); useAuthStore.setState({ isInitialized: true, isAuthenticated: true, accountRevision: 1 });
  const unbind = bindPrivateDataLifecycle(ctx.client, ctx.scope, () => {}, () => {});
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
  adminOrderCasesApi.telegram = async () => { ctx.state.puts++; await gate; return 301; };
  try {
    const pending = ctx.begin().submit("telegram"); await expect.poll(() => ctx.state.puts).toBe(1);
    const old = ctx.capture(); useAuthStore.setState({ accountRevision: 2 }); release(); await pending;
    old.continueAfterTelegram(); await old.submit("resolve");
    expect(ctx.state.posts).toBe(0); expect(ctx.client.getQueryCache().getAll()).toEqual([]);
  } finally { release(); unbind(); ctx.restore(); useAuthStore.setState(auth, true); }
});

for (const kind of ["resolve", "telegram"] as const) test(`F08-A: чужой ID ответа ${kind} сохраняет неопределённость при совпадающем GET`, async () => {
  const original = adminOrderCasesApi[kind];
  const ctx = setup();
  const adapter = authClient.defaults.adapter;
  authClient.defaults.adapter = async config => {
    if (kind === "resolve") Object.assign(ctx.state.detail.orderCase!, { state: "RESOLVED", outcome: "REJECTED", resolutionComment: "Решение & ? = +" });
    else ctx.state.detail.orderCase!.telegramUrl = "https://t.me/case";
    return { config, status: 200, statusText: "OK", headers: {}, data: "999" };
  };
  try {
    Object.assign(adminOrderCasesApi, { [kind]: original });
    await ctx.begin().submit(kind);
    await ctx.capture().checkResult();
    expect(ctx.capture().state.attempt).toMatchObject({ status: "unknown", checked: false });
  } finally { authClient.defaults.adapter = adapter; ctx.restore(); }
});

for (const operation of ["DISPUTE", "PAYMENT_APPEAL", "resolve", "telegram"] as const) test(`F08-B ${operation}: только подтверждённые пары маршрута и refresh`, () => {
  const classify = (http: number, code: string, refreshed = false) => caseRejectionCode(caseHttpError(http, code, code, refreshed), operation);
  for (const http of [408, 418, 503, 404]) {
    for (const code of ["BAD_REQUEST", "ORDER_CASE_INVALID_TRANSITION", "IMAGE_NOT_FOUND", "ORDER_NOT_FOUND"]) expect(classify(http, code)).toBeUndefined();
  }
  expect(classify(400, "NEW_CODE")).toBeUndefined();
  const conflicting = caseHttpError(503, "BAD_REQUEST");
  conflicting.response!.data.status = 400;
  expect(caseRejectionCode(conflicting, operation)).toBeUndefined();
  expect(classify(403, "ACCESS_DENIED")).toBe("ACCESS_DENIED");
  expect(classify(400, "ORDER_CASE_INVALID_TRANSITION")).toBe("ORDER_CASE_INVALID_TRANSITION");
  expect(classify(401, "TOKEN_INVALID_OR_EXPIRED")).toBeUndefined();
  expect(classify(401, "TOKEN_INVALID_OR_EXPIRED", true)).toBe("TOKEN_INVALID_OR_EXPIRED");
  expect(classify(400, "ORDER_CASE_INVALID_OUTCOME")).toBe(operation === "resolve" ? "ORDER_CASE_INVALID_OUTCOME" : undefined);
  expect(classify(409, "PAYMENT_APPEAL_ALREADY_EXISTS")).toBe(operation === "PAYMENT_APPEAL" ? "PAYMENT_APPEAL_ALREADY_EXISTS" : undefined);
  expect(classify(409, "ORDER_CASE_ALREADY_RESOLVED")).toBe(operation === "resolve" || operation === "telegram" ? "ORDER_CASE_ALREADY_RESOLVED" : undefined);
});

for (const author of [1, 9, null]) test(`F08-B resolve: потерянный POST и одинаковый текст, resolvedBy=${author}`, async () => {
  const ctx = setup();
  adminOrderCasesApi.resolve = async (_, request) => {
    ctx.state.posts++;
    ctx.state.detail = { ...ctx.state.detail, orderCase: { ...ctx.state.detail.orderCase, state: "RESOLVED", version: 5,
      outcome: request.outcome, resolutionComment: request.comment, resolvedBy: author } };
    throw new Error("Соединение потеряно");
  };
  try {
    await ctx.begin().submit("resolve");
    await ctx.capture().checkResult();
    expect(ctx.capture().state.attempt?.status).toBe(author === 1 ? "accepted" : author === 9 ? "conflict" : "unknown");
    if (author === 9) expect(ctx.capture().state.message).toContain("другой ADMIN #9");
    expect(ctx.capture().canEdit).toBe(false);
    const terminal = structuredClone(ctx.state.detail);
    ctx.client.removeQueries({ queryKey: adminOrderCaseKeys.detail(1, 301), exact: true });
    for (const version of [4, 5, 6]) {
      ctx.state.detail = adminCaseFixture(301, "CANCELLATION_REQUEST", "AWAITING_PAYMENT");
      ctx.state.detail.orderCase!.version = version;
      await expect(readAdminCase(ctx.client, ctx.scope, 301, new AbortController().signal)).rejects.toThrow("противоречат");
      expect(ctx.client.getQueryData(ctx.scope.key(["adminCaseEvidence", 301]))).toEqual(terminal);
      expect(ctx.client.getQueryData(adminOrderCaseKeys.detail(1, 301))).toBeUndefined();
      await ctx.capture().submit("resolve");
      await ctx.capture().submit("telegram");
    }
    expect([ctx.state.posts, ctx.state.puts]).toEqual([1, 0]);
  } finally { ctx.restore(); }
});

for (const command of ["resolve", "telegram"] as const) test(`F08-B ${command}: свежий GET с изменённым контекстом останавливает запись`, async () => {
  const changes: ((d: OrderCaseDetail) => void)[] = [
    d => { d.buyerId = 77; }, d => { d.sellerId = 77; }, d => { d.orderCase!.orderId = 77; },
    d => { d.orderCase!.id = 77; }, d => { d.orderCase!.kind = "DISPUTE"; },
    d => { d.orderCase!.version = 2; }, d => { d.orderCase!.version = 0; },
    d => { d.orderStatus = "FAILED"; }, d => { d.orderCase!.previousOrderStatus = "BOOKED"; },
    d => { d.caseImages = [777]; }, d => { d.orderCase!.state = "RESOLVED"; },
  ];
  for (const change of changes) {
    const ctx = setup();
    try {
      const hook = ctx.begin();
      ctx.state.detail = structuredClone(ctx.state.detail);
      change(ctx.state.detail);
      await hook.submit(command);
      expect([ctx.state.posts, ctx.state.puts]).toEqual([0, 0]);
      expect(ctx.capture().state.outcome).toBe("REJECTED");
    } finally { ctx.restore(); }
  }
});

test("F08-B: после CANCELLED устаревшая история покупок оставляет сверку GET доступной", async () => {
  const ctx = setup();
  let histories: { status: string; changedAt: string }[] = [];
  try {
    await ctx.client.fetchQuery({ queryKey: ctx.scope.key(orderQueryKeys.customerOrders()),
      queryFn: async () => [{ orderId: 201, actualStatus: "CANCELLED", histories }] });
    const form = ctx.begin();
    form.edit({ outcome: "CANCELLED" });
    adminOrderCasesApi.resolve = async (_, request) => {
      ctx.state.posts++;
      ctx.state.detail = { ...ctx.state.detail, orderStatus: "CANCELLED", orderCase: { ...ctx.state.detail.orderCase,
        state: "RESOLVED", outcome: request.outcome, resolutionComment: request.comment, resolvedBy: 1, version: 2 } };
      return 301;
    };
    await form.submit("resolve");
    expect(ctx.capture().state.attempt).toMatchObject({ checked: true, synced: false });
    histories = [{ status: "CANCELLED", changedAt: "02.12.2026 10:00:00" }];
    await ctx.capture().checkResult();
    expect(ctx.capture().state.attempt).toMatchObject({ checked: true, synced: true });
    expect(ctx.state.posts).toBe(1);
  } finally { ctx.restore(); }
});

test("F08-B follow-up: CANCELLED waits for the cancellation event in ADMIN page rows", async () => {
  const ctx = setup();
  const key = adminOrderKeys.list(1, { page: 0, agentId: 10 });
  let histories: { status: OrderStatus; changedAt: string }[] = [];
  try {
    await ctx.client.fetchQuery({ queryKey: key,
      queryFn: async () => ({ rows: [{ orderId: 201, actualStatus: "CANCELLED", histories }], serverCount: 1 }) });
    const form = ctx.begin();
    form.edit({ outcome: "CANCELLED" });
    adminOrderCasesApi.resolve = async (_, request) => {
      ctx.state.posts++;
      ctx.state.detail = { ...ctx.state.detail, orderStatus: "CANCELLED", orderCase: { ...ctx.state.detail.orderCase,
        state: "RESOLVED", outcome: request.outcome, resolutionComment: request.comment, resolvedBy: 1, version: 2 } };
      return 301;
    };
    await form.submit("resolve");
    expect(ctx.capture().state.attempt).toMatchObject({ status: "accepted", checked: true, synced: false });
    histories = [{ status: "CANCELLED", changedAt: "02.12.2026 10:00:00" }];
    await ctx.capture().checkResult();
    expect(ctx.capture().state.attempt).toMatchObject({ status: "accepted", checked: true, synced: true });
    expect(ctx.state.posts).toBe(1);
  } finally { ctx.restore(); }
});

test("F08-B: новый caseId того же заказа и другой заказ независимы от завершения и позднего GET", async () => {
  const ctx = setup();
  try {
    const closed = adminCaseFixture(301);
    closed.orderCase = { ...closed.orderCase, version: 5, state: "RESOLVED", resolvedBy: 9, outcome: "BUYER" };
    closed.orderStatus = "FAILED";
    const read = (id: number) => readAdminCase(ctx.client, ctx.scope, id, new AbortController().signal);
    ctx.state.detail = closed;
    await read(301);
    for (const [id, orderId] of [[302, 201], [17, 202]]) {
      ctx.state.detail = adminCaseFixture(id, "DISPUTE", "ON_THE_WAY", orderId);
      expect((await read(id)).orderCase).toMatchObject({ id, orderId, state: "OPEN" });
    }
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    adminOrderCasesApi.detail = async () => { await gate; return closed; };
    const pending = read(301);
    ctx.scope.dispose();
    ctx.client.clear();
    release();
    await expect(pending).rejects.toThrow();
    expect(ctx.client.getQueryCache().getAll()).toHaveLength(0);
  } finally { ctx.restore(); }
});

test("F08-B: пропущенный автор после очистки деталей позволяет прочитать решение, противоречивый автор требует сверки", async () => {
  const ctx = setup();
  try {
    const read = () => readAdminCase(ctx.client, ctx.scope, 301, new AbortController().signal);
    ctx.state.detail = { ...ctx.state.detail, orderCase: { ...ctx.state.detail.orderCase, state: "RESOLVED",
      version: 5, outcome: "REJECTED", resolvedBy: 9, resolutionComment: "Решение" } };
    await read();
    ctx.client.removeQueries({ queryKey: adminOrderCaseKeys.detail(1, 301), exact: true });
    ctx.state.detail = { ...ctx.state.detail, orderCase: { ...ctx.state.detail.orderCase, resolvedBy: null } };
    expect((await read()).orderCase).toMatchObject({ state: "RESOLVED", resolvedBy: null, resolutionComment: "Решение" });
    ctx.state.detail = { ...ctx.state.detail, orderCase: { ...ctx.state.detail.orderCase, resolvedBy: 1 } };
    await expect(read()).rejects.toThrow("противоречат");
    expect([ctx.state.posts, ctx.state.puts]).toEqual([0, 0]);
  } finally { ctx.restore(); }
});

test("F08-B: просмотр без ввода не оставляет операцию, после подтверждения работает обычный GC", async () => {
  const ctx = setup();
  const key = ["admin", 1, "case-operation", 301];
  ctx.client.setQueryDefaults(key, { gcTime: 10 });
  try {
    ctx.capture();
    expect(ctx.client.getQueryState(key)).toBeUndefined();
    await ctx.begin().submit("resolve");
    expect(ctx.capture().state.attempt).toMatchObject({ synced: true, checked: true });
    await expect.poll(() => ctx.client.getQueryState(key)).toBeUndefined();
    expect(ctx.client.getQueryData(ctx.scope.key(["adminCaseEvidence", 301]))).toMatchObject({ orderCase: { state: "RESOLVED" } });
  } finally { ctx.restore(); }
});
