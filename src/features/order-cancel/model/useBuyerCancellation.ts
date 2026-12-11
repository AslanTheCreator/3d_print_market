import { useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { isAxiosError } from "axios";
import { useQueryClient } from "@tanstack/react-query";
import { cartKeys } from "@/entities/cart";
import { productKeys } from "@/entities/product";
import { useProfileUser } from "@/entities/user";
import { adminOrderCaseKeys, adminOrderKeys, hasAdminOrderCaseAccess, cancellationSnapshot, competingOrderWrite, customerCancellation, hasCurrentDeliveryVersion, hasTermsVersion, readParticipantOrders, shareOrderRows, readParticipantCases, shareParticipantCases, useOrderCaseEvidence,
  orderQueryKeys, orderCaseEvidence, cancellationHistoryAgrees, postCustomerCancellation, type ListOrdersModel, type OrderCancel } from "@/entities/order";
import { ApiError } from "@/shared/lib/errorHandler";
import { usePrivateScope } from "@/shared/lib/query";
import { useNotification } from "@/shared/ui/notification";

type Intent = { kind: "request" | "direct"; buyer: number; seller: number; reason: string; baseline: number; caseId?: number; ambiguous?: boolean };
interface State {
  busy: boolean;
  accepted?: boolean;
  recovery: "none" | "unknown" | "accepted" | "rejected" | "openConflict";
  draft: { reason: string; comment: string };
  message: string;
  version?: number;
  intent?: Intent;
}
const initial: State = { busy: false, recovery: "none", draft: { reason: "", comment: "" }, message: "" };
const unknown = "Результат отмены не подтверждён. Повторная отправка заблокирована. Проверьте результат позже.";
const conflict = "Сервер отклонил действие из-за открытого обращения. Его номер в ответе отсутствует. До сверки повторная отправка заблокирована.";
const validId = (id: unknown): id is number => typeof id === "number" && Number.isSafeInteger(id) && id > 0;

export function useBuyerCancellation(order: ListOrdersModel, open: boolean) {
  const client = useQueryClient();
  const scope = usePrivateScope();
  const profile = useProfileUser();
  const actor = profile.isSuccess ? profile.data?.id : undefined;
  const seller = order.product.sellerId;
  const id = order.orderId;
  const evidence = useOrderCaseEvidence(id);
  const key = scope.key(orderQueryKeys.cancelAttempt(id));
  const listKey = scope.key(orderQueryKeys.customerOrders());
  const casesKey = scope.key(orderQueryKeys.cases(id));
  const get = () => client.getQueryData<State>(key) ?? initial;
  const cache = client.getQueryCache();
  const subscribe = cache.subscribe.bind(cache);
  const state = useSyncExternalStore(subscribe, get, get);
  const competing = () => !!actor && competingOrderWrite(client, scope, id, seller, actor);
  const reviewBlocked = useSyncExternalStore(subscribe, competing, () => false);
  const { showNotification } = useNotification();
  const snapshot = cancellationSnapshot(order);
  const view = useRef({ id, actor, open, snapshot });
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    view.current = { id, actor, open, snapshot };
    return () => { mounted.current = false; };
  }, [id, actor, open, snapshot]);
  const active = () => mounted.current && scope.isCurrent() && view.current.id === id && view.current.actor === actor;
  const update = (patch: Partial<State>) => {
    if (!scope.isCurrent()) return;
    const next = { ...get(), ...patch };
    if (!next.busy && !next.accepted && next.recovery === "none" && !next.intent && !next.version &&
        !next.draft.reason && !next.draft.comment && !next.message) {
      client.removeQueries({ queryKey: key, exact: true });
      return;
    }
    cache.build(client, { queryKey: key, gcTime: Infinity });
    client.setQueryData<State>(key, next);
  };
  async function read() {
    await Promise.all([listKey, casesKey].map(queryKey => client.cancelQueries({ queryKey, exact: true })));
    if (!scope.isCurrent()) throw Error();
    const [orders, cases] = await Promise.all([
      client.fetchQuery({ queryKey: listKey, staleTime: 0, retry: false, structuralSharing: shareOrderRows(client, scope, true), queryFn: ({ signal }) => readParticipantOrders(client, scope, "customer", signal, id) }),
      client.fetchQuery({ queryKey: casesKey, staleTime: 0, retry: false, structuralSharing: shareParticipantCases(client, scope, id), queryFn: ({ signal }) => readParticipantCases(client, scope, id, signal) }),
    ]);
    if (!scope.isCurrent() || !validId(actor)) throw Error();
    const row = orders.find(item => item.orderId === id);
    if (!row || !validId(seller) || row.product.sellerId !== seller || seller === actor || !hasTermsVersion(row.termsVersion) || !hasCurrentDeliveryVersion(client, scope, row) ||
      row.termsVersion < Math.max(get().version ?? 0, client.getQueryData<number>(scope.key(["customerPaymentVersion", seller, id])) ?? 0) || cases.some(d => d.orderCase?.orderId !== id || !validId(d.orderCase.id) ||
      !["OPEN", "RESOLVED"].includes(d.orderCase.state ?? "") || (d.sellerId != null && d.sellerId !== seller) ||
      (d.buyerId != null && d.buyerId !== actor) || (d.orderStatus != null && d.orderStatus !== row.actualStatus))) throw Error();
    if (new Set(cases.map(detail => detail.orderCase!.id)).size !== cases.length) throw Error();
    if (orderCaseEvidence(client, scope, id)?.incomplete) throw Error();
    update({ version: row.termsVersion });
    return { row, cases };
  }
  async function check(done?: () => void) {
    const { intent, recovery } = get();
    if (!intent || intent.buyer !== actor || intent.seller !== seller) return;
    try {
      const { row, cases } = await read();
      if (!scope.isCurrent()) return;
      if (recovery === "openConflict") {
        update({ message: conflict });
        return;
      }
      if (recovery === "rejected") {
        update({ recovery: "none", intent: undefined, message: "Сервер отклонил действие. Данные обновлены. Проверьте условия перед новой отправкой." });
        return;
      }
      const matches = cases.filter(({ orderCase: c }) => c && validId(c.id) && c.id > intent.baseline &&
        (intent.caseId === undefined || c.id === intent.caseId) && c.kind === "CANCELLATION_REQUEST" &&
        c.openedBy === actor && c.openingComment === intent.reason);
      if (intent.kind === "request" && !intent.caseId && (intent.ambiguous || matches.length > 1)) {
        update({ intent: { ...intent, ambiguous: true }, message: unknown });
        return;
      }
      const confirmed = intent.kind === "direct" ? cancellationHistoryAgrees(row) : matches.length === 1;
      if (!confirmed) { update({ message: unknown }); return; }
      const decision = intent.kind === "request" ? matches[0]?.orderCase : undefined;
      const approved = decision?.state === "RESOLVED" && decision.outcome === "CANCELLED";
      if (decision?.state === "RESOLVED" && decision.outcome !== "REJECTED" && !(approved && cancellationHistoryAgrees(row, cases))) {
        update({ recovery: "accepted", intent: { ...intent, caseId: decision.id! },
          message: "Создание обращения подтверждено. Решение и состояние заказа требуют сверки. Повторная отправка заблокирована." });
        return;
      }
      const message = intent.kind === "direct" ? "Заказ отменён" : "Запрос отмены отправлен";
      update({ ...initial, busy: true, accepted: intent.kind === "direct" || approved, intent: undefined, version: row.termsVersion!, message });
      const keys: (readonly unknown[])[] = [scope.key(orderQueryKeys.sellerOrders())];
      if (hasAdminOrderCaseAccess(client, scope.id)) {
        keys.push(adminOrderKeys.all(scope.id));
        if (intent.kind === "request") keys.push(adminOrderCaseKeys.lists(scope.id));
      }
      if (intent.kind === "direct") keys.push(scope.key(orderQueryKeys.orderData(row.product.id)));
      if (intent.kind === "direct") keys.push(scope.key(cartKeys.all));
      for (const queryKey of keys) void client.invalidateQueries({ queryKey });
      if (intent.kind === "direct") {
        void client.invalidateQueries({ queryKey: productKeys.detail(row.product.id) });
        void client.invalidateQueries({ queryKey: productKeys.lists() });
      }
      if (active()) { showNotification(message, "success"); done?.(); }
    } catch {
      update({ message: recovery === "openConflict" ? conflict + " Не удалось обновить историю." :
        "Не удалось проверить результат отмены. Проверьте результат позже." });
    }
  }
  async function submit(params: OrderCancel, done?: () => void) {
    const kind = customerCancellation(order);
    const reason = params.comment.trim();
    if (!active() || !view.current.open || !validId(actor) || !reason || competing() || orderCaseEvidence(client, scope, id)?.cancelled || get().busy || get().accepted || get().recovery !== "none" ||
      (kind !== "direct" && kind !== "request")) return;
    const version = Math.max(get().version ?? 0, order.termsVersion ?? 0);
    update({ busy: true, version, message: "" });
    try {
      const { row, cases } = await read();
      if (!active() || !view.current.open || competing() || orderCaseEvidence(client, scope, id)?.cancelled || kind !== customerCancellation(row, cases) ||
        view.current.snapshot !== snapshot || snapshot !== cancellationSnapshot(row)) {
        update({ message: "Условия изменились. Проверьте заказ и подтвердите новое действие." }); return;
      }
      const baseline = cases.reduce((max, d) => Math.max(max, d.orderCase!.id!), orderCaseEvidence(client, scope, id)?.closedThrough ?? 0);
      const intent: Intent = { kind, reason, buyer: actor, seller, baseline };
      update({ intent, recovery: "unknown" });
      try {
        const result = await postCustomerCancellation(id, kind, reason, scope.signal);
        update({ intent: { ...intent, caseId: kind === "request" ? result : undefined }, recovery: "accepted" });
      } catch (error) {
        if (error instanceof ApiError && isAxiosError(error.originalError) && error.originalError.response?.status === error.statusCode &&
          error.statusCode === 409 && error.code === "ORDER_CASE_ALREADY_OPEN") update({ recovery: "openConflict", message: conflict });
        else if (error instanceof ApiError && isAxiosError(error.originalError) && error.originalError.response?.status === error.statusCode && (
          (error.statusCode === 400 && (error.code === "BAD_REQUEST" || (kind === "request" && error.code === "ORDER_CASE_INVALID_TRANSITION"))) ||
          (error.statusCode === 401 && error.code === "TOKEN_INVALID_OR_EXPIRED" && error.originalError.config?.rejectedAfterRefresh) ||
          (error.statusCode === 403 && error.code === "ACCESS_DENIED")
        )) update({ recovery: "rejected" });
      }
      if (scope.isCurrent()) await check(done);
    } catch { update({ message: "Не удалось сверить заказ и обращения. Обновите данные перед отправкой." }); }
    finally { update({ busy: false }); }
  }
  return {
    buyerId: actor, cancelOrder: submit, draft: state.draft, reviewBlocked, isPending: state.busy,
    isAccepted: !!state.accepted || !!evidence?.cancelled,
    needsCaseSync: !!evidence?.incomplete || (!!evidence?.cancelled && !cancellationHistoryAgrees(order, evidence.open)),
    refreshOrder: () => client.invalidateQueries({ queryKey: listKey, exact: true }),
    requiresCheck: state.recovery !== "none", recoveryMessage: state.message,
    setDraft: (patch: Partial<State["draft"]>) => { if (!get().busy && get().recovery === "none") update({ draft: { ...get().draft, ...patch } }); },
    resetDraft: () => { if (!get().busy && get().recovery === "none" && get() !== initial) update({ draft: initial.draft }); },
    checkResult: async (done?: () => void) => {
      if (!active() || get().busy || get().recovery === "none") return;
      update({ busy: true });
      try { await check(done); } finally { update({ busy: false }); }
    },
  };
}
