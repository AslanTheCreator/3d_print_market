import { replaceEqualDeep, type QueryClient } from "@tanstack/react-query";
import type { PrivateScope } from "@/shared/lib/query";
import { orderCasesApi } from "../api/orderCasesApi";
import { orderHistoryTimestamp } from "../lib/cancellationHistory";
import { hasConsistentCaseDecision } from "../lib/disputePaymentAvailability";
import type { OrderCase, OrderCaseDetail } from "./orderCase";
import { orderQueryKeys } from "./queryKeys";
import type { ListOrdersDto } from "./types";

interface Evidence {
  open: OrderCaseDetail[];
  resolved: OrderCaseDetail[];
  closedThrough: number;
  imageOwners: { caseId: number; imageIds: number[] }[];
  cancelled: boolean;
  cancelledFor?: Pick<OrderCaseDetail, "buyerId" | "sellerId">;
  incomplete: boolean;
  participantIncomplete: boolean;
  appealExists: boolean;
}

type IdentifiedCase = OrderCaseDetail & {
  orderCase: OrderCase & { id: number; orderId: number; state: "OPEN" | "RESOLVED" };
};
const kinds = ["CANCELLATION_REQUEST", "DISPUTE", "PAYMENT_APPEAL"];
const positiveId = (id: unknown): id is number => typeof id === "number" && Number.isSafeInteger(id) && id > 0;
const contradicts = (value: unknown, known: unknown) => value != null && known != null && value !== known;
const contradictsTime = (value?: string | null, known?: string | null) =>
  contradicts(orderHistoryTimestamp(value), orderHistoryTimestamp(known));
const historyError = "История обращений неполна. Повторите сверку.";

function isIdentified(detail: OrderCaseDetail, id: number): detail is IdentifiedCase {
  const c = detail?.orderCase;
  return !!c && positiveId(c.id) && c.orderId === id && (c.state === "OPEN" || c.state === "RESOLVED");
}

function indexCases(rows: readonly OrderCaseDetail[] = []) {
  return new Map(rows.map(row => [row.orderCase!.id!, row]));
}

function conflictsWith(detail: IdentifiedCase, known?: OrderCaseDetail) {
  const c = detail.orderCase;
  const old = known?.orderCase;
  if (!old) return false;
  if (old.orderId !== c.orderId || contradicts(c.kind, old.kind) ||
      contradicts(c.previousOrderStatus, old.previousOrderStatus) ||
      contradicts(detail.buyerId, known?.buyerId) || contradicts(detail.sellerId, known?.sellerId) ||
      contradicts(c.openedBy, old.openedBy) || contradicts(c.openingComment, old.openingComment) ||
      contradictsTime(c.createdAt, old.createdAt)) return true;
  if (old.version != null && (c.version == null || c.version < old.version ||
    (old.state === "OPEN" && c.state === "RESOLVED" && c.version === old.version))) return true;
  if (old.state === "OPEN" && c.state === "RESOLVED" && c.kind === "CANCELLATION_REQUEST" &&
      c.outcome !== "CANCELLED" && c.outcome !== "REJECTED") return true;
  return old.state === "RESOLVED" && (c.state !== "RESOLVED" || contradicts(c.outcome, old.outcome) ||
    contradicts(c.resolvedBy, old.resolvedBy) || contradicts(c.resolutionComment, old.resolutionComment) ||
    contradictsTime(c.resolvedAt, old.resolvedAt));
}

function withKnownResolution(detail: OrderCaseDetail, ...sources: (OrderCaseDetail | undefined)[]): OrderCaseDetail {
  return sources.reduce<OrderCaseDetail>((merged, known) => {
    const c = merged.orderCase;
    const old = known?.orderCase;
    if (c?.state !== "RESOLVED" || old?.state !== "RESOLVED" || c.orderId !== old.orderId || c.id !== old.id) return merged;
    return { ...merged, orderCase: { ...c, createdAt: c.createdAt ?? old.createdAt, outcome: c.outcome ?? old.outcome, resolvedBy: c.resolvedBy ?? old.resolvedBy,
      resolvedAt: c.resolvedAt ?? old.resolvedAt, resolutionComment: c.resolutionComment ?? old.resolutionComment } };
  }, detail);
}

function pendingDispute(client: QueryClient, scope: PrivateScope, orderId: number) {
  const draft = client.getQueryData<{
    intent?: { caseId: number; buyer: number; seller: number; previousStatus: string };
    checked: boolean;
    outcome: string;
    busy: boolean;
  }>(scope.key(["disputePayment", orderId]));
  if (!draft?.intent || draft.checked) return;
  const posting = draft.outcome === "draft" && draft.busy;
  if (posting || draft.outcome === "unknown" || draft.outcome === "accepted") return draft.intent;
}

type DisputeOrderRead = { caseId: number; order: ListOrdersDto | undefined };

function lacksDisputeConfirmation(client: QueryClient, scope: PrivateScope, detail: IdentifiedCase, knownOutcome: unknown, fresh?: DisputeOrderRead) {
  const c = detail.orderCase;
  if (knownOutcome != null || c.state !== "RESOLVED") return false;
  const intent = pendingDispute(client, scope, c.orderId);
  if (intent?.caseId !== c.id) return false;
  // Статус внутри DTO обращения сам по себе не подтверждает решение исходного спора.
  const order = fresh?.order;
  return c.kind !== "DISPUTE" || fresh?.caseId !== c.id || order?.orderId !== c.orderId || order.product.sellerId !== intent.seller ||
    detail.buyerId !== intent.buyer || detail.sellerId !== intent.seller || c.previousOrderStatus !== intent.previousStatus ||
    detail.orderStatus !== order.actualStatus ||
    !(c.outcome === "BUYER" && order.actualStatus === "FAILED" ||
      c.outcome === "SELLER" && c.previousOrderStatus === "ON_THE_WAY" && order.actualStatus === "COMPLETED");
}

export function orderCaseEvidence(client: QueryClient, scope: PrivateScope, id: number) {
  return client.getQueryData<Evidence>(scope.key(orderQueryKeys.caseEvidence(id)));
}

function remember<T>(client: QueryClient, key: readonly unknown[], value: T) {
  client.getQueryCache().build(client, { queryKey: key, gcTime: Infinity });
  client.setQueryData(key, value);
}

function canFollow(createdAt: string | null | undefined, terminal: OrderCaseDetail, alreadyResolved: boolean) {
  const created = orderHistoryTimestamp(createdAt);
  const resolved = orderHistoryTimestamp(terminal.orderCase?.resolvedAt);
  if (created !== null && resolved !== null) return created > resolved || (created === resolved && alreadyResolved);
  const priorOpening = orderHistoryTimestamp(terminal.orderCase?.createdAt);
  if (created !== null && priorOpening !== null && created <= priorOpening) return false;
  return alreadyResolved;
}

function reconcileOrderCases(client: QueryClient, scope: PrivateScope, id: number, rows: OrderCaseDetail[], addressed = false,
  control = false, fresh?: DisputeOrderRead) {
  if (!scope.isCurrent()) throw new Error("Сессия изменилась");
  const previous = orderCaseEvidence(client, scope, id);
  const open = indexCases(previous?.open);
  const resolved = indexCases(previous?.resolved);
  const imageOwners = new Map(previous?.imageOwners.map(({ caseId, imageIds }) => [caseId, new Set(imageIds)]));
  const byId = new Map<number, IdentifiedCase>();
  const displayOnly = new Set<OrderCaseDetail>();
  const seen = new Set<number>();
  let incomplete = false;
  let stale = false;
  let buyerId: number | null | undefined;
  let sellerId: number | null | undefined;
  let orderStatus: OrderCaseDetail["orderStatus"];
  for (const detail of rows) {
    const c = detail?.orderCase;
    if (c?.state === "RESOLVED" && (c.id == null || c.orderId == null)) {
      displayOnly.add(detail);
      if (!hasConsistentCaseDecision(detail)) incomplete = true;
      continue;
    }
    if (!isIdentified(detail, id) || !kinds.includes(detail.orderCase.kind ?? "") || seen.has(detail.orderCase.id)) {
      incomplete = true;
      if (c?.state === "OPEN") displayOnly.add(detail);
      continue;
    }
    const caseId = detail.orderCase.id;
    seen.add(caseId);
    if (contradicts(detail.buyerId, buyerId) || contradicts(detail.sellerId, sellerId) || contradicts(detail.orderStatus, orderStatus)) incomplete = true;
    buyerId ??= detail.buyerId;
    sellerId ??= detail.sellerId;
    orderStatus ??= detail.orderStatus;
    const adminEvidence = client.getQueryData<OrderCaseDetail>(scope.key(["adminCaseEvidence", caseId]));
    const admin = adminEvidence?.orderCase?.orderId === id ? adminEvidence : undefined;
    const terminal = resolved.get(caseId);
    const receipt = client.getQueryData<{ disputeCaseId?: number; disputeImage?: number }>(
      scope.key(["reviewedOrderCalculation", detail.sellerId, id]));
    if (receipt?.disputeCaseId === caseId && receipt.disputeImage && !detail.caseImages?.includes(receipt.disputeImage)) {
      throw new Error("История не содержит ранее проверенное доказательство. Обновите обращение.");
    }
    if (!hasConsistentCaseDecision(detail) ||
        lacksDisputeConfirmation(client, scope, detail, terminal?.orderCase?.outcome ?? admin?.orderCase?.outcome, fresh) ||
        conflictsWith(detail, open.get(caseId)) ||
        conflictsWith(detail, terminal) || conflictsWith(detail, admin)) {
      if (c?.state === "OPEN" && (terminal || admin?.orderCase?.state === "RESOLVED")) stale = true;
      else incomplete = true;
      continue;
    }
    const owners = imageOwners.get(caseId) ?? new Set<number>();
    for (const imageId of detail.caseImages ?? []) if (positiveId(imageId)) owners.add(imageId);
    if (owners.size) imageOwners.set(caseId, owners);
    byId.set(caseId, detail);
  }

  const observed = [...byId.values()];
  if (!addressed) {
    if (observed.filter(row => row.orderCase.state === "OPEN").length > 1) incomplete = true;
    const terminals = new Map(resolved);
    for (const row of observed) if (row.orderCase.state === "RESOLVED") {
      terminals.set(row.orderCase.id, withKnownResolution(row, resolved.get(row.orderCase.id)));
    }
    for (const row of observed) {
      if (row.orderCase.state !== "OPEN") continue;
      const createdAt = row.orderCase.createdAt ?? open.get(row.orderCase.id)?.orderCase?.createdAt;
      for (const [caseId, terminal] of terminals) {
        if (!canFollow(createdAt, terminal, resolved.has(caseId))) incomplete = true;
      }
    }
  }
  if (addressed && (incomplete || stale)) throw new Error("Детали противоречат известному решению. Повторите проверку.");

  let cancelled = previous?.cancelled ?? false;
  let cancelledFor = previous?.cancelledFor;
  let appealExists = previous?.appealExists ?? false;
  let closedOpen = false;
  for (const row of observed) {
    const c = row.orderCase;
    if (c.kind === "PAYMENT_APPEAL") appealExists = true;
    if (c.state === "OPEN") {
      const known = open.get(c.id);
      open.set(c.id, { orderCase: { ...c, createdAt: c.createdAt ?? known?.orderCase?.createdAt },
        buyerId: row.buyerId ?? known?.buyerId, sellerId: row.sellerId ?? known?.sellerId });
    } else if (!incomplete && !stale) {
      resolved.set(c.id, withKnownResolution(row, resolved.get(c.id),
        client.getQueryData<OrderCaseDetail>(scope.key(["adminCaseEvidence", c.id]))));
      closedOpen = open.delete(c.id) || closedOpen;
      if (c.kind === "CANCELLATION_REQUEST" && c.outcome === "CANCELLED") {
        cancelled = true;
        if (row.buyerId && row.sellerId) cancelledFor = { buyerId: row.buyerId, sellerId: row.sellerId };
      }
    }
  }
  const participantIncomplete = addressed ? previous?.participantIncomplete ?? false : [...open.keys()].some(caseId => !seen.has(caseId));
  const historyIncomplete = incomplete || (stale && (control || !!previous?.incomplete)) || (addressed && !!previous?.incomplete);
  const key = scope.key(orderQueryKeys.caseEvidence(id));
  if (resolved.size || open.size || imageOwners.size || historyIncomplete || appealExists) {
    remember<Evidence>(client, key, {
      open: [...open.values()], resolved: [...resolved.values()],
      closedThrough: [...resolved.keys()].reduce((max, caseId) => Math.max(max, caseId), 0), // Baseline сверки создания F06/F08-B.
      imageOwners: [...imageOwners].map(([caseId, images]) => ({ caseId, imageIds: [...images] })),
      cancelled, cancelledFor, incomplete: historyIncomplete, participantIncomplete, appealExists,
    });
  } else if (previous) {
    client.removeQueries({ queryKey: key, exact: true });
  }
  if (closedOpen) {
    for (const list of [orderQueryKeys.customerOrders(), orderQueryKeys.sellerOrders()]) {
      void client.invalidateQueries({ queryKey: scope.key(list), exact: true });
    }
  }
  const displayed = rows.filter(row => {
    const c = row?.orderCase;
    return displayOnly.has(row) || (c?.id != null && byId.get(c.id) === row &&
      (c.state === "OPEN" || !incomplete && !stale));
  });
  const displayedIds = new Set(displayed.map(row => row.orderCase?.id));
  const rowsForDisplay = [...displayed, ...[...open].filter(([caseId]) => !displayedIds.has(caseId)).map(([, row]) => row)];
  return { rowsForDisplay, contradictory: incomplete || stale || participantIncomplete };
}

export function observeOrderCases(client: QueryClient, scope: PrivateScope, id: number, rows: OrderCaseDetail[], addressed = false) {
  return reconcileOrderCases(client, scope, id, rows, addressed).rowsForDisplay;
}

export function adminOpenConflictKey(session: number | null, orderId: number, caseId?: number) {
  const prefix = ["private", session, "adminOpenCaseConflict", orderId] as const;
  return caseId === undefined ? prefix : [...prefix, caseId] as const;
}

// Адресный GET возвращает исходные детали. Терминальный факт хранится до конца сессии.
export function observeAdminCase(client: QueryClient, scope: PrivateScope, id: number, detail: OrderCaseDetail) {
  const c = detail.orderCase;
  if (!scope.isCurrent() || !c || c.id !== id || !positiveId(c.orderId) || c.version == null || !isIdentified(detail, c.orderId)) {
    throw new Error("Идентичность обращения не подтверждена");
  }
  const key = scope.key(["adminCaseEvidence", id]);
  const previous = client.getQueryData<OrderCaseDetail>(key);
  const history = orderCaseEvidence(client, scope, c.orderId);
  const terminal = history?.resolved.find(row => row.orderCase?.id === id);
  const conflictKey = adminOpenConflictKey(scope.id, c.orderId, id);
  if (c.state === "OPEN" && (terminal || previous?.orderCase?.state === "RESOLVED")) {
    const known = terminal ?? previous;
    if (known?.orderCase?.orderId === c.orderId) remember(client, conflictKey, known.sellerId ?? detail.sellerId ?? null);
    throw new Error("Детали противоречат известному решению. Повторите проверку.");
  }
  if (conflictsWith(detail, previous) || conflictsWith(detail, terminal)) {
    throw new Error("Детали противоречат известной истории. Повторите проверку.");
  }
  const knownKind = kinds.includes(c.kind ?? "");
  // Карточку такого OPEN можно показать, а прочитанное состояние блокирует денежные операции.
  if (c.state === "OPEN" && (!knownKind || c.outcome === "LEGACY")) return detail;
  if (!knownKind || !hasConsistentCaseDecision(detail) ||
      lacksDisputeConfirmation(client, scope, detail, terminal?.orderCase?.outcome ?? previous?.orderCase?.outcome)) {
    throw new Error("Состояние обращения требует сверки.");
  }
  if (detail.buyerId && detail.sellerId) observeOrderCases(client, scope, c.orderId, [detail], true);
  remember(client, key, withKnownResolution(detail, terminal, previous));
  if (c.state === "RESOLVED") client.removeQueries({ queryKey: conflictKey, exact: true });
  return detail;
}

export function shareAdminCase(client: QueryClient, scope: PrivateScope) {
  return (previous: unknown, incoming: unknown) => {
    const detail = incoming as OrderCaseDetail;
    const c = detail.orderCase;
    if (!scope.isCurrent() || !c?.orderId || !isIdentified(detail, c.orderId)) throw new Error(historyError);
    const known = orderCaseEvidence(client, scope, c.orderId)?.resolved.find(row => row.orderCase?.id === c.id);
    if (conflictsWith(detail, known)) throw new Error(historyError);
    return replaceEqualDeep(previous, withKnownResolution(detail, known,
      client.getQueryData<OrderCaseDetail>(scope.key(["adminCaseEvidence", c.id]))));
  };
}

export function shareParticipantCases(client: QueryClient, scope: PrivateScope, id: number) {
  return (previous: unknown, incoming: unknown) => {
    if (!Array.isArray(incoming)) return replaceEqualDeep(previous, incoming);
    const terminal = indexCases(orderCaseEvidence(client, scope, id)?.resolved);
    const display = (incoming as OrderCaseDetail[]).map(detail => terminal.get(detail.orderCase?.id ?? 0) ?? detail);
    return replaceEqualDeep(previous, display);
  };
}

export async function readParticipantCases(client: QueryClient, scope: PrivateScope, id: number, signal: AbortSignal,
  mode: boolean | "evidence" | "creation" = false, inspect?: (rows: OrderCaseDetail[]) => void,
  readOrder?: () => Promise<ListOrdersDto | undefined>) {
  const rows = await orderCasesApi.list(id, signal);
  signal.throwIfAborted();
  if (!scope.isCurrent()) throw new Error("Сессия изменилась");
  inspect?.(rows);
  const pendingId = pendingDispute(client, scope, id)?.caseId;
  let fresh: DisputeOrderRead | undefined;
  if (readOrder && pendingId != null && rows.some(({ orderCase }) => orderCase?.id === pendingId && orderCase.state === "RESOLVED")) {
    fresh = { caseId: pendingId, order: await readOrder() };
    signal.throwIfAborted();
    if (!scope.isCurrent()) throw new Error("Сессия изменилась");
  }
  const cached = client.getQueryData<OrderCaseDetail[]>(scope.key(orderQueryKeys.cases(id)));
  const terminal = cached?.filter(row => row.orderCase?.orderId === id && row.orderCase.state === "RESOLVED" &&
    rows.some(detail => detail.orderCase?.id === row.orderCase?.id && detail.orderCase?.state === "OPEN"));
  const knownIds = indexCases(orderCaseEvidence(client, scope, id)?.resolved);
  const pendingCaseId = pendingDispute(client, scope, id)?.caseId;
  const unrecorded = terminal?.filter(row => row.orderCase!.id !== pendingCaseId && !knownIds.has(row.orderCase!.id!));
  if (unrecorded?.length) observeOrderCases(client, scope, id, unrecorded, true);
  const result = reconcileOrderCases(client, scope, id, rows, false, mode !== true, fresh);
  if (mode === true) {
    const displayedIds = new Set(result.rowsForDisplay.map(row => row.orderCase?.id));
    const known = orderCaseEvidence(client, scope, id)?.resolved ?? [];
    return [...result.rowsForDisplay, ...known.filter(row => row.orderCase?.id &&
      !displayedIds.has(row.orderCase.id) && rows.some(detail => detail.orderCase?.id === row.orderCase?.id))];
  }
  // Положительный OPEN останавливает создание даже в неполной истории.
  if (mode === "creation" && result.rowsForDisplay.some(row => row.orderCase?.state === "OPEN" && rows.includes(row))) return rows;
  if (result.contradictory) throw new Error(historyError);
  return rows;
}
