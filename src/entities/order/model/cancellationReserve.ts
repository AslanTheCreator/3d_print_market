import type { QueryClient } from "@tanstack/react-query";
import type { CacheDependencies, PrivateScope } from "@/shared/lib/query";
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

interface EvidenceOwner {
  caseId: number;
  token?: symbol;
}

function evidenceReserved(client: QueryClient, scope: PrivateScope, id: number, owner?: EvidenceOwner) {
  const job = client.getQueryData<CreateReservation & { caseId: number; token: symbol }>(scope.key(["disputePayment", id]));
  return !!job && !(owner?.token && owner.token === job.token && owner.caseId === job.caseId) &&
    (job.busy || job.outcome === "unknown" || job.outcome === "rejected" || (job.outcome === "accepted" && !job.checked));
}

interface CaseWriteContext {
  ownCreate?: boolean;
  evidenceOwner?: EvidenceOwner;
  allowAfterCancellation?: boolean;
  sellerId?: number;
  buyerId?: number;
}

export function promoCancellationReserved(client: QueryClient, scope: PrivateScope, id: number) {
  const group = client.getQueryData<{ groupOwner?: number; intent?: { group?: unknown[] }; recovery?: string; busy?: boolean }>(
    scope.key(orderQueryKeys.cancelAttempt(id)));
  return !!((group?.groupOwner || group?.intent?.group) && (group.busy || group.recovery !== "none"));
}

export function orderCaseWriteBlocked(client: QueryClient, scope: PrivateScope, id: number, context: CaseWriteContext = {}) {
  if (promoCancellationReserved(client, scope, id)) return true;
  const evidence = orderCaseEvidence(client, scope, id);
  const sameParties = (facts?: { sellerId?: number | null; buyerId?: number | null }) =>
    (context.sellerId == null || facts?.sellerId == null || facts.sellerId === context.sellerId) &&
    (context.buyerId == null || facts?.buyerId == null || facts.buyerId === context.buyerId);
  return !!(evidence && ((context.evidenceOwner && evidence.resolved.some(row => row.orderCase?.id === context.evidenceOwner?.caseId)) ||
    evidence.open.some(row => context.evidenceOwner
    ? !(row.orderCase?.id === context.evidenceOwner.caseId && row.orderCase.kind === "DISPUTE" &&
      row.buyerId === context.buyerId && row.sellerId === context.sellerId)
    : sameParties(row)) || evidence.incomplete || (context.evidenceOwner && evidence.participantIncomplete) ||
    (!context.allowAfterCancellation && evidence.cancelled && sameParties(evidence.cancelledFor)))) ||
    evidenceReserved(client, scope, id, context.evidenceOwner) || creationReserved(client, scope, id, context.ownCreate);
}

export function cancellationReserved(client: QueryClient, scope: PrivateScope, id: number, context: CaseWriteContext = {}) {
  if (orderCaseWriteBlocked(client, scope, id, context)) return true;
  const job = client.getQueryData<{ busy: boolean; accepted?: boolean; recovery: string }>(scope.key(orderQueryKeys.cancelAttempt(id)));
  return !!job && (job.busy || job.recovery !== "none" || (!context.allowAfterCancellation && !!job.accepted));
}

export function cancellationReservationKeys(scope: PrivateScope, id: number) {
  return [orderQueryKeys.cancelAttempt(id), orderQueryKeys.caseEvidence(id), ["disputePayment", id], ["orderCaseCreate", id]].map(scope.key);
}

// Должны совпадать с чтениями competingOrderWrite, включая pending mutations.
export function competingOrderWriteDependencies(scope: PrivateScope, id: number, seller: number | undefined, buyer: number | undefined): CacheDependencies {
  return {
    queries: [
      orderQueryKeys.reviewAttempt(id),
      ...(seller == null ? [] : [orderQueryKeys.adminReviewAttempt(seller, id)]),
      ["customerPaymentAttempt", id, buyer, "prepayment"],
      ["customerPaymentAttempt", id, buyer, "full"],
      ["deliveryAttempt", "seller", id],
      ["deliveryAttempt", "admin", seller, id],
      ["adminOrderCancel", seller, id],
      ["disputePayment", id],
      ["orderCaseCreate", id],
    ].map(scope.key),
    mutations: [orderQueryKeys.sellerConfirmation("order"), orderQueryKeys.participantTransition()].map(key => ({
      key: scope.key(key),
      predicate: mutation => (mutation.state.variables as { orderId?: number } | undefined)?.orderId === id,
    })),
  };
}

export function competingOrderWrite(client: QueryClient, scope: PrivateScope, id: number, seller: number | undefined, buyer: number | undefined, own?: { create?: OrderCaseKind | null; evidenceOwner?: EvidenceOwner }) {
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
  const confirming = client.isMutating({ mutationKey: scope.key(orderQueryKeys.sellerConfirmation("order")),
    predicate: mutation => (mutation.state.variables as { orderId?: number } | undefined)?.orderId === id });
  const transitioning = client.isMutating({ mutationKey: scope.key(orderQueryKeys.participantTransition()),
    predicate: mutation => (mutation.state.variables as { orderId?: number } | undefined)?.orderId === id });
  return !!(review || payment || delivery || confirming || transitioning || admin?.busy || (admin?.accepted && (own?.create !== "PAYMENT_APPEAL" || !admin.reconciled)) || admin?.unknown ||
    evidenceReserved(client, scope, id, own?.evidenceOwner) || (own?.create === undefined && creationReserved(client, scope, id)));
}
