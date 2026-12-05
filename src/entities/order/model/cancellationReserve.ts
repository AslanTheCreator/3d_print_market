import type { QueryClient } from "@tanstack/react-query";
import type { PrivateScope } from "@/shared/lib/query";
import type { OrderCaseKind } from "./orderCase";
import { orderCaseEvidence } from "./orderCaseEvidence";
import { orderQueryKeys } from "./queryKeys";

interface CreateReservation {
  rejection?: string;
  busy?: boolean;
  outcome?: string;
  checked?: boolean;
}

function creationReserved(client: QueryClient, scope: PrivateScope, id: number, ownCreate = false) {
  const attempt = client.getQueryData<CreateReservation>(scope.key(["orderCaseCreate", id]));
  return attempt?.rejection === "ORDER_CASE_ALREADY_OPEN" || (!ownCreate && !!attempt &&
    (attempt.busy || attempt.outcome === "unknown" || (attempt.outcome === "accepted" && !attempt.checked)));
}

interface CaseWriteContext {
  ownCreate?: boolean;
  allowAfterCancellation?: boolean;
  sellerId?: number;
  buyerId?: number;
}

export function orderCaseWriteBlocked(client: QueryClient, scope: PrivateScope, id: number, context: CaseWriteContext = {}) {
  const evidence = orderCaseEvidence(client, scope, id);
  const sameParties = (facts?: { sellerId?: number | null; buyerId?: number | null }) =>
    (context.sellerId == null || facts?.sellerId == null || facts.sellerId === context.sellerId) &&
    (context.buyerId == null || facts?.buyerId == null || facts.buyerId === context.buyerId);
  return !!(evidence && (evidence.open.some(sameParties) || evidence.incomplete ||
    (!context.allowAfterCancellation && evidence.cancelled && sameParties(evidence.cancelledFor)))) ||
    creationReserved(client, scope, id, context.ownCreate);
}

export function cancellationReserved(client: QueryClient, scope: PrivateScope, id: number, context: CaseWriteContext = {}) {
  if (orderCaseWriteBlocked(client, scope, id, context)) return true;
  const job = client.getQueryData<{ busy: boolean; accepted?: boolean; recovery: string }>(scope.key(orderQueryKeys.cancelAttempt(id)));
  return !!job && (job.busy || job.recovery !== "none" || (!context.allowAfterCancellation && !!job.accepted));
}

export function competingOrderWrite(client: QueryClient, scope: PrivateScope, id: number, seller: number | undefined, buyer: number | undefined, own?: { create: OrderCaseKind | null }) {
  const state = (key: readonly unknown[]) => client.getQueryData<{
    rejection?: string; busy?: boolean; blocked?: boolean; phase?: string; needsRead?: boolean; outcome?: string; checked?: boolean; unknown?: boolean; accepted?: boolean; reconciled?: boolean;
  }>(scope.key(key));
  const review = [orderQueryKeys.reviewAttempt(id), ...(seller == null ? [] : [orderQueryKeys.adminReviewAttempt(seller, id)])].some(key => state(key)?.blocked);
  const payment = ["prepayment", "full"].some(stage => {
    const job = state(["customerPaymentAttempt", id, buyer, stage]);
    return job && (job.busy || job.needsRead || job.phase === "unknown" || job.phase === "accepted");
  });
  const delivery = [["deliveryAttempt", "seller", id], ["deliveryAttempt", "admin", seller, id]].some(key => {
    const job = state(key);
    return job && (job.busy || job.phase !== "idle");
  });
  const admin = state(["adminOrderCancel", seller, id]);
  return !!(review || payment || delivery || admin?.busy || (admin?.accepted && (own?.create !== "PAYMENT_APPEAL" || !admin.reconciled)) || admin?.unknown ||
    (!own && creationReserved(client, scope, id)));
}
