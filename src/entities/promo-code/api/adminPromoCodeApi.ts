import { authClient } from "@/shared/api";
import { matchesPromoCreation, promoCurrencies, promoStatuses, type CreatePromoCode, type PromoCode, type PromoCodePage } from "../model/promoCode";

const url = "/admin/promocodes";

// The auth/error interceptors still receive the ordinary error DTO.
const exactJson = {
  responseType: "text" as const,
  transformResponse: (raw: unknown, _headers: unknown, status?: number) => {
    if (typeof raw !== "string" || status === undefined || status < 400) return raw;
    try {
      return JSON.parse(raw);
    } catch {
      return raw;
    }
  },
};

function skipWhitespace(raw: string, index: number) {
  while (index < raw.length && " \t\r\n".includes(raw[index])) index++;
  return index;
}

function parsePromoResponse<T>(raw: unknown): T {
  if (typeof raw !== "string") throw new Error("Некорректные данные промокода");
  // Native JSON.parse validates the grammar and decodes the values. Inspect only
  // the original identifier tokens before using the parsed numbers; this also
  // works in engines without reviver context.source.
  const data = JSON.parse(raw) as T;
  let index = 0;
  while ((index = raw.indexOf('"', index)) !== -1) {
    const start = index++;
    // The JSON is already valid. Skip escaped characters and entire strings.
    while (raw[index] !== '"') index += raw[index] === "\\" ? 2 : 1;
    index++;
    const colon = skipWhitespace(raw, index);
    if (raw[colon] !== ":") continue;
    const key = JSON.parse(raw.slice(start, index));
    if (key !== "id" && key !== "sellerId") continue;

    const valueStart = skipWhitespace(raw, colon + 1);
    let valueEnd = valueStart;
    while (valueEnd < raw.length && !" \t\r\n,}]".includes(raw[valueEnd])) valueEnd++;
    const token = raw.slice(valueStart, valueEnd);
    const id = Number(token);
    if (!Number.isSafeInteger(id) || id <= 0 || token !== String(id)) {
      throw new Error("Некорректные данные промокода");
    }
  }
  return data;
}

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
    const response = await authClient.get<unknown>(url, { params, signal, ...exactJson });
    const data = parsePromoResponse<PromoCode[]>(response.data);
    if (!Array.isArray(data)) throw new Error("Некорректный список промокодов");
    return data.map((row) => readPromo(row));
  },
  async detail(id: number, signal: AbortSignal) {
    const { data } = await authClient.get<unknown>(`${url}/${id}`, { signal, ...exactJson });
    return readPromo(parsePromoResponse<PromoCode>(data), id);
  },
  async create(input: CreatePromoCode, signal: AbortSignal) {
    const { data, status } = await authClient.post<unknown>(url, input, { signal, replayAfterRefresh: false, ...exactJson });
    if (status !== 201) throw new Error("Создание промокода не подтверждено");
    const promo = readPromo(parsePromoResponse<PromoCode>(data));
    if (!matchesPromoCreation(promo, input)) throw new Error("Условия созданного промокода не подтверждены");
    return promo;
  },
  async setEnabled(id: number, enabled: boolean, signal: AbortSignal) {
    const { data, status } = await authClient.patch<unknown>(`${url}/${id}/status`, { enabled }, { signal, replayAfterRefresh: false, ...exactJson });
    if (status !== 200) throw new Error("Изменение статуса не подтверждено");
    return readPromo(parsePromoResponse<PromoCode>(data), id);
  },
  async remove(id: number, signal: AbortSignal) {
    const { status } = await authClient.delete(`${url}/${id}`, { signal, replayAfterRefresh: false });
    if (status !== 204) throw new Error("Удаление промокода не подтверждено");
  },
};
