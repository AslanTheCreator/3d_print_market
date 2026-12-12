import { useCallback } from "react";
import { usePrivateScope } from "@/shared/lib/query";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { orderApi } from "../api/orderApi";
import { getOrderPaymentBreakdown } from "../lib/orderPaymentBreakdown";
import { readParticipantOrders, shareOrderRows } from "./orderSnapshots";
import { orderQueryKeys } from "./queryKeys";
import type { ListOrdersDto } from "./types";
import { hasCurrentDeliveryVersion } from "./orderTermsQueries";

function useCurrentOrderCalculations() {
  const client = useQueryClient();
  const scope = usePrivateScope();
  return useCallback((orders: ListOrdersDto[]) => orders.map(order =>
    hasCurrentDeliveryVersion(client, scope, order) ? order : { ...order, calculation: null }
  ), [client, scope]);
}

// Проверяет уже полученный ответ, включая окно между записью в кэш и рендером.
export function usePaymentTermsCheck(role: "customer" | "seller") {
  const scope = usePrivateScope();
  const client = useQueryClient();
  const key = role === "customer" ? orderQueryKeys.customerOrders() : orderQueryKeys.sellerOrders();
  return (order: Pick<ListOrdersDto, "orderId" | "actualStatus" | "calculation" | "termsVersion" | "deliveryAddress" | "deliveryCarrier">) => {
    const query = client.getQueryState<ListOrdersDto[]>(scope.key(key));
    const cached = query?.data?.find(item => item.orderId === order.orderId);
    const review = client.getQueryData<{ blocked: boolean }>(scope.key(orderQueryKeys.reviewAttempt(order.orderId)));
    const adminReview = cached && client.getQueryData<{ blocked: boolean }>(scope.key(orderQueryKeys.adminReviewAttempt(cached.product.sellerId, order.orderId)));
    return !(role === "customer" && (review?.blocked || adminReview?.blocked)) && scope.isCurrent() && query?.status === "success" && cached?.actualStatus === order.actualStatus &&
      (role !== "customer" || (cached.deliveryAddress === order.deliveryAddress && cached.deliveryCarrier === order.deliveryCarrier)) &&
      hasCurrentDeliveryVersion(client, scope, cached) &&
      getOrderPaymentBreakdown(cached).fingerprint === getOrderPaymentBreakdown(order).fingerprint;
  };
}

interface OrderQueryOptions {
  enabled?: boolean;
}

export const useOrderData = (productId: number) => {
  const scope = usePrivateScope();
  return useQuery({
    queryKey: scope.key(orderQueryKeys.orderData(productId)),
    queryFn: ({ signal }) => orderApi.getOrderData(productId, signal),
    enabled: scope.id !== null && (!!productId),
    staleTime: 5 * 60 * 1000,
    gcTime: 10 * 60 * 1000,
  });
};

export const useSellerOrders = ({ enabled = true }: OrderQueryOptions = {}) => {
  const scope = usePrivateScope();
  const client = useQueryClient();
  return useQuery({
    queryKey: scope.key(orderQueryKeys.sellerOrders()),
    structuralSharing: shareOrderRows(client, scope, "seller"),
    queryFn: ({ signal }) => readParticipantOrders(client, scope, "seller", signal),
    select: useCurrentOrderCalculations(),
    staleTime: 2 * 60 * 1000,
    gcTime: 5 * 60 * 1000,
    refetchOnWindowFocus: true,
    enabled: scope.id !== null && enabled,
  });
};

export const useCustomerOrders = ({
  enabled = true,
}: OrderQueryOptions = {}) => {
  const scope = usePrivateScope();
  const client = useQueryClient();
  return useQuery({
    queryKey: scope.key(orderQueryKeys.customerOrders()),
    structuralSharing: shareOrderRows(client, scope, true),
    queryFn: ({ signal }) => readParticipantOrders(client, scope, "customer", signal),
    select: useCurrentOrderCalculations(),
    staleTime: 2 * 60 * 1000,
    gcTime: 5 * 60 * 1000,
    refetchOnWindowFocus: true,
    enabled: scope.id !== null && enabled,
  });
};
