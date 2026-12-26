import { useMemo, useSyncExternalStore } from "react";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { usePrivateScope } from "@/shared/lib/query";
import { hasCurrentDeliveryVersion, hasTermsVersion, orderQueryKeys, orderTermsHistoryOptions, usePaymentTermsCheck, type ListOrdersModel, type OrderTermsEvent } from "@/entities/order";
import { profileUserOptions, userKeys, type UserProfileModel } from "@/entities/user";
import { latestReturn } from "./paymentEvidence";
import { subscribeCustomerTerms } from "./customerTermsSubscription";

export function useLatestPaymentReturn(order: ListOrdersModel, enabled = false) {
  const client = useQueryClient();
  const scope = usePrivateScope();
  const termsMatch = usePaymentTermsCheck("customer");
  const stage = order.actualStatus === "AWAITING_PREPAYMENT" ? "prepayment" :
    order.actualStatus === "AWAITING_PAYMENT" ? "full" : undefined;
  const profileQueries: ReturnType<typeof profileUserOptions>[] = stage ? [profileUserOptions(scope)] : [];
  const historyQueries: ReturnType<typeof orderTermsHistoryOptions>[] = stage || enabled
    ? [orderTermsHistoryOptions(client, scope, order.orderId, { role: "customer" }, enabled)] : [];
  const [profile] = useQueries({ queries: profileQueries });
  const [history] = useQueries({ queries: historyQueries });
  const actor = profile?.data?.id;
  const orderId = order.orderId;
  const sellerId = order.product.sellerId;
  const candidate = stage && history?.isSuccess && !history.isFetching
    ? latestReturn(history.data, order, stage, actor) : undefined;
  const current = () => {
    if (!candidate || !scope.isCurrent() || !actor || actor === sellerId || !hasTermsVersion(order.termsVersion)) return false;
    const liveProfile = client.getQueryState<UserProfileModel>(scope.key(userKeys.profile()));
    const liveHistory = client.getQueryState<OrderTermsEvent[]>(scope.key(orderQueryKeys.termsHistory(orderId)));
    const floor = client.getQueryData<number>(scope.key(["customerPaymentVersion", sellerId, orderId]));
    return liveProfile?.status === "success" && liveProfile.data?.id === actor &&
      liveHistory?.status === "success" && liveHistory.fetchStatus !== "fetching" && liveHistory.data === history?.data &&
      order.termsVersion >= (floor ?? 0) && hasCurrentDeliveryVersion(client, scope, order) && termsMatch(order);
  };
  const subscribe = useMemo(() => (notify: () => void) => {
    if (!stage) return () => {};
    return subscribeCustomerTerms(client, scope, orderId, sellerId, notify);
  }, [client, scope, stage, orderId, sellerId]);
  const currentVersion = useSyncExternalStore(subscribe, current, current);
  // Достоверность определяется версией заказа и непрерывной историей, а не временем жизни query.
  const returned = currentVersion ? candidate : undefined;
  return { history, returned };
}
