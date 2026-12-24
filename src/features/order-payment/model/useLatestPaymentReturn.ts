import { useMemo, useSyncExternalStore } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { usePrivateScope } from "@/shared/lib/query";
import { hasCurrentDeliveryVersion, hasTermsVersion, useOrderTermsHistory, usePaymentTermsCheck, type ListOrdersModel } from "@/entities/order";
import { useProfileUser } from "@/entities/user";
import { latestReturn } from "./paymentEvidence";
import { customerPaymentState } from "./customerPaymentState";

export function useLatestPaymentReturn(order: ListOrdersModel, enabled = false) {
  const profile = useProfileUser();
  const client = useQueryClient();
  const scope = usePrivateScope();
  const termsMatch = usePaymentTermsCheck("customer");
  const history = useOrderTermsHistory(order.orderId, { role: "customer" }, enabled);
  const stage = order.actualStatus === "AWAITING_PREPAYMENT" ? "prepayment" :
    order.actualStatus === "AWAITING_PAYMENT" ? "full" : undefined;
  const actor = profile.data?.id;
  const orderId = order.orderId;
  const sellerId = order.product.sellerId;
  const store = useMemo(() => customerPaymentState(client, scope, orderId, sellerId, actor, stage ?? "full"),
    [client, scope, orderId, sellerId, actor, stage]);
  const candidate = stage && history.isSuccess && !history.isFetching
    ? latestReturn(history.data, order, stage, actor) : undefined;
  const current = () => !!candidate && scope.isCurrent() && profile.isSuccess && !!actor && actor !== sellerId &&
    hasTermsVersion(order.termsVersion) && order.termsVersion >= (store.minimumVersion() ?? 0) &&
    hasCurrentDeliveryVersion(client, scope, order) && termsMatch(order);
  const cache = client.getQueryCache();
  const currentVersion = useSyncExternalStore(cache.subscribe.bind(cache), current, current);
  // Достоверность определяется версией заказа и непрерывной историей, а не временем жизни query.
  const returned = currentVersion ? candidate : undefined;
  return { history, returned };
}
