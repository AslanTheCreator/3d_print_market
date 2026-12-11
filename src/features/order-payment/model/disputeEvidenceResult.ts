import { hasDisputePaymentProof, hasTermsVersion, type ListOrdersDto, type OrderCaseDetail, type orderTermsApi } from "@/entities/order";

type History = Awaited<ReturnType<typeof orderTermsApi.disputeHistory>>;
export interface EvidenceIntent {
  orderId: number;
  buyer: number;
  seller: number;
  caseId: number;
  previousStatus: string;
  expectedVersion: number;
  imageId: number;
  reason?: string;
  floor: number;
}

export function evidenceCandidates(events: History, intent: EvidenceIntent) {
  return events.filter(e => e.id > intent.floor && e.kind === "DISPUTE_PAYMENT_EVIDENCE" &&
    e.expectedVersion === intent.expectedVersion && e.actor === intent.buyer && e.imageId === intent.imageId &&
    (e.reason ?? undefined) === intent.reason);
}

export function confirmedDisputeEvidence(order: ListOrdersDto, cases: OrderCaseDetail[], events: History, intent: EvidenceIntent) {
  const matches = evidenceCandidates(events, intent);
  const detail = cases.find(row => row.orderCase?.id === intent.caseId);
  const c = detail?.orderCase;
  if (new Set(events.map(event => event.id)).size !== events.length || matches.length !== 1 || order.orderId !== intent.orderId || order.product.sellerId !== intent.seller ||
      !hasTermsVersion(order.termsVersion) || order.termsVersion <= intent.expectedVersion ||
      !c || c.orderId !== intent.orderId || c.kind !== "DISPUTE" || c.previousOrderStatus !== intent.previousStatus ||
      detail.buyerId !== intent.buyer || detail.sellerId !== intent.seller || detail.orderStatus !== order.actualStatus ||
      cases.some(row => row.orderCase?.id !== intent.caseId && row.caseImages?.includes(intent.imageId)) ||
      !hasDisputePaymentProof(cases, intent.caseId, intent.imageId)) return false;
  const openCount = cases.filter(row => row.orderCase?.state === "OPEN").length;
  if (c.state === "OPEN" ? order.actualStatus !== "DISPUTED" || openCount !== 1 :
    openCount !== 0 || c.state !== "RESOLVED" || !(c.outcome === "BUYER" && order.actualStatus === "FAILED" ||
      c.outcome === "SELLER" && c.previousOrderStatus === "ON_THE_WAY" && order.actualStatus === "COMPLETED")) return false;

  const writes = events.filter(e => e.kind === "DISPUTE_PAYMENT_EVIDENCE" && e.id > intent.floor).sort((a, b) => a.id - b.id);
  let version = intent.expectedVersion;
  let proof = intent.imageId;
  for (const event of writes) {
    if (event.actor !== intent.buyer || event.expectedVersion !== version || typeof event.imageId !== "number" ||
        !detail.caseImages?.includes(event.imageId)) return false;
    proof = event.imageId;
    version++;
  }
  return version === order.termsVersion && detail.paymentProofImageId === proof && order.paymentProofImageId === proof;
}
