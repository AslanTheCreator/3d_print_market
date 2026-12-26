import { useQuery, useQueryClient } from "@tanstack/react-query";
import { subscribeToCache, usePrivateScope } from "@/shared/lib/query";
import { useMemo, useSyncExternalStore } from "react";
import { orderCaseEvidence, readParticipantCases, shareParticipantCases } from "./orderCaseEvidence";
import { orderQueryKeys } from "./queryKeys";
import { caseMatchesParty, OrderCasePartyConflict, type OrderCaseParty } from "../lib/orderCaseParty";

export function useOrderCaseEvidence(id: number) {
  const client = useQueryClient();
  const scope = usePrivateScope();
  const read = () => orderCaseEvidence(client, scope, id);
  const subscribe = useMemo(() => (notify: () => void) =>
    subscribeToCache(client, { queries: [scope.key(orderQueryKeys.caseEvidence(id))] }, notify), [client, scope, id]);
  return useSyncExternalStore(subscribe, read, read);
}

export function useOrderCasesQuery(orderId: number | null, enabled = true, party?: OrderCaseParty) {
  const scope = usePrivateScope();
  const client = useQueryClient();
  const queryKey = scope.key(orderQueryKeys.cases(orderId));
  return useQuery({
    queryKey,
    structuralSharing: shareParticipantCases(client, scope, orderId ?? 0),
    queryFn: async ({ signal }) => {
      if (!scope.isCurrent() || orderId === null) throw new Error("История недоступна вне текущей сессии");
      return readParticipantCases(client, scope, orderId, signal, true, rows => {
        if (party && rows.some(detail => !caseMatchesParty(detail, party))) throw new OrderCasePartyConflict();
      });
    },
    enabled: enabled && scope.id !== null && orderId !== null && Number.isSafeInteger(orderId) && orderId > 0,
    retry: false, staleTime: 0, gcTime: 0,
    refetchOnMount: "always", refetchOnWindowFocus: "always",
  });
}
