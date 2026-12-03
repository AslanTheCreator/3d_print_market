import { authClient } from "@/shared/api";
import type { OrderCaseDetail, OrderCaseState, OrderCaseSummary, ResolveOrderCaseRequest } from "../model/orderCase";
import { getSafeCaseTelegramUrl } from "../lib/getSafeCaseTelegramUrl";
import { caseWriteConfig, decodeAdminCase, decodeCaseList, readCaseReceipt } from "./orderCaseResponse";
import { orderTextResponse } from "./orderTextResponse";

const root = "/admin/actions/order-cases";
const validateId = (id: number) => { if (!Number.isSafeInteger(id) || id <= 0) throw new Error("Некорректный ID обращения"); };
export const adminOrderCasesApi = {
  async list(state: OrderCaseState, page: number, signal?: AbortSignal): Promise<OrderCaseSummary[]> {
    if (!["OPEN", "RESOLVED"].includes(state) || !Number.isSafeInteger(page) || page < 0 || !Number.isSafeInteger(page * 50)) throw new Error("Некорректная страница обращений");
    const { data } = await authClient.get<string>(root, { ...orderTextResponse, params: { state, limit: 50, offset: page * 50 }, signal });
    return decodeCaseList<OrderCaseSummary>(data);
  },
  async detail(caseId: number, signal?: AbortSignal): Promise<OrderCaseDetail> {
    validateId(caseId);
    const { data } = await authClient.get<string>(`${root}/${caseId}`, { ...orderTextResponse, signal });
    return decodeAdminCase(data, caseId);
  },
  async telegram(caseId: number, value: string): Promise<number> {
    validateId(caseId);
    const url = getSafeCaseTelegramUrl(value.trim());
    if (!url) throw new Error("Укажите HTTPS-ссылку t.me или telegram.me");
    return readCaseReceipt(await authClient.put(`${root}/${caseId}/telegram-url?${new URLSearchParams({ url })}`, undefined, caseWriteConfig), caseId);
  },
  async resolve(caseId: number, request: ResolveOrderCaseRequest): Promise<number> {
    validateId(caseId);
    if (!["BUYER", "SELLER", "CANCELLED", "REJECTED"].includes(request.outcome) || !request.comment.trim()) throw new Error("Укажите допустимое решение и непустой комментарий");
    return readCaseReceipt(await authClient.post(`${root}/${caseId}/resolve?${new URLSearchParams({ outcome: request.outcome, comment: request.comment.trim() })}`, undefined, caseWriteConfig), caseId);
  },
};
