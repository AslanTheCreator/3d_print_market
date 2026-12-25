import type { QueryClient } from "@tanstack/react-query";
import type { PrivateScope } from "@/shared/lib/query";
import { cancellationReserved, orderQueryKeys, type PaymentStage } from "@/entities/order";

import { paymentAttemptStore } from "./paymentAttemptStore";

type Phase = "preparing" | "uploading" | "posting" | "unknown" | "accepted" | "rejected" | "verified" | "draft";
export interface Attempt {
  token: symbol;
  phase: Phase;
  busy: boolean;
  version: number;
  terms: string;
  imageId?: number;
  baseline?: number;
  proofVersion?: number;
  verifiedVersion?: number;
  rejection?: string;
  needsRead?: boolean;
  message: string;
}
export const protectedAttempt = (attempt?: Attempt) => !!attempt && (attempt.busy || !!attempt.needsRead || attempt.phase === "unknown" || attempt.phase === "accepted");

export function customerPaymentAttemptKey(scope: PrivateScope, orderId: number, actor: number | undefined, stage: PaymentStage) {
  return scope.key(["customerPaymentAttempt", orderId, actor, stage]);
}

export function customerPaymentState(client: QueryClient, scope: PrivateScope, orderId: number, agentId: number, actor: number | undefined, stage: PaymentStage) {
  const key = customerPaymentAttemptKey(scope, orderId, actor, stage);
  const other = customerPaymentAttemptKey(scope, orderId, actor, stage === "full" ? "prepayment" : "full");
  const adminReview = scope.key(orderQueryKeys.adminReviewAttempt(agentId, orderId));
  return paymentAttemptStore(client, scope, orderId, agentId, key, [scope.key(["disputePayment", orderId]), scope.key(["orderCaseCreate", orderId]), other, adminReview, scope.key(orderQueryKeys.cancelAttempt(orderId)), scope.key(orderQueryKeys.cases(orderId)), scope.key(orderQueryKeys.caseEvidence(orderId))], protectedAttempt,
    () => cancellationReserved(client, scope, orderId) || protectedAttempt(client.getQueryData<Attempt>(other)) || !!client.getQueryData<{ blocked: boolean }>(adminReview)?.blocked);
}
