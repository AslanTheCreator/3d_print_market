import type { QueryClient } from "@tanstack/react-query";
import type { PrivateScope } from "@/shared/lib/query";
import { orderCaseEvidence } from "./orderCaseEvidence";
import { orderQueryKeys } from "./queryKeys";

export function cancellationReserved(client: QueryClient, scope: PrivateScope, id: number, terminalBlocks = true) {
  const evidence = orderCaseEvidence(client, scope, id);
  if (evidence && (evidence.open.length || evidence.incomplete || (terminalBlocks && evidence.cancelled))) return true;
  const job = client.getQueryData<{ busy: boolean; accepted?: boolean; recovery: string }>(scope.key(orderQueryKeys.cancelAttempt(id)));
  return !!job && (job.busy || job.recovery !== "none" || (terminalBlocks && !!job.accepted));
}

export function competingOrderWrite(client: QueryClient, scope: PrivateScope, id: number, seller: number, buyer: number) {
  const state = (key: readonly unknown[]) => client.getQueryData<{
    busy?: boolean; blocked?: boolean; phase?: string; needsRead?: boolean; outcome?: string; checked?: boolean; unknown?: boolean; accepted?: boolean;
  }>(scope.key(key));
  const review = [orderQueryKeys.reviewAttempt(id), orderQueryKeys.adminReviewAttempt(seller, id)].some(key => state(key)?.blocked);
  const payment = ["prepayment", "full"].some(stage => {
    const job = state(["customerPaymentAttempt", id, buyer, stage]);
    return job && (job.busy || job.needsRead || job.phase === "unknown" || job.phase === "accepted");
  });
  const delivery = [["deliveryAttempt", "seller", id], ["deliveryAttempt", "admin", seller, id]].some(key => {
    const job = state(key);
    return job && (job.busy || job.phase !== "idle");
  });
  const other = state(["orderCaseCreate", id]);
  const admin = state(["adminOrderCancel", seller, id]);
  return !!(review || payment || delivery || admin?.busy || admin?.accepted || admin?.unknown ||
    other?.busy || other?.outcome === "unknown" || (other?.outcome === "accepted" && !other.checked));
}
