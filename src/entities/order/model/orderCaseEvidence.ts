import { replaceEqualDeep, type QueryClient } from "@tanstack/react-query";
import type { PrivateScope } from "@/shared/lib/query";
import { orderCasesApi } from "../api/orderCasesApi";
import type { OrderCaseDetail } from "./orderCase";
import { orderQueryKeys } from "./queryKeys";

interface Evidence {
  open: OrderCaseDetail[];
  closedThrough: number;
  closedVersion?: number | null;
  resolvedDisputes?: OrderCaseDetail[];
  cancelled: boolean;
  cancelledFor?: Pick<OrderCaseDetail, "buyerId" | "sellerId">;
  incomplete: boolean;
  participantIncomplete?: boolean;
  appealExists?: boolean;
}

export function orderCaseEvidence(client: QueryClient, scope: PrivateScope, id: number) {
  return client.getQueryData<Evidence>(scope.key(orderQueryKeys.caseEvidence(id)));
}

export function observeOrderCases(client: QueryClient, scope: PrivateScope, id: number, rows: OrderCaseDetail[], addressed = false) {
  if (!scope.isCurrent()) throw new Error("Сессия изменилась");
  const previous = orderCaseEvidence(client, scope, id);
  const open = new Map(previous?.open.map(detail => [detail.orderCase!.id!, detail]));
  const seen = new Set<number>();
  const previousFloor = previous?.closedThrough ?? 0;
  let closedThrough = previousFloor;
  let closedVersion = previous?.closedVersion;
  let cancelled = previous?.cancelled ?? false;
  let cancelledFor = previous?.cancelledFor;
  let incomplete = false;
  const resolved = new Set<number>();
  const disputes = new Map(previous?.resolvedDisputes?.map(detail => [detail.orderCase!.id!, detail]));
  const visible = rows.filter(detail => {
    const c = detail.orderCase;
    // У старых detail опциональны id и orderId. Показываем запись без использования как доказательства.
    if (c?.state === "RESOLVED" && (c.id == null || c.orderId == null)) return true;
    if (!c?.id || !Number.isSafeInteger(c.id) || c.orderId !== id || !c.kind || (c.state !== "OPEN" && c.state !== "RESOLVED") || seen.has(c.id)) {
      incomplete = true;
      return true;
    }
    const receipt = client.getQueryData<{ disputeCaseId?: number; disputeImage?: number }>(
      scope.key(["reviewedOrderCalculation", detail.sellerId, id]));
    if (receipt?.disputeCaseId === c.id && receipt.disputeImage && !detail.caseImages?.includes(receipt.disputeImage)) {
      throw new Error("История не содержит ранее проверенное доказательство. Обновите обращение.");
    }
    seen.add(c.id);
    const terminalDispute = disputes.get(c.id);
    if (terminalDispute && (c.state === "OPEN" || c.kind !== "DISPUTE" ||
      detail.buyerId !== terminalDispute.buyerId || detail.sellerId !== terminalDispute.sellerId ||
      (terminalDispute.orderCase?.outcome != null && c.outcome !== terminalDispute.orderCase.outcome) ||
      (terminalDispute.orderCase?.version != null && (c.version == null || c.version < terminalDispute.orderCase.version)))) {
      if (c.state !== "OPEN") incomplete = true;
      return false;
    }
    if (c.state === "OPEN" && !addressed && c.id <= previousFloor && !open.has(c.id)) {
      const terminal = client.getQueryData<OrderCaseDetail>(scope.key(["adminCaseEvidence", c.id]));
      if (terminal?.orderCase?.state === "RESOLVED" && terminal.orderCase.orderId === id) {
        if (terminal.orderCase.kind !== c.kind || (detail.buyerId != null && terminal.buyerId !== detail.buyerId) ||
          (detail.sellerId != null && terminal.sellerId !== detail.sellerId)) incomplete = true;
        return false;
      }
    }
    const known = open.get(c.id);
    const old = known?.orderCase;
    if (known && old && (old.kind !== c.kind || (old.previousOrderStatus != null && old.previousOrderStatus !== c.previousOrderStatus) ||
      (c.kind === "CANCELLATION_REQUEST" && c.state === "RESOLVED" && c.outcome !== "REJECTED" && c.outcome !== "CANCELLED") ||
      (old.openedBy != null && old.openedBy !== c.openedBy) ||
      (old.openingComment != null && old.openingComment !== c.openingComment) ||
      (known.buyerId != null && known.buyerId !== detail.buyerId) ||
      (known.sellerId != null && known.sellerId !== detail.sellerId) ||
      (old.version != null && (c.version == null || c.version < old.version || (c.state === "RESOLVED" && c.version === old.version))))) {
      incomplete = true;
      return false;
    }
    if (c.state === "OPEN") {
      // Java сериализует создание по заказу и допускает только одно открытое обращение.
      // Более ранний ответ не открывает обращение снова после наблюдаемого решения.
      if (!known && c.id <= previousFloor) {
        if (c.id === previousFloor && previous?.closedVersion != null && c.version != null && c.version >= previous.closedVersion) incomplete = true;
        return false;
      }
      open.set(c.id, { orderCase: c, buyerId: detail.buyerId, sellerId: detail.sellerId });
    } else {
      resolved.add(c.id);
      if (c.kind === "DISPUTE" && detail.buyerId && detail.sellerId) disputes.set(c.id, detail);
      if (c.id > closedThrough) {
        closedThrough = c.id;
        closedVersion = c.version;
      }
      if (c.kind === "CANCELLATION_REQUEST" && c.outcome === "CANCELLED") {
        cancelled = true;
        if (detail.buyerId && detail.sellerId) cancelledFor = { buyerId: detail.buyerId, sellerId: detail.sellerId };
      }
    }
    return true;
  });
  // Неполная выдача может сообщить об OPEN, но не снимает защиту прежней записи.
  if (!incomplete) {
    for (const caseId of resolved) open.delete(caseId);
  } else {
    closedThrough = previousFloor;
    closedVersion = previous?.closedVersion;
    cancelled = previous?.cancelled ?? false;
    cancelledFor = previous?.cancelledFor;
  }
  if (addressed && incomplete) throw new Error("Детали расходятся с историей заказа.");
  const historyIncomplete = incomplete || (addressed && !!previous?.incomplete);
  const appealExists = previous?.appealExists || rows.some(({ orderCase: c }) => c?.orderId === id && !!c.id &&
    c.kind === "PAYMENT_APPEAL" && (c.state === "OPEN" || c.state === "RESOLVED"));
  const participantIncomplete = addressed ? previous?.participantIncomplete : [...open.keys()].some(caseId => !seen.has(caseId));
  const key = scope.key(orderQueryKeys.caseEvidence(id));
  if (closedThrough || open.size || cancelled || historyIncomplete || appealExists) {
    client.getQueryCache().build(client, { queryKey: key, gcTime: Infinity });
    client.setQueryData<Evidence>(key, { open: [...open.values()], closedThrough, closedVersion, resolvedDisputes: incomplete ? previous?.resolvedDisputes : [...disputes.values()], cancelled, cancelledFor, incomplete: historyIncomplete, participantIncomplete, appealExists });
  } else if (previous) client.removeQueries({ queryKey: key, exact: true });

  if (!incomplete && previous?.open.some(detail => resolved.has(detail.orderCase!.id!))) {
    for (const list of [orderQueryKeys.customerOrders(), orderQueryKeys.sellerOrders()]) {
      void client.invalidateQueries({ queryKey: scope.key(list), exact: true });
    }
  }
  const displayed = new Set(visible.filter(detail => detail.orderCase?.state === "OPEN").map(detail => detail.orderCase!.id));
  return [...visible, ...[...open].filter(([caseId]) => !displayed.has(caseId)).map(([, detail]) => detail)];
}

// Адресные детали не являются полной историей заказа. Храним последнюю проверенную
// версию отдельно от обычного кэша GET, но учитываем общую границу завершений F06.
export function observeAdminCase(client: QueryClient, scope: PrivateScope, id: number, detail: OrderCaseDetail) {
  const c = detail.orderCase;
  if (!scope.isCurrent() || c?.id !== id || !c.orderId || c.version == null) throw new Error("Идентичность обращения не подтверждена");
  const key = scope.key(["adminCaseEvidence", id]);
  const previous = client.getQueryData<OrderCaseDetail>(key);
  const old = previous?.orderCase;
  if (old && (old.orderId !== c.orderId || (old.kind != null && old.kind !== c.kind) ||
    (old.previousOrderStatus != null && old.previousOrderStatus !== c.previousOrderStatus) || (previous?.buyerId != null && previous.buyerId !== detail.buyerId) || (previous?.sellerId != null && previous.sellerId !== detail.sellerId))) {
    throw new Error("Изменились заказ, тип или участники обращения. Проверьте детали повторно.");
  }
  if (previous && old?.state === "RESOLVED" && (c.state !== "RESOLVED" || c.version < old.version!)) return previous;
  if (old?.state === "RESOLVED" && ((old.resolvedBy != null && c.resolvedBy != null && c.resolvedBy !== old.resolvedBy) ||
    (old.outcome != null && c.outcome !== old.outcome) || (old.resolutionComment != null && old.resolutionComment !== c.resolutionComment))) {
    throw new Error("Детали противоречат известному решению. Повторите проверку.");
  }
  if (old?.version != null && (c.version < old.version || (old.state === "OPEN" && c.state === "RESOLVED" && c.version === old.version))) {
    throw new Error("Версия деталей обращения устарела. Повторите проверку.");
  }
  const history = orderCaseEvidence(client, scope, c.orderId);
  if (c.state === "OPEN" && id <= (history?.closedThrough ?? 0)) throw new Error("Обращение было завершено. Обновите детали.");
  if (c.state === "OPEN" || c.state === "RESOLVED") {
    const participant = history?.open.find(row => row.orderCase?.id === id);
    if (participant && (participant.orderCase?.kind !== c.kind ||
      (participant.orderCase?.previousOrderStatus != null && participant.orderCase.previousOrderStatus !== c.previousOrderStatus) || (participant.buyerId != null && participant.buyerId !== detail.buyerId) ||
      (participant.sellerId != null && participant.sellerId !== detail.sellerId) || (participant.orderCase?.version ?? 0) > c.version)) {
      throw new Error("Детали расходятся с историей заказа. Повторите проверку.");
    }
    // Адресный GET дополняет историю только положительным наблюдением.
    if (c.kind && detail.buyerId && detail.sellerId) {
      if (c.state === "RESOLVED" && c.kind === "CANCELLATION_REQUEST" &&
        c.outcome !== "CANCELLED" && c.outcome !== "REJECTED") {
        throw new Error("Исход запроса отмены требует сверки.");
      }
      observeOrderCases(client, scope, c.orderId, [detail], true);
    }
    client.getQueryCache().build(client, { queryKey: key, gcTime: Infinity });
    // Пропуск автора в новом DTO допускает чтение, но не стирает ранее проверенное авторство.
    const evidence = old?.state === "RESOLVED" && old.resolvedBy != null && c.resolvedBy == null
      ? { ...detail, orderCase: { ...c, resolvedBy: old.resolvedBy } } : detail;
    client.setQueryData(key, evidence);
  }
  return detail;
}

export function shareParticipantCases(client: QueryClient, scope: PrivateScope, id: number) {
  return (previous: unknown, incoming: unknown) => {
    if (!Array.isArray(incoming)) return replaceEqualDeep(previous, incoming);
    const known = orderCaseEvidence(client, scope, id)?.resolvedDisputes ?? [];
    const terminal = new Map<number, OrderCaseDetail>();
    for (const detail of [...((previous as OrderCaseDetail[] | undefined) ?? []), ...known]) {
      const c = detail.orderCase;
      if (c?.id && c.orderId === id && c.kind === "DISPUTE" && c.state === "RESOLVED") terminal.set(c.id, detail);
    }
    const display = (incoming as OrderCaseDetail[]).map(detail => {
      const c = detail.orderCase;
      return c?.id && c.state === "OPEN" ? terminal.get(c.id) ?? detail : detail;
    });
    return replaceEqualDeep(previous, display);
  };
}

export async function readParticipantCases(client: QueryClient, scope: PrivateScope, id: number, signal: AbortSignal, mode: boolean | "evidence" | "creation" = false, inspect?: (rows: OrderCaseDetail[]) => void) {
  const rows = await orderCasesApi.list(id, signal);
  signal.throwIfAborted();
  if (!scope.isCurrent()) throw new Error("Сессия изменилась");
  inspect?.(rows);
  const cached = client.getQueryData<OrderCaseDetail[]>(scope.key(orderQueryKeys.cases(id)));
  const terminal = cached?.filter(row => row.orderCase?.orderId === id && row.orderCase.kind === "DISPUTE" && row.orderCase.state === "RESOLVED" &&
    rows.some(detail => detail.orderCase?.id === row.orderCase?.id && detail.orderCase?.state === "OPEN"));
  if (terminal?.length) observeOrderCases(client, scope, id, terminal, true);
  const displayed = observeOrderCases(client, scope, id, rows);
  const changed = displayed.length !== rows.length || displayed.some(detail => !rows.includes(detail));
  const historyIncomplete = orderCaseEvidence(client, scope, id)?.incomplete;
  const staleDispute = rows.some(detail => detail.orderCase?.kind === "DISPUTE" && !displayed.includes(detail));
  if ((mode === "evidence" && (historyIncomplete || changed)) ||
      (mode !== true && staleDispute) ||
      (!mode && (historyIncomplete || displayed.some(detail => !rows.includes(detail))))) {
    throw new Error("История обращений неполна. Повторите сверку.");
  }
  if (mode === "evidence") return rows;
  const known = orderCaseEvidence(client, scope, id)?.resolvedDisputes ?? [];
  const restored = known.filter(detail => rows.some(row => row.orderCase?.id === detail.orderCase?.id) &&
    !displayed.some(row => row.orderCase?.id === detail.orderCase?.id));
  return [...displayed, ...restored];
}
