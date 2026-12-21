import { orderListResponse, orderTextResponse } from "./orderTextResponse";
import {
  OrderGetDataModel,
  ListOrdersDto,
  OrderCancel,
} from "../model/types";
import { authClient } from "@/shared/api";
import { serializeApiError } from "@/shared/lib/errorHandler";
import type { CheckoutActor, CheckoutBookingOptions, CheckoutQuoteRequest } from "../model/checkoutQuote";

const API_URL = `/order`;

export const orderApi = {
  previewCheckout: async (request: CheckoutQuoteRequest, actor: CheckoutActor, signal: AbortSignal) => {
    const { data } = await authClient.post<unknown>(`${API_URL}/promo/preview`, request, { actorBinding: actor, signal });
    return data;
  },

  createOrder: async (body: string, { quote, code, key, actor, signal }: CheckoutBookingOptions) => {
    const { data } = await authClient.post<unknown>(
      `${API_URL}/BOOKED`,
      body,
      {
        ...orderTextResponse,
        actorBinding: actor,
        signal,
        headers: {
          "Content-Type": "application/json",
          "X-Checkout-Quote": quote,
          "Idempotency-Key": key,
          ...(code === null ? {} : { "X-Promo-Code": code }),
        },
      },
    ).catch((error: unknown) => {
      console.error("Ошибка создания заказа:", serializeApiError(error));
      throw error;
    });
    // Java returns List<Long>. Validate the wire form before JSON.parse can round IDs.
    if (typeof data !== "string" || !/^\s*\[\s*(?:[1-9]\d*(?:\s*,\s*[1-9]\d*)*)?\s*\]\s*$/.test(data)) {
      return null;
    }
    return JSON.parse(data) as unknown;
  },

  // Подтверждение заказа продавцом
  confirmOrderBySeller: async (orderId: number, comment: string = "", signal?: AbortSignal) => {
    const { data } = await authClient.post<number>(
      `${API_URL}/${orderId}/AWAITING_PREPAYMENT?comment=${encodeURIComponent(comment)}`,
      undefined, { replayAfterRefresh: false, signal },
    );
    return data;
  },

  // Подтверждение получения заказа покупателем
  confirmReceiptByCustomer: async (orderId: number, comment: string = "", signal?: AbortSignal) => {
    const { data } = await authClient.post<number>(
      `${API_URL}/${orderId}/COMPLETED?comment=${encodeURIComponent(comment)}`,
      undefined, { replayAfterRefresh: false, signal },
    );
    return data;
  },

  // Отправка заказа продавцом
  sendOrderBySeller: async (
    orderId: number,
    deliveryUrl: string,
    comment: string = "",
    signal?: AbortSignal,
  ) => {
    const { data } = await authClient.post<number>(
      `${API_URL}/${orderId}/ON_THE_WAY?deliveryUrl=${encodeURIComponent(deliveryUrl)}&comment=${encodeURIComponent(comment)}`,
      undefined, { replayAfterRefresh: false, signal },
    );
    return data;
  },

  // Отмена заказа
  cancelOrder: async (orderId: number, orderData: OrderCancel) => {
    const { data } = await authClient.post<number>(
      `${API_URL}/${orderId}/CANCELLED`,
      orderData,
        { replayAfterRefresh: false },
    );
    return data;
  },

  // Получение данных для создания заказа
  getOrderData: async (productId: number, signal?: AbortSignal): Promise<OrderGetDataModel> => {
    const { data } = await authClient.get<OrderGetDataModel>(
      `${API_URL}?productId=${productId}`,
      { signal },
    );
    if (!data) {
      throw new Error("Пустой ответ от сервера");
    }

    return data;
  },

  // Получение заказов продавца
  getSellerOrders: async (signal?: AbortSignal) => {
    const { data } = await authClient.get<ListOrdersDto[]>(`${API_URL}/seller`, { ...orderListResponse, signal });
    return data;
  },

  // Получение заказов покупателя
  getCustomerOrders: async (signal?: AbortSignal) => {
    const { data } = await authClient.get<ListOrdersDto[]>(
      `${API_URL}/customer`,
      { ...orderListResponse, signal },
    );
    return data;
  },
};
