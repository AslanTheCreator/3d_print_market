import { caseRejectionCode, getSafeCaseTelegramUrl, type OrderCaseDetail, type OrderCaseResolutionOutcome } from "@/entities/order";
import { transformToApiError } from "@/shared/lib/errorHandler";

export type CaseCommand = { caseId: number } & (
  | { kind: "resolve"; outcome: OrderCaseResolutionOutcome; comment: string }
  | { kind: "telegram"; url: string }
);
export type CaseAttempt = CaseCommand & {
  actor: number; identity: string; version: number; orderStatus: OrderCaseDetail["orderStatus"];
  stockProductId?: number;
  returnedCaseId?: number; invalidReceipt?: boolean; status: "accepted" | "unknown" | "rejected" | "conflict";
  checked: boolean; synced: boolean; terminal?: boolean; openChecked?: boolean;
};

export function caseIdentity(d: OrderCaseDetail) {
  const c = d.orderCase;
  return JSON.stringify([c?.id, c?.orderId, d.buyerId, d.sellerId, c?.kind, c?.previousOrderStatus]);
}

export function caseContext(d: OrderCaseDetail) {
  const sorted = (ids?: number[] | null) => [...(ids ?? [])].sort((a, b) => a - b);
  return JSON.stringify([caseIdentity(d), d.orderCase?.state, d.orderCase?.version, d.orderStatus, d.paymentProofImageId,
    sorted(d.orderImages), sorted(d.caseImages), d.orderCase?.openingComment, d.orderCase?.openedBy, d.orderCase?.telegramUrl]);
}

export function matchesCaseAttempt(detail: OrderCaseDetail, attempt: CaseAttempt) {
  const c = detail.orderCase;
  if (!c || c.id !== attempt.caseId || caseIdentity(detail) !== attempt.identity ||
      (attempt.returnedCaseId !== undefined && attempt.returnedCaseId !== c.id) || c.version == null || c.version < attempt.version) return false;
  if (attempt.kind === "telegram") return getSafeCaseTelegramUrl(c.telegramUrl) === attempt.url;
  if (c.version === attempt.version || c.state !== "RESOLVED" || c.outcome !== attempt.outcome ||
      c.resolutionComment !== attempt.comment || c.resolvedBy !== attempt.actor) return false;
  switch (c.kind) {
    case "PAYMENT_APPEAL": return detail.orderStatus === "CANCELLED";
    case "DISPUTE": return detail.orderStatus === (c.outcome === "BUYER" ? "FAILED" : "COMPLETED");
    case "CANCELLATION_REQUEST": return detail.orderStatus === (c.outcome === "CANCELLED" ? "CANCELLED" : attempt.orderStatus) ||
      (c.outcome === "REJECTED" && attempt.orderStatus === "AWAITING_PAYMENT" && detail.orderStatus === "ASSEMBLING");
    default: return false;
  }
}

export function getAdminCaseFailure(error: unknown, kind: CaseCommand["kind"]) {
  const code = caseRejectionCode(error, kind);
  const messages: Record<string, string> = {
    ORDER_CASE_ALREADY_RESOLVED: "Обращение уже завершено. Перечитываем решение.",
    ORDER_CASE_INVALID_TRANSITION: "Состояние или версия обращения изменились. Перечитываем детали.",
    ORDER_CASE_INVALID_OUTCOME: "Этот исход недопустим для обращения. Перечитываем доступные решения.",
  };
  return { status: code ? "rejected" as const : "unknown" as const, terminal: code === "ORDER_CASE_ALREADY_RESOLVED",
    message: code ? messages[code] ?? transformToApiError(error).message : "Результат операции неизвестен. Повторная отправка заблокирована." };
}
