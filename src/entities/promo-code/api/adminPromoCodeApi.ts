import { authClient } from "@/shared/api";
import { promoCurrencies, promoStatuses, type CreatePromoCode, type PromoCode, type PromoCodePage } from "../model/promoCode";

const url = "/admin/promocodes";

function readPromo(data: PromoCode, id?: number) {
  if (!data || !Number.isSafeInteger(data.id) || data.id <= 0 || (id !== undefined && data.id !== id)
    || !Number.isSafeInteger(data.sellerId) || data.sellerId <= 0 || typeof data.code !== "string"
    || !promoCurrencies.includes(data.currency) || !promoStatuses.includes(data.status) || typeof data.enabled !== "boolean"
    || typeof data.minGoodsAmount !== "string" || typeof data.discountAmount !== "string"
    || typeof data.expiresAt !== "string" || !Number.isFinite(Date.parse(data.expiresAt))) {
    throw new Error("Некорректные данные промокода");
  }
  return data;
}

export const adminPromoCodeApi = {
  async list(params: PromoCodePage, signal: AbortSignal) {
    const { data } = await authClient.get<PromoCode[]>(url, { params, signal });
    if (!Array.isArray(data)) throw new Error("Некорректный список промокодов");
    return data.map((row) => readPromo(row));
  },
  async detail(id: number, signal: AbortSignal) {
    const { data } = await authClient.get<PromoCode>(`${url}/${id}`, { signal });
    return readPromo(data, id);
  },
  async create(input: CreatePromoCode, signal: AbortSignal) {
    const { data, status } = await authClient.post<PromoCode>(url, input, { signal, replayAfterRefresh: false });
    if (status !== 201) throw new Error("Создание промокода не подтверждено");
    return readPromo(data);
  },
  async setEnabled(id: number, enabled: boolean, signal: AbortSignal) {
    const { data, status } = await authClient.patch<PromoCode>(`${url}/${id}/status`, { enabled }, { signal, replayAfterRefresh: false });
    if (status !== 200) throw new Error("Изменение статуса не подтверждено");
    return readPromo(data, id);
  },
  async remove(id: number, signal: AbortSignal) {
    const { status } = await authClient.delete(`${url}/${id}`, { signal, replayAfterRefresh: false });
    if (status !== 204) throw new Error("Удаление промокода не подтверждено");
  },
};
