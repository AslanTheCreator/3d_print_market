import { queryOptions, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { usePrivateScope, type PrivateScope } from "@/shared/lib/query";
import { orderTermsApi } from "../api/orderTermsApi";
import { adminOrderKeys } from "./adminQueries";
import { hasAdminOrderCaseAccess } from "./adminOrderCaseQueries";
import { hasAgentId, type DeliveryHistoryContext } from "./orderTerms";
import { orderQueryKeys } from "./queryKeys";

export function orderTermsHistoryOptions(client: QueryClient, scope: PrivateScope, orderId: number, context: DeliveryHistoryContext, enabled: boolean) {
  return queryOptions({
    queryKey: context.role === "admin" ? adminOrderKeys.history(scope.id, context.agentId, orderId) : scope.key(orderQueryKeys.termsHistory(orderId)),
    queryFn: async ({ signal }) => {
      if (!scope.isCurrent() || (context.role === "admin" && !hasAdminOrderCaseAccess(client, scope.id))) throw new Error("Доступ к истории не подтверждён");
      const events = await orderTermsApi.history(context, orderId, signal);
      signal.throwIfAborted();
      if (!scope.isCurrent() || (context.role === "admin" && !hasAdminOrderCaseAccess(client, scope.id))) {
        throw new Error("Доступ к истории изменился");
      }
      return events;
    },
    enabled: enabled && scope.id !== null && hasAgentId(orderId) && (context.role !== "admin" || hasAgentId(context.agentId)),
    retry: false,
  });
}

export function useOrderTermsHistory(orderId: number, context: DeliveryHistoryContext, enabled: boolean) {
  const scope = usePrivateScope();
  const client = useQueryClient();
  return useQuery(orderTermsHistoryOptions(client, scope, orderId, context, enabled));
}
