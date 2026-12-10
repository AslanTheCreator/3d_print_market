import type { ListOrdersDto } from "../model/types";
import type { OrderCaseDetail } from "../model/orderCase";
import { disputeSourceStatuses, type OrderCaseAccess } from "./orderCaseAvailability";

export function getDisputePaymentCase(
  order: Pick<ListOrdersDto, "orderId" | "actualStatus" | "product" | "paymentProofImageId">,
  cases: readonly OrderCaseDetail[],
  access: OrderCaseAccess,
): OrderCaseDetail | null {
  if (!Number.isSafeInteger(order.orderId) || order.orderId < 1 || !Number.isSafeInteger(order.product.sellerId) ||
      order.product.sellerId < 1 || !Number.isSafeInteger(access.userId) || (access.userId ?? 0) < 1) return null;
  if (access.role !== "customer" || !access.userId || !access.inOwnList ||
    order.product.sellerId === access.userId || order.actualStatus !== "DISPUTED") return null;
  const seen = new Set<number>();
  for (const detail of cases) {
    const c = detail.orderCase;
    if (!c?.id || !Number.isSafeInteger(c.id) || c.id < 1 || seen.has(c.id) || c.orderId !== order.orderId ||
        !["DISPUTE", "PAYMENT_APPEAL", "CANCELLATION_REQUEST"].includes(c.kind ?? "") ||
        (c.kind === "DISPUTE" && !disputeSourceStatuses.includes(c.previousOrderStatus ?? "")) ||
        (c.state === "OPEN" && (c.outcome != null || c.resolvedBy != null || c.resolvedAt != null)) ||
        (order.paymentProofImageId !== undefined && detail.paymentProofImageId !== undefined && detail.paymentProofImageId !== order.paymentProofImageId) ||
        !["OPEN", "RESOLVED"].includes(c.state ?? "") || detail.orderStatus !== order.actualStatus ||
        detail.buyerId !== access.userId || detail.sellerId !== order.product.sellerId) return null;
    seen.add(c.id);
  }
  const open = cases.filter(detail => detail.orderCase?.state === "OPEN");
  const target = open[0]?.orderCase;
  return open.length === 1 && target?.kind === "DISPUTE" ? open[0] : null;
}

export function hasDisputePaymentProof(cases: readonly OrderCaseDetail[], caseId: number, imageId: number) {
  // orderImages пополняются уже при upload и не доказывают принятие POST.
  return cases.some(detail => detail.orderCase?.id === caseId && detail.orderCase.kind === "DISPUTE" &&
    detail.caseImages?.includes(imageId));
}
