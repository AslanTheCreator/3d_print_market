import type { QueryClient } from "@tanstack/react-query";
import { deliveryVersionKeys, orderQueryKeys, type ListOrdersDto } from "@/entities/order";
import { userKeys } from "@/entities/user";
import { subscribeToRelatedQueries, type PrivateScope } from "@/shared/lib/query";

export function subscribeCustomerTerms(client: QueryClient, scope: PrivateScope, orderId: number, sellerId: number, notify: () => void) {
  const listKey = scope.key(orderQueryKeys.customerOrders());
  const sources = [listKey, scope.key(userKeys.profile()), scope.key(orderQueryKeys.termsHistory(orderId))];
  return subscribeToRelatedQueries(client, sources, () => {
    const cachedSeller = client.getQueryData<ListOrdersDto[]>(listKey)?.find(row => row.orderId === orderId)?.product.sellerId;
    return [scope.key(orderQueryKeys.reviewAttempt(orderId)),
      ...[...new Set([sellerId, cachedSeller ?? sellerId])].flatMap(agent => [
        scope.key(orderQueryKeys.adminReviewAttempt(agent, orderId)), ...deliveryVersionKeys(scope, orderId, agent),
      ])];
  }, notify);
}
