import type { ListOrdersDto } from "../model/types";
import type { OrderCaseDetail } from "../model/orderCase";
import { disputeSourceStatuses, type OrderCaseAccess } from "./orderCaseAvailability";
import { getAdminOrderCaseOutcomes } from "./adminOrderCasePolicy";
import { getOrderPaymentBreakdown } from "./orderPaymentBreakdown";

export function hasConsistentCaseDecision(detail: OrderCaseDetail) {
  const c = detail.orderCase;
  if (!c) return false;
  if (c.kind === "DISPUTE" && c.previousOrderStatus != null && !disputeSourceStatuses.includes(c.previousOrderStatus)) return false;
  if (c.state === "OPEN") {
    return c.outcome == null && c.resolvedBy == null && c.resolvedAt == null && c.resolutionComment == null;
  }
  if (c.state !== "RESOLVED") return false;
  return c.outcome == null || c.outcome === "LEGACY" ||
    getAdminOrderCaseOutcomes({ orderCase: { ...c, state: "OPEN" } }).includes(c.outcome);
}

export function consistentDisputeCases(
  order: Pick<ListOrdersDto, "orderId" | "actualStatus" | "product" | "paymentProofImageId">,
  cases: readonly OrderCaseDetail[],
  access: OrderCaseAccess,
): boolean {
  if (!Number.isSafeInteger(order.orderId) || order.orderId < 1 || !Number.isSafeInteger(order.product.sellerId) ||
      order.product.sellerId < 1 || !Number.isSafeInteger(access.userId) || (access.userId ?? 0) < 1) return false;
  if (access.role !== "customer" || !access.userId || !access.inOwnList ||
    order.product.sellerId === access.userId) return false;
  const seen = new Set<number>();
  for (const detail of cases) {
    const c = detail.orderCase;
    if (!c?.id || !Number.isSafeInteger(c.id) || c.id < 1 || seen.has(c.id) || c.orderId !== order.orderId ||
        !["DISPUTE", "PAYMENT_APPEAL", "CANCELLATION_REQUEST"].includes(c.kind ?? "") ||
        (c.kind === "DISPUTE" && !disputeSourceStatuses.includes(c.previousOrderStatus ?? "")) ||
        !hasConsistentCaseDecision(detail) ||
        (order.paymentProofImageId !== undefined && detail.paymentProofImageId !== undefined && detail.paymentProofImageId !== order.paymentProofImageId) ||
        !["OPEN", "RESOLVED"].includes(c.state ?? "") || detail.orderStatus !== order.actualStatus ||
        detail.buyerId !== access.userId || detail.sellerId !== order.product.sellerId) return false;
    seen.add(c.id);
  }
  return true;
}

export function getDisputePaymentCase(
  order: Pick<ListOrdersDto, "orderId" | "actualStatus" | "product" | "paymentProofImageId" | "calculation" | "termsVersion">,
  cases: readonly OrderCaseDetail[],
  access: OrderCaseAccess,
): OrderCaseDetail | null {
  if (order.actualStatus !== "DISPUTED" || getOrderPaymentBreakdown(order).freeOrder || !consistentDisputeCases(order, cases, access)) return null;
  const open = cases.filter(detail => detail.orderCase?.state === "OPEN");
  const target = open[0]?.orderCase;
  return open.length === 1 && target?.kind === "DISPUTE" ? open[0] : null;
}

export function hasDisputePaymentProof(cases: readonly OrderCaseDetail[], caseId: number, imageId: number) {
  // orderImages пополняются уже при upload и не доказывают принятие POST.
  return cases.some(detail => detail.orderCase?.id === caseId && detail.orderCase.kind === "DISPUTE" &&
    detail.caseImages?.includes(imageId));
}
