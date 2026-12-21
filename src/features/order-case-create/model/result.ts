import { caseRejectionCode, type OrderCaseDetail, type OrderCaseKind, type OrderStatus } from "@/entities/order";
import { transformToApiError } from "@/shared/lib/errorHandler";

export function getOrderCaseFailure(error: unknown, kind: OrderCaseKind) {
  const code = caseRejectionCode(error, kind);
  const messages: Record<string, string> = {
    ORDER_CASE_ALREADY_OPEN: "По заказу уже открыто обращение. Сервер не сообщил его ID. Доступна проверка истории.",
    PAYMENT_APPEAL_ALREADY_EXISTS: "Обращение об оплате после отмены уже создавалось. Повтор для этого заказа запрещён.",
    ORDER_CASE_INVALID_TRANSITION: "Статус заказа, подтверждение оплаты или состояние обращения изменились. Обновляем данные.",
    BAD_REQUEST: "Проверьте непустой комментарий и данные обращения.",
    INVALID_REQUEST: "Данные обращения не прошли проверку. Проверьте введённые значения.",
  };
  return { outcome: code ? "rejected" as const : "unknown" as const, rejection: code,
    message: code ? messages[code] ?? transformToApiError(error).message : "Результат отправки неизвестен. Повторная отправка заблокирована." };
}

export interface CreationIntent {
  orderId: number;
  actor: number;
  kind: OrderCaseKind;
  comment: string;
  images: number[];
  previousStatus: OrderStatus;
  buyerId?: number;
  sellerId?: number;
  floor: number;
  baselineKnown: boolean;
}

export function creationCandidates(rows: readonly OrderCaseDetail[], intent: CreationIntent, receipt?: number) {
  return rows.filter(({ orderCase: c, caseImages, buyerId, sellerId }) =>
    (buyerId == null || intent.buyerId == null || buyerId === intent.buyerId) &&
    (sellerId == null || intent.sellerId == null || sellerId === intent.sellerId) &&
    ((c?.state === "OPEN" && c.outcome == null) || (c?.state === "RESOLVED" &&
      (intent.kind === "CANCELLATION_REQUEST" ? c.outcome === "CANCELLED" || c.outcome === "REJECTED" : c.outcome === "BUYER" || c.outcome === "SELLER"))) &&
    c?.orderId === intent.orderId && c.id != null && Number.isSafeInteger(c.id) && c.id > intent.floor &&
    (receipt == null || receipt === c.id) && c.kind === intent.kind && c.openedBy === intent.actor &&
    c.openingComment === intent.comment && (c.previousOrderStatus == null || c.previousOrderStatus === intent.previousStatus) &&
    intent.images.every(id => caseImages?.includes(id)));
}

export function matchCreatedCase(rows: readonly OrderCaseDetail[], intent: CreationIntent, status: OrderStatus, receipt?: number, fullyCovered = false) {
  const candidates = creationCandidates(rows, intent, receipt);
  if (!intent.baselineKnown || candidates.length !== 1) return { confirmed: false, ambiguous: candidates.length > 1 };
  const c = candidates[0].orderCase!;
  let expected: OrderStatus | undefined;
  if (c.state === "OPEN" && c.outcome == null) expected = intent.kind === "CANCELLATION_REQUEST" ? intent.previousStatus : "DISPUTED";
  if (c.state === "RESOLVED") {
    if (intent.kind === "CANCELLATION_REQUEST") {
      if (c.outcome === "CANCELLED") expected = "CANCELLED";
      if (c.outcome === "REJECTED") expected = intent.previousStatus === "AWAITING_PAYMENT" && status === "ASSEMBLING" && fullyCovered
        ? "ASSEMBLING" : intent.previousStatus;
    } else if (c.outcome === "BUYER" || c.outcome === "SELLER") {
      if (intent.kind === "PAYMENT_APPEAL") expected = "CANCELLED";
      else if (c.outcome === "BUYER") expected = "FAILED";
      else if (intent.previousStatus === "ON_THE_WAY") expected = "COMPLETED";
    }
  }
  return { confirmed: expected !== undefined && status === expected, ambiguous: false };
}
