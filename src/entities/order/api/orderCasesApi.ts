import { authClient } from "@/shared/api";
import { caseWriteConfig, decodeCaseList, readCaseReceipt } from "./orderCaseResponse";
import { orderTextResponse } from "./orderTextResponse";
import type { CreateOrderCaseRequest, OrderCaseDetail } from "../model/orderCase";
import { OrderCasePartyConflict } from "../lib/orderCaseParty";

export const orderCasesApi = {
  async create(request: CreateOrderCaseRequest, signal?: AbortSignal): Promise<number> {
    const { orderId, kind, comment, imageIds } = request;
    if (!Number.isSafeInteger(orderId) || orderId <= 0 || !comment.trim()) throw new Error("Укажите заказ и непустой комментарий");
    const paths = {
      CANCELLATION_REQUEST: `/order/${orderId}/cancellation-request`,
      DISPUTE: `/order/orders/${orderId}/DISPUTED`,
      PAYMENT_APPEAL: `/order/${orderId}/payment-appeal`,
    };
    if (!Object.hasOwn(paths, kind)) throw new Error("Неизвестный вид обращения");
    if (kind === "CANCELLATION_REQUEST" && imageIds !== undefined) throw new Error("Запрос отмены не принимает изображения");
    if (imageIds?.some(id => !Number.isSafeInteger(id) || id <= 0)) throw new Error("Некорректные ID изображений");
    if (new Set(imageIds).size !== (imageIds?.length ?? 0)) throw new Error("Повторяющиеся ID изображений");
    const params = new URLSearchParams({ comment: comment.trim() });
    imageIds?.forEach(id => params.append("imageIds", String(id)));
    return readCaseReceipt(await authClient.post(`${paths[kind]}?${params}`, undefined, { ...caseWriteConfig, signal }));
  },
  async list(orderId: number, signal?: AbortSignal): Promise<OrderCaseDetail[]> {
    if (!Number.isSafeInteger(orderId) || orderId <= 0) throw new Error("Некорректный номер заказа");
    const { data: raw } = await authClient.get<string>(`/order/${orderId}/cases`, { ...orderTextResponse, signal });
    const data = decodeCaseList<OrderCaseDetail>(raw);
    if (data.some(detail => detail.orderCase?.orderId != null && detail.orderCase.orderId !== orderId)) {
      throw new OrderCasePartyConflict("Некорректный ответ истории обращений заказа");
    }
    return data;
  },
};
