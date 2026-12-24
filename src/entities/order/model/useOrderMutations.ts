import { usePrivateScope, usePrivateMutation } from "@/shared/lib/query";
import { serializeApiError, transformToApiError } from "@/shared/lib/errorHandler";
import { useQueryClient } from "@tanstack/react-query";
import { type OrderCancel, type OrderStatus } from "../model/types";
import { orderApi } from "../api/orderApi";
import { orderQueryKeys } from "./queryKeys";
import { cancellationReserved } from "./cancellationReserve";
import { readParticipantOrders } from "./orderSnapshots";
import { getOrderPaymentBreakdown } from "../lib/orderPaymentBreakdown";
import { casesAllowDelivery, hasCurrentDeliveryVersion, readDeliveryCases } from "./orderTermsQueries";

async function checkTransition(client: ReturnType<typeof useQueryClient>, scope: ReturnType<typeof usePrivateScope>,
  orderId: number, role: "customer" | "seller", expected: OrderStatus) {
  const key = scope.key(role === "customer" ? orderQueryKeys.customerOrders() : orderQueryKeys.sellerOrders());
  await client.cancelQueries({ queryKey: key, exact: true });
  if (!scope.isCurrent()) throw new Error("Сессия изменилась");
  const rows = await readParticipantOrders(client, scope, role, scope.signal, orderId);
  if (!scope.isCurrent()) throw new Error("Сессия изменилась");
  client.setQueryData(key, rows);
  const row = rows.find(item => item.orderId === orderId);
  if (row?.actualStatus !== expected || cancellationReserved(client, scope, orderId)) throw new Error("Статус заказа изменился или выполняется другое действие");
  const financial = getOrderPaymentBreakdown(row);
  const free = financial.freeOrder;
  if (!casesAllowDelivery(await readDeliveryCases(client, scope, orderId), orderId)) {
    throw new Error("По заказу открыто обращение");
  }
  const current = client.getQueryData<typeof rows>(key)?.find(item => item.orderId === orderId);
  if (!scope.isCurrent() || current?.actualStatus !== expected || cancellationReserved(client, scope, orderId) ||
      (free && (!hasCurrentDeliveryVersion(client, scope, current) || getOrderPaymentBreakdown(current).fingerprint !== financial.fingerprint))) {
    throw new Error("Условия заказа изменились");
  }
}

async function reconcileTransitionConflict(client: ReturnType<typeof useQueryClient>, scope: ReturnType<typeof usePrivateScope>,
  orderId: number, error: unknown) {
  const api = transformToApiError(error);
  if (api.statusCode === 409 || api.code === "ORDER_CASE_ALREADY_OPEN" || api.code === "ORDER_CASE_INVALID_TRANSITION") {
    try { await readDeliveryCases(client, scope, orderId); } catch { /* Исходная ошибка записи остаётся доступной пользователю. */ }
  }
}

const invalidateOrdersLists = (
  queryClient: ReturnType<typeof useQueryClient>,
  scope: ReturnType<typeof usePrivateScope>,
): Promise<void> =>
  Promise.all([
    queryClient.invalidateQueries({ queryKey: scope.key(orderQueryKeys.caseHistories()) }),
    queryClient.invalidateQueries({
      queryKey: scope.key(orderQueryKeys.sellerOrders()),
    }),
    queryClient.invalidateQueries({
      queryKey: scope.key(orderQueryKeys.customerOrders()),
    }),
  ]).then(() => undefined);

const logMutationError = (message: string) => {
  return (error: unknown) => {
    console.error(message, serializeApiError(error));
  };
};

// Хук для подтверждения заказа продавцом
export const useConfirmOrderBySeller = () => {
  const queryClient = useQueryClient();
  const scope = usePrivateScope();

  return usePrivateMutation({
    mutationKey: scope.key(orderQueryKeys.sellerConfirmation("order")),
    networkMode: "always",
    mutationFn: async ({
      orderId,
      comment = "",
    }: {
      orderId: number;
      comment?: string;
    }) => {
      await checkTransition(queryClient, scope, orderId, "seller", "BOOKED");
      return orderApi.confirmOrderBySeller(orderId, comment, scope.signal);
    },
    onSettled: () => invalidateOrdersLists(queryClient, scope),
    onError: async (error, { orderId }) => {
      logMutationError("Ошибка подтверждения заказа продавцом:")(error);
      await reconcileTransitionConflict(queryClient, scope, orderId, error);
    },
  });
};

// Хук для подтверждения получения заказа покупателем
export const useConfirmReceiptByCustomer = () => {
  const queryClient = useQueryClient();
  const scope = usePrivateScope();

  return usePrivateMutation({
    mutationKey: scope.key(orderQueryKeys.participantTransition()),
    networkMode: "always",
    retry: false,
    mutationFn: async ({
      orderId,
      comment = "",
    }: {
      orderId: number;
      comment?: string;
    }) => {
      await checkTransition(queryClient, scope, orderId, "customer", "ON_THE_WAY");
      return orderApi.confirmReceiptByCustomer(orderId, comment, scope.signal);
    },
    onSettled: () => invalidateOrdersLists(queryClient, scope),
    onError: async (error, { orderId }) => {
      logMutationError("Ошибка подтверждения получения заказа:")(error);
      await reconcileTransitionConflict(queryClient, scope, orderId, error);
    },
  });
};

// Хук для отправки заказа продавцом
export const useSendOrderBySeller = () => {
  const queryClient = useQueryClient();
  const scope = usePrivateScope();

  return usePrivateMutation({
    mutationKey: scope.key(orderQueryKeys.participantTransition()),
    networkMode: "always",
    retry: false,
    mutationFn: async ({
      orderId,
      deliveryUrl,
      comment = "",
    }: {
      orderId: number;
      deliveryUrl: string;
      comment?: string;
    }) => {
      await checkTransition(queryClient, scope, orderId, "seller", "ASSEMBLING");
      return orderApi.sendOrderBySeller(orderId, deliveryUrl, comment, scope.signal);
    },
    onSettled: () => invalidateOrdersLists(queryClient, scope),
    onError: async (error, { orderId }) => {
      logMutationError("Ошибка отправки заказа:")(error);
      await reconcileTransitionConflict(queryClient, scope, orderId, error);
    },
  });
};

// Хук для отмены заказа
export const useCancelOrder = () => {
  const queryClient = useQueryClient();
  const scope = usePrivateScope();

  return usePrivateMutation({
    mutationFn: ({ orderId, beforeSend, ...body }: OrderCancel & { orderId: number; beforeSend?: () => void }) => {
      beforeSend?.();
      return orderApi.cancelOrder(orderId, body);
    },
    onSuccess: () => invalidateOrdersLists(queryClient, scope),
    onError: logMutationError("Ошибка отмены заказа:"),
  });
};
