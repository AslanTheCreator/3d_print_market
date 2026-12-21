import { authClient } from "@/shared/api";
import { orderTextResponse } from "./orderTextResponse";

export async function postCustomerCancellation(orderId: number, kind: "direct" | "request", reason: string, signal: AbortSignal, cancelPromoGroup = false) {
  const comment = reason.trim();
  if (!Number.isSafeInteger(orderId) || orderId <= 0 || !comment || (kind !== "direct" && kind !== "request") || (cancelPromoGroup && kind !== "direct")) throw new Error("Нужны заказ и причина отмены");
  const direct = kind === "direct";
  const suffix = direct ? "CANCELLED" : "cancellation-request?" + new URLSearchParams({ comment });
  const { data, status } = await authClient.post<unknown>(`/order/${orderId}/${suffix}`, direct ? { comment, ...(cancelPromoGroup && { cancelPromoGroup: true }) } : undefined,
    { ...orderTextResponse, replayAfterRefresh: false, signal });
  const token = typeof data === "string" ? /^[ \r\n\t]*([1-9]\d*)[ \r\n\t]*$/.exec(data)?.[1] : undefined;
  const id = Number(token);
  if (status !== 200 || !Number.isSafeInteger(id) || (direct && id !== orderId)) throw new Error("Результат отмены требует сверки");
  return id;
}
