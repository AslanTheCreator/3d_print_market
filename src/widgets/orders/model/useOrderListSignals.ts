import { replaceEqualDeep, useQueryClient, type QueryClient, type QueryKey } from "@tanstack/react-query";
import { useMemo, useSyncExternalStore } from "react";
import {
  cancellationReservationKeys, cancellationReserved, competingOrderWrite, competingOrderWriteDependencies,
  getDisputePaymentCase, getOrderReviewState, orderCaseEvidence, orderQueryKeys, type ListOrdersModel, type OrderCaseDetail,
} from "@/entities/order";
import { userKeys, type UserProfileModel } from "@/entities/user";
import { subscribeToCache, usePrivateScope, type PrivateScope } from "@/shared/lib/query";
import type { OrderListSignals, OrdersUserRole } from "./dashboardOrders";

type Attempt = {
  busy?: boolean;
  blocked?: boolean;
  needsRead?: boolean;
  phase?: string;
  state?: string;
  outcome?: string;
  checked?: boolean;
  recovery?: string;
};

function readSignal(client: QueryClient, scope: PrivateScope, order: ListOrdersModel, role: OrdersUserRole, actor?: number) {
    const id = order.orderId;
    const buyer = role === "customer" ? actor : order.userInfo.id;
    const seller = order.product.sellerId;
    const read = (key: QueryKey) => client.getQueryData<Attempt>(scope.key(key));
    const evidence = orderCaseEvidence(client, scope, id);
    const cancel = read(orderQueryKeys.cancelAttempt(id));
    const review = read(["orderReview", id]);
    const sellerReview = read(orderQueryKeys.reviewAttempt(id));
    const delivery = role === "seller" ? read(["deliveryAttempt", "seller", id]) : undefined;
    const payments = ["prepayment", "full"].map(stage => read(["customerPaymentAttempt", id, buyer, stage]));
    const cases = [read(["orderCaseCreate", id]), read(["disputePayment", id])];
    const paymentRecovery = payments.some(attempt => attempt && !attempt.busy &&
      (attempt.needsRead || attempt.phase === "unknown" || attempt.phase === "accepted"));
    const caseRecovery = cases.some(attempt => attempt && !attempt.busy &&
      (attempt.outcome === "unknown" || attempt.outcome === "rejected" || attempt.outcome === "accepted" && !attempt.checked));
    const deliveryRecovery = !!delivery && !delivery.busy && delivery.phase !== "idle";
    const ownRecovery = !!cancel?.recovery && cancel.recovery !== "none" && !cancel.busy || deliveryRecovery ||
      (role === "seller" ? !!sellerReview?.blocked && !sellerReview.busy : paymentRecovery || review?.state === "needs-check");
    const pending = !!cancel?.busy || !!delivery?.busy || review?.state === "checking" || review?.state === "pending" ||
      !!sellerReview?.busy || payments.some(attempt => attempt?.busy) || cases.some(attempt => attempt?.busy);
    const history = role === "customer" && evidence?.open.length && !evidence.incomplete && !evidence.participantIncomplete ?
      client.getQueryState<OrderCaseDetail[]>(scope.key(orderQueryKeys.cases(id))) : undefined;
    const target = history?.status === "success" && history.fetchStatus === "idle" ? getDisputePaymentCase(order,
      history.data ?? [], { userId: actor ?? null, role, inOwnList: true }) : null;
    const caseId = target?.orderCase?.id;
    const caseAction = !!caseId && !cancellationReserved(client, scope, id, { evidenceOwner: { caseId }, sellerId: seller, buyerId: buyer }) &&
      !competingOrderWrite(client, scope, id, seller, buyer, { evidenceOwner: { caseId } });
    return {
      openCase: !!evidence?.open.length,
      recovery: !!ownRecovery || caseRecovery || !!evidence?.incomplete || !!evidence?.cancelled && order.actualStatus !== "CANCELLED",
      pending,
      blocked: cancellationReserved(client, scope, id, { sellerId: seller, buyerId: buyer }) ||
        competingOrderWrite(client, scope, id, seller, buyer) || role === "seller" &&
        (order.actualStatus === "AWAITING_PAYMENT_APPROVAL" || order.actualStatus === "AWAITING_PREPAYMENT_APPROVAL") &&
        (actor !== seller || client.getQueryState(scope.key(userKeys.profile()))?.status !== "success"),
      reviewAvailable: getOrderReviewState(order, role) === "available" && (!review || review.state === "idle" ||
        review.state === "legacy-published" && order.reviewId === null && order.canLeaveReview === true),
      operation: pending || !!ownRecovery || caseRecovery,
      caseAction,
    };
}

function createListStore(client: QueryClient, scope: PrivateScope, orders: readonly ListOrdersModel[], role: OrdersUserRole) {
    const profile = scope.key(userKeys.profile());
    const actorId = () => client.getQueryData<UserProfileModel>(profile)?.id;
    let actor = actorId();
    const readAll = () => scope.isCurrent() ? Object.fromEntries(orders.map(order => [order.orderId, readSignal(client, scope, order, role, actor)])) : {};
    let snapshot: OrderListSignals = readAll();
    const updateAll = (notify: () => void) => {
      const next = replaceEqualDeep(snapshot, readAll());
      if (next !== snapshot) { snapshot = next; notify(); }
    };
    const subscribe = (notify: () => void) => {
      const dependencies = () => orders.map(order => {
        const id = order.orderId;
        const competing = competingOrderWriteDependencies(scope, id, order.product.sellerId, role === "customer" ? actor : order.userInfo.id);
        return subscribeToCache(client, { queries: [scope.key(["orderReview", id]), scope.key(orderQueryKeys.cases(id)),
          ...cancellationReservationKeys(scope, id), ...(competing.queries ?? [])], mutations: competing.mutations }, () => {
          if (!scope.isCurrent()) { updateAll(notify); return; }
          const next = replaceEqualDeep(snapshot[id], readSignal(client, scope, order, role, actor));
          if (next !== snapshot[id]) { snapshot = { ...snapshot, [id]: next }; notify(); }
        });
      });
      actor = actorId();
      let cleanup = dependencies();
      const profileCleanup = subscribeToCache(client, { queries: [profile] }, () => {
        const nextActor = actorId();
        if (nextActor !== actor) {
          cleanup.forEach(remove => remove());
          actor = nextActor;
          cleanup = dependencies();
        }
        updateAll(notify);
      });
      updateAll(notify);
      return () => { cleanup.forEach(remove => remove()); profileCleanup(); };
    };
    return { read: () => snapshot, subscribe };
}

// Одна cache-only проекция всего списка. Наблюдатели и GET истории создаются только адресными сценариями.
export function useOrderListSignals(orders: readonly ListOrdersModel[], role: OrdersUserRole) {
  const client = useQueryClient();
  const scope = usePrivateScope();
  const store = useMemo(() => createListStore(client, scope, orders, role), [client, scope, orders, role]);
  return useSyncExternalStore(store.subscribe, store.read, store.read);
}
