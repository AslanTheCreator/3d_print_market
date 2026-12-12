import { consistentDisputeCases, hasDisputePaymentProof, hasTermsVersion, type ListOrdersDto, type OrderCaseDetail, type orderCaseEvidence, type orderTermsApi } from "@/entities/order";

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

export function confirmedDisputeEvidence(order: ListOrdersDto, cases: OrderCaseDetail[], events: History, intent: EvidenceIntent,
  imageOwners: NonNullable<ReturnType<typeof orderCaseEvidence>>["imageOwners"] = []) {
  const matches = evidenceCandidates(events, intent);
  const detail = cases.find(row => row.orderCase?.id === intent.caseId);
  const c = detail?.orderCase;
  if (!consistentDisputeCases(order, cases, { role: "customer", userId: intent.buyer, inOwnList: true }) ||
      new Set(events.map(event => event.id)).size !== events.length || matches.length !== 1 || order.orderId !== intent.orderId || order.product.sellerId !== intent.seller ||
      !hasTermsVersion(order.termsVersion) || order.termsVersion <= intent.expectedVersion ||
      !c || c.orderId !== intent.orderId || c.kind !== "DISPUTE" || c.previousOrderStatus !== intent.previousStatus ||
      detail.buyerId !== intent.buyer || detail.sellerId !== intent.seller || detail.orderStatus !== order.actualStatus ||
      !hasDisputePaymentProof(cases, intent.caseId, intent.imageId)) return false;
  const openCount = cases.filter(row => row.orderCase?.state === "OPEN").length;
  if (c.state === "OPEN" ? order.actualStatus !== "DISPUTED" || openCount !== 1 :
    openCount !== 0 || c.state !== "RESOLVED" || !(c.outcome === "BUYER" && order.actualStatus === "FAILED" ||
      c.outcome === "SELLER" && c.previousOrderStatus === "ON_THE_WAY" && order.actualStatus === "COMPLETED")) return false;

  const writes = events.filter(e => e.id > intent.floor).sort((a, b) => a.id - b.id);
  let version = intent.expectedVersion;
  let proof = intent.imageId;
  const images = new Set<number>();
  for (const event of writes) {
    const imageId = event.imageId;
    if (event.kind !== "DISPUTE_PAYMENT_EVIDENCE" || event.actor !== intent.buyer || event.expectedVersion !== version || typeof imageId !== "number" || !Number.isSafeInteger(imageId) || imageId < 1 ||
        images.has(imageId) || !detail.caseImages?.includes(imageId) ||
        cases.some(row => row !== detail && row.caseImages?.includes(imageId)) ||
        imageOwners.some(owner => owner.caseId !== intent.caseId && owner.imageIds.includes(imageId))) return false;
    images.add(imageId);
    proof = imageId;
    version++;
  }
  return version === order.termsVersion && detail.paymentProofImageId === proof && order.paymentProofImageId === proof;
}
