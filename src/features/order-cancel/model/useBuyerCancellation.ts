import { useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { isAxiosError } from "axios";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { cartKeys } from "@/entities/cart";
import { productKeys } from "@/entities/product";
import { useProfileUser } from "@/entities/user";
import { adminOrderCaseKeys, adminOrderKeys, hasAdminOrderCaseAccess, cancellationSnapshot, competingOrderWrite, competingOrderWriteDependencies, hasCurrentDeliveryVersion, hasTermsVersion, readParticipantOrders, shareOrderRows, readParticipantCases, shareParticipantCases, useOrderCaseEvidence,
  orderQueryKeys, orderCaseEvidence, cancellationHistoryAgrees, postCustomerCancellation, promoCheckoutId, matchesPromoParty, promoCancellationMode, caseMatchesParty, OrderCasePartyConflict,
  canRequestPromoCancellation, promoGroupRows, promoGroupMember, promoGroupConfirmed, type CancellationRole, type PromoGroupMember, type PromoParty,
  type ListOrdersDto, type ListOrdersModel, type OrderCancel, type OrderCaseDetail } from "@/entities/order";
import { ApiError } from "@/shared/lib/errorHandler";
import { subscribeToCache, subscribeToRelatedQueries, usePrivateScope, type PrivateScope } from "@/shared/lib/query";
import { useNotification } from "@/shared/ui/notification";

type Intent = { kind: "request" | "direct"; buyer: number; seller: number; reason: string; baseline: number; caseId?: number; ambiguous?: boolean; group?: ListOrdersDto[] };
type Proposal = { checkoutId: string | null; reason: string; phase: "required" | "cannot"; members: PromoGroupMember[]; knownRows?: ListOrdersDto[]; canConfirm: boolean; canRequest: boolean };
interface State {
  busy: boolean;
  accepted?: boolean;
  recovery: "none" | "unknown" | "accepted" | "rejected" | "openConflict";
  draft: { reason: string; comment: string };
  message: string;
  version?: number;
  intent?: Intent;
  proposal?: Proposal;
  groupOwner?: number;
  previous?: State;
}
const initial: State = { busy: false, recovery: "none", draft: { reason: "", comment: "" }, message: "" };
const unknown = "Результат отмены не подтверждён. Повторная отправка заблокирована. Проверьте результат позже.";
const conflict = "Сервер отклонил действие из-за открытого обращения. Его номер в ответе отсутствует. До сверки повторная отправка заблокирована.";
const validId = (id: unknown): id is number => typeof id === "number" && Number.isSafeInteger(id) && id > 0;

function cancellationGroupStore(client: QueryClient, scope: PrivateScope, id: number) {
  const ownKey = scope.key(orderQueryKeys.cancelAttempt(id));
  const readOwn = () => client.getQueryData<State>(ownKey) ?? initial;
  const ownerKey = () => scope.key(orderQueryKeys.cancelAttempt(readOwn().groupOwner ?? id));
  let previous: { own: State; state: State } | undefined;
  const read = () => {
    const own = readOwn();
    const state = own.groupOwner === undefined ? own : client.getQueryData<State>(ownerKey()) ?? initial;
    if (!previous || previous.own !== own || previous.state !== state) previous = { own, state };
    return previous;
  };
  const subscribe = (notify: () => void) => subscribeToRelatedQueries(client, [ownKey], () => [ownerKey()], notify);
  return { read, subscribe };
}

export function useBuyerCancellation(order: ListOrdersModel, open: boolean, role: CancellationRole = "customer") {
  const client = useQueryClient();
  const scope = usePrivateScope();
  const profile = useProfileUser();
  const actor = profile.isSuccess ? profile.data?.id : undefined;
  const seller = order.product.sellerId;
  const buyer = role === "customer" ? actor : order.userInfo.id;
  const id = order.orderId;
  const evidence = useOrderCaseEvidence(id);
  const key = scope.key(orderQueryKeys.cancelAttempt(id));
  const listKey = scope.key(role === "customer" ? orderQueryKeys.customerOrders() : orderQueryKeys.sellerOrders());
  const casesKey = scope.key(orderQueryKeys.cases(id));
  const ownState = () => client.getQueryData<State>(key) ?? initial;
  const ownerId = () => ownState().groupOwner ?? id;
  const get = () => client.getQueryData<State>(scope.key(orderQueryKeys.cancelAttempt(ownerId()))) ?? initial;
  const cache = client.getQueryCache();
  const group = useMemo(() => cancellationGroupStore(client, scope, id), [client, scope, id]);
  const { own, state } = useSyncExternalStore(group.subscribe, group.read, group.read);
  const competing = () => !!actor && competingOrderWrite(client, scope, id, seller, buyer);
  const subscribeCompeting = useMemo(() => (notify: () => void) =>
    subscribeToCache(client, competingOrderWriteDependencies(scope, id, seller, buyer), notify), [client, scope, id, seller, buyer]);
  const reviewBlocked = useSyncExternalStore(subscribeCompeting, competing, () => false);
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
  const party = (): PromoParty => {
    if (!validId(actor) || !validId(buyer) || !validId(seller) || buyer === seller ||
        (role === "seller" && actor !== seller)) throw Error();
    return { actor, buyer, seller, role };
  };
  const update = (patch: Partial<State>) => {
    if (!scope.isCurrent()) return;
    const ownerKey = scope.key(orderQueryKeys.cancelAttempt(ownerId()));
    const next = { ...get(), ...patch };
    if (!next.busy && !next.accepted && next.recovery === "none" && !next.intent && !next.version &&
        !next.draft.reason && !next.draft.comment && !next.message && !next.proposal) {
      client.removeQueries({ queryKey: ownerKey, exact: true });
      return;
    }
    cache.build(client, { queryKey: ownerKey, gcTime: Infinity });
    client.setQueryData<State>(ownerKey, next);
  };
  const checkCaseParty = (orderId: number) => (rows: OrderCaseDetail[]) => {
    if (rows.some(detail => !caseMatchesParty(detail, { orderId, buyerId: buyer, sellerId: seller }))) throw new OrderCasePartyConflict();
  };
  async function read() {
    await Promise.all([listKey, casesKey].map(queryKey => client.cancelQueries({ queryKey, exact: true })));
    if (!scope.isCurrent()) throw Error();
    const [orders, cases] = await Promise.all([
      client.fetchQuery({ queryKey: listKey, staleTime: 0, retry: false, structuralSharing: shareOrderRows(client, scope, role), queryFn: ({ signal }) => readParticipantOrders(client, scope, role, signal, id) }),
      client.fetchQuery({ queryKey: casesKey, staleTime: 0, retry: false, structuralSharing: shareParticipantCases(client, scope, id), queryFn: ({ signal }) => readParticipantCases(client, scope, id, signal, false, checkCaseParty(id)) }),
    ]);
    if (!scope.isCurrent() || !validId(actor)) throw Error();
    const row = orders.find(item => item.orderId === id);
    if (!row || !validId(seller) || row.product.sellerId !== seller || seller === buyer ||
      (role === "seller" && !matchesPromoParty(row, party())) || !hasTermsVersion(row.termsVersion) || !hasCurrentDeliveryVersion(client, scope, row) ||
      row.termsVersion < Math.max(get().version ?? 0, client.getQueryData<number>(scope.key(["customerPaymentVersion", seller, id])) ?? 0) || cases.some(d => d.orderCase?.orderId !== id || !validId(d.orderCase.id) ||
      !["OPEN", "RESOLVED"].includes(d.orderCase.state ?? "") || (d.sellerId != null && d.sellerId !== seller) ||
      (d.buyerId != null && d.buyerId !== buyer) || (d.orderStatus != null && d.orderStatus !== row.actualStatus))) throw Error();
    if (new Set(cases.map(detail => detail.orderCase!.id)).size !== cases.length) throw Error();
    if (orderCaseEvidence(client, scope, id)?.incomplete) throw Error();
    update({ version: row.termsVersion });
    return { row, cases, orders };
  }
  async function freshOrders(target: number) {
    await client.cancelQueries({ queryKey: listKey, exact: true });
    const rows = await readParticipantOrders(client, scope, role, scope.signal, target);
    if (!scope.isCurrent()) throw Error();
    return rows;
  }
  async function memberCases(row: ListOrdersDto) {
    const queryKey = scope.key(orderQueryKeys.cases(row.orderId));
    await client.cancelQueries({ queryKey, exact: true });
    const cases = await readParticipantCases(client, scope, row.orderId, scope.signal, false, checkCaseParty(row.orderId));
    if (!scope.isCurrent() || orderCaseEvidence(client, scope, row.orderId)?.incomplete ||
        cases.some(d => d.orderCase?.orderId !== row.orderId || !validId(d.orderCase.id) ||
          !["OPEN", "RESOLVED"].includes(d.orderCase.state ?? "") || (d.buyerId != null && d.buyerId !== buyer) ||
          (d.sellerId != null && d.sellerId !== seller) || (d.orderStatus != null && d.orderStatus !== row.actualStatus)) ||
        new Set(cases.map(d => d.orderCase!.id)).size !== cases.length) throw Error();
    client.setQueryData(queryKey, previous => shareParticipantCases(client, scope, row.orderId)(previous, cases));
    return cases;
  }
  function memberCurrent(row: ListOrdersDto) {
    return hasTermsVersion(row.termsVersion) && hasCurrentDeliveryVersion(client, scope, row) &&
      row.termsVersion >= (client.getQueryData<number>(scope.key(["customerPaymentVersion", seller, row.orderId])) ?? 0);
  }
  function otherReserved(row: ListOrdersDto) {
    const other = client.getQueryData<State>(scope.key(orderQueryKeys.cancelAttempt(row.orderId)));
    const facts = orderCaseEvidence(client, scope, row.orderId);
    return (row.orderId !== id && !!other && (other.busy || other.accepted || other.recovery !== "none" || !!other.proposal || !!other.groupOwner)) ||
      competingOrderWrite(client, scope, row.orderId, seller, buyer) || !!(facts?.cancelled || facts?.incomplete || facts?.open.length);
  }
  async function loadProposal(proposal: Proposal) {
    const previous = client.getQueryData<ListOrdersDto[]>(listKey) ?? [];
    const rows = await freshOrders(id);
    const targetRow = rows.find(row => row.orderId === id);
    const checkoutId = targetRow && promoCheckoutId(targetRow);
    if (!checkoutId || (proposal.checkoutId && checkoutId !== proposal.checkoutId)) throw Error();
    const group = promoGroupRows(rows, id, checkoutId, party());
    const known = [...proposal.knownRows ?? [], ...proposal.members.map(member => member.row), ...previous.filter(row => promoCheckoutId(row) === checkoutId)];
    if (known.some(old => !group.some(row => row.orderId === old.orderId && row.product.id === old.product.id &&
        hasTermsVersion(row.termsVersion) && hasTermsVersion(old.termsVersion) && row.termsVersion >= old.termsVersion))) throw Error();
    const histories = await Promise.all(group.map(memberCases));
    if (!scope.isCurrent() || group.some(row => !memberCurrent(row))) throw Error();
    const members = group.map((row, index) => promoGroupMember(row, histories[index], role));
    const finalRows = await freshOrders(id);
    const finalGroup = promoGroupRows(finalRows, id, checkoutId, party());
    if (finalGroup.length !== members.length || finalGroup.some((row, index) =>
        !memberCurrent(row) || promoGroupMember(row, histories[index], role).fingerprint !== members[index].fingerprint)) throw Error();
    const target = members.find(member => member.row.orderId === id)!;
    const affected = members.filter(member => !member.historical);
    const eligible = affected.length > 1 && affected.every(member => member.eligible && !otherReserved(member.row));
    client.setQueryData(listKey, finalRows);
    return { ...proposal, checkoutId, members, canConfirm: proposal.phase === "required" && eligible,
      canRequest: (proposal.phase === "cannot" || !eligible) &&
        canRequestPromoCancellation(target.row, role, histories[members.indexOf(target)]) && !otherReserved(target.row) };
  }
  async function refreshProposal(proposal: Proposal) {
    try {
      update({ proposal: await loadProposal(proposal), message: "Сервер требует согласовать отмену группы промокода." });
    } catch {
      update({ proposal: { ...proposal, canConfirm: false, canRequest: false },
        message: "Не удалось подтвердить состав группы. Обновите данные." });
    }
  }
  function releaseGroup(intent: Intent, accepted: boolean) {
    const owner = ownerId();
    for (const row of intent.group ?? []) {
      if (row.orderId === owner) continue;
      const siblingKey = scope.key(orderQueryKeys.cancelAttempt(row.orderId));
      const sibling = client.getQueryData<State>(siblingKey);
      if (sibling?.groupOwner !== owner) continue;
      if (accepted) client.setQueryData(siblingKey, { ...initial, accepted: true, version: row.termsVersion! });
      else if (sibling.previous) client.setQueryData(siblingKey, sibling.previous);
      else client.removeQueries({ queryKey: siblingKey, exact: true });
    }
  }
  function invalidateDirect(rows: ListOrdersDto[]) {
    void client.invalidateQueries({ queryKey: scope.key(cartKeys.all) });
    for (const row of rows) {
      void client.invalidateQueries({ queryKey: scope.key(orderQueryKeys.orderData(row.product.id)) });
      void client.invalidateQueries({ queryKey: scope.key(orderQueryKeys.cases(row.orderId)) });
      void client.invalidateQueries({ queryKey: productKeys.detail(row.product.id) });
    }
    void client.invalidateQueries({ queryKey: productKeys.lists() });
    void client.invalidateQueries({ queryKey: scope.key(role === "customer" ? orderQueryKeys.sellerOrders() : orderQueryKeys.customerOrders()) });
    if (hasAdminOrderCaseAccess(client, scope.id)) {
      void client.invalidateQueries({ queryKey: adminOrderKeys.all(scope.id) });
      void client.invalidateQueries({ queryKey: adminOrderCaseKeys.lists(scope.id) });
    }
  }
  async function check(done?: () => void) {
    const { intent, recovery } = get();
    if (!intent || intent.buyer !== buyer || intent.seller !== seller) return;
    try {
      if (intent.group) {
        const rows = await freshOrders(ownerId());
        if (!scope.isCurrent()) return;
        const expected = intent.group;
        const present = expected.map(before => rows.find(row => row.orderId === before.orderId));
        const completeRead = present.every(row => row && matchesPromoParty(row, party()) && memberCurrent(row));
        if (completeRead) {
          client.setQueryData(listKey, rows);
          await Promise.all(present.map(row => memberCases(row!)));
        }
        if (!scope.isCurrent()) return;
        if (recovery === "openConflict") { update({ message: conflict }); return; }
        if (recovery === "rejected" && completeRead) {
          const owner = ownerId();
          releaseGroup(intent, false);
          client.setQueryData(scope.key(orderQueryKeys.cancelAttempt(owner)), { ...initial,
            message: "Сервер отклонил действие. Данные обновлены. Проверьте условия перед новой отправкой." });
          return;
        }
        if (!completeRead || !promoGroupConfirmed(expected, rows, party())) {
          update({ message: unknown }); return;
        }
        const owner = ownerId();
        const message = "Группа заказов отменена";
        releaseGroup(intent, true);
        client.setQueryData(scope.key(orderQueryKeys.cancelAttempt(owner)), { ...initial, accepted: true, busy: false, message });
        invalidateDirect(expected);
        if (active()) { showNotification(message, "success"); done?.(); }
        return;
      }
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
      const keys: (readonly unknown[])[] = [scope.key(role === "customer" ? orderQueryKeys.sellerOrders() : orderQueryKeys.customerOrders())];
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
    const kind = promoCancellationMode(order, role);
    const reason = params.comment.trim();
    if (!active() || !view.current.open || !validId(actor) || !validId(buyer) || !reason || competing() || orderCaseEvidence(client, scope, id)?.cancelled || get().busy || get().accepted || get().proposal || ownState().groupOwner || get().recovery !== "none" ||
      (kind !== "direct" && kind !== "request")) return;
    const version = Math.max(get().version ?? 0, order.termsVersion ?? 0);
    const previousRows = client.getQueryData<ListOrdersDto[]>(listKey) ?? [];
    update({ busy: true, version, message: "" });
    try {
      const { row, cases } = await read();
      if (!active() || !view.current.open || competing() || orderCaseEvidence(client, scope, id)?.cancelled || kind !== promoCancellationMode(row, role, cases) ||
        view.current.snapshot !== snapshot || snapshot !== cancellationSnapshot(row)) {
        update({ message: "Условия изменились. Проверьте заказ и подтвердите новое действие." }); return;
      }
      const baseline = cases.reduce((max, d) => Math.max(max, d.orderCase!.id!), orderCaseEvidence(client, scope, id)?.closedThrough ?? 0);
      const intent: Intent = { kind, reason, buyer, seller, baseline };
      update({ intent, recovery: "unknown" });
      try {
        const result = await postCustomerCancellation(id, kind, reason, scope.signal);
        update({ intent: { ...intent, caseId: kind === "request" ? result : undefined }, recovery: "accepted" });
      } catch (error) {
        if (kind === "direct" && groupRejection(error)) {
          update({ intent: undefined, recovery: "none" });
          const checkoutId = promoCheckoutId(row);
          await refreshProposal({ checkoutId, reason, phase: groupRejection(error)!, members: [],
            knownRows: checkoutId ? previousRows.filter(item => promoCheckoutId(item) === checkoutId) : [],
            canConfirm: false, canRequest: false });
          return;
        }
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
  async function confirmProposal(kind: "direct" | "request", done?: () => void) {
    const proposal = get().proposal;
    if (!proposal || !active() || !view.current.open || ownerId() !== id || get().busy || get().recovery !== "none" ||
        (kind === "direct" ? !proposal.canConfirm : !proposal.canRequest)) return;
    update({ busy: true });
    try {
      const fresh = await loadProposal(proposal);
      if (!active() || !view.current.open) return;
      const same = JSON.stringify(fresh.members.map(member => member.fingerprint)) === JSON.stringify(proposal.members.map(member => member.fingerprint));
      if (!same || (kind === "direct" ? !fresh.canConfirm : !fresh.canRequest)) {
        update({ proposal: fresh, message: "Состав или условия группы изменились. Подтвердите новое действие." }); return;
      }
      const target = fresh.members.find(member => member.row.orderId === id)!.row;
      const involved = kind === "direct" ? fresh.members.filter(member => !member.historical).map(member => member.row) : [];
      const current = promoGroupRows(client.getQueryData<ListOrdersDto[]>(listKey) ?? [], id, fresh.checkoutId!, party());
      if (current.length !== fresh.members.length || current.some((row, index) =>
        !memberCurrent(row) || promoGroupMember(row, fresh.members[index].cases, role).fingerprint !== fresh.members[index].fingerprint)) {
        update({ proposal: { ...fresh, canConfirm: false, canRequest: false },
          message: "Условия изменились. Обновите данные группы." }); return;
      }
      const cases = fresh.members.find(member => member.row.orderId === id)!.cases;
      if (!active() || !view.current.open) return;
      if (involved.some(otherReserved) || otherReserved(target)) {
        update({ proposal: { ...fresh, canConfirm: false, canRequest: false },
          message: "По заказам выполняется другое действие. Обновите состав группы." }); return;
      }
      if (kind === "request" && !canRequestPromoCancellation(target, role, cases)) return;
      if (kind === "direct" && promoGroupMember(target, cases, role).fingerprint !== fresh.members.find(member => member.row.orderId === id)?.fingerprint) {
        update({ proposal: { ...fresh, canConfirm: false }, message: "Условия изменились. Обновите данные группы." }); return;
      }
      const intent: Intent = { kind, buyer: party().buyer, seller, reason: proposal.reason,
        baseline: cases.reduce((max, detail) => Math.max(max, detail.orderCase!.id!), orderCaseEvidence(client, scope, id)?.closedThrough ?? 0),
        ...(kind === "direct" && { group: involved }) };
      for (const row of involved.filter(row => row.orderId !== id)) {
        const siblingKey = scope.key(orderQueryKeys.cancelAttempt(row.orderId));
        const previous = client.getQueryData<State>(siblingKey);
        cache.build(client, { queryKey: siblingKey, gcTime: Infinity });
        client.setQueryData(siblingKey, { ...initial, groupOwner: id, previous, recovery: "unknown" });
      }
      update({ intent, proposal: undefined, recovery: "unknown" });
      try {
        const result = await postCustomerCancellation(id, kind, proposal.reason, scope.signal, kind === "direct");
        update({ intent: { ...intent, caseId: kind === "request" ? result : undefined }, recovery: "accepted" });
      } catch (error) {
        if (!scope.isCurrent()) return;
        const rejection = groupRejection(error);
        if (kind === "direct" && rejection) {
          releaseGroup(intent, false);
          update({ intent: undefined, recovery: "none" });
          await refreshProposal({ ...fresh, phase: rejection, canConfirm: false, canRequest: false });
          return;
        }
        if (confirmedCode(error, 409, "ORDER_CASE_ALREADY_OPEN")) update({ recovery: "openConflict", message: conflict });
        else if (confirmedCode(error, 400, "BAD_REQUEST") || confirmedCode(error, 403, "ACCESS_DENIED") ||
          (kind === "request" && confirmedCode(error, 400, "ORDER_CASE_INVALID_TRANSITION")) ||
          (confirmedCode(error, 401, "TOKEN_INVALID_OR_EXPIRED") && error instanceof ApiError &&
            isAxiosError(error.originalError) && error.originalError.config?.rejectedAfterRefresh)) update({ recovery: "rejected" });
      }
      if (scope.isCurrent()) await check(done);
    } catch {
      update({ ...(get().recovery === "none" && { proposal: { ...proposal, canConfirm: false, canRequest: false } }),
        message: "Не удалось сверить группу. Обновите данные перед отправкой." });
    }
    finally { update({ busy: false }); }
  }
  return {
    buyerId: buyer, cancelOrder: submit, draft: state.draft, reviewBlocked, isPending: state.busy,
    isAccepted: !!state.accepted || !!evidence?.cancelled,
    needsCaseSync: !!evidence?.incomplete || (!!evidence?.cancelled && !cancellationHistoryAgrees(order, evidence.open)),
    refreshOrder: () => client.invalidateQueries({ queryKey: listKey, exact: true }),
    requiresCheck: state.recovery !== "none", recoveryMessage: state.message,
    proposal: state.proposal,
    hasPromoState: !!state.proposal || !!state.intent || !!own.groupOwner,
    confirmProposal,
    refreshProposal: async () => {
      const proposal = get().proposal;
      if (!proposal || get().busy || !active()) return;
      update({ busy: true });
      try { await refreshProposal(proposal); } finally { update({ busy: false }); }
    },
    setDraft: (patch: Partial<State["draft"]>) => { if (!get().busy && get().recovery === "none" && !get().proposal) update({ draft: { ...get().draft, ...patch } }); },
    resetDraft: () => { if (!get().busy && get().recovery === "none" && get() !== initial) update({ draft: initial.draft, proposal: undefined }); },
    checkResult: async (done?: () => void) => {
      if (!active() || get().busy || get().recovery === "none") return;
      update({ busy: true });
      try { await check(done); } finally { update({ busy: false }); }
    },
  };
}

function confirmedCode(error: unknown, status: number, code: string) {
  return error instanceof ApiError && isAxiosError(error.originalError) && error.originalError.response?.status === status &&
    error.statusCode === status && error.code === code;
}

function groupRejection(error: unknown): Proposal["phase"] | undefined {
  if (confirmedCode(error, 409, "ORDER_PROMO_GROUP_REQUIRED")) return "required";
  if (confirmedCode(error, 409, "ORDER_PROMO_GROUP_CANNOT_CANCEL")) return "cannot";
}
