import { getOrderPaymentBreakdown } from "./orderPaymentBreakdown";
import type { ListOrdersModel } from "../model/types";
import type { OrderCaseDetail } from "../model/orderCase";

export type CustomerCancellation = "direct" | "request" | "open" | "unavailable" | "reconcile";
type Row = Pick<ListOrdersModel, "orderId" | "actualStatus" | "calculation" | "termsVersion" | "canCancel" | "hasConfirmedPayment">;
const unpaid = ["BOOKED", "AWAITING_PREPAYMENT", "AWAITING_PREPAYMENT_APPROVAL", "AWAITING_PAYMENT", "AWAITING_PAYMENT_APPROVAL"];
const paid = ["AWAITING_PREPAYMENT_APPROVAL", "AWAITING_PAYMENT", "AWAITING_PAYMENT_APPROVAL", "ASSEMBLING", "ON_THE_WAY"];

export function customerCancellation(order: Row, cases?: readonly OrderCaseDetail[]): CustomerCancellation {
  if (cases?.some(({ orderCase: c }) => c?.orderId !== order.orderId || !["OPEN", "RESOLVED"].includes(c.state ?? ""))) return "reconcile";
  if (cases?.some(({ orderCase }) => orderCase?.state === "OPEN")) return "open";
  if (!unpaid.includes(order.actualStatus) && !paid.includes(order.actualStatus)) return "unavailable";
  const { canCancel, hasConfirmedPayment } = order;
  const { amounts, message, freeOrder } = getOrderPaymentBreakdown(order);
  if (!Number.isSafeInteger(order.termsVersion) || (order.termsVersion ?? -1) < 0 || message || typeof canCancel !== "boolean" || typeof hasConfirmedPayment !== "boolean" ||
    amounts.confirmedPaidAmount === null || /[1-9]/.test(amounts.confirmedPaidAmount) !== hasConfirmedPayment) return "reconcile";
  if (canCancel) return !hasConfirmedPayment && (unpaid.includes(order.actualStatus) || (order.actualStatus === "ASSEMBLING" && freeOrder)) ? "direct" : "reconcile";
  if (order.actualStatus === "ASSEMBLING" && freeOrder) return "request";
  if (hasConfirmedPayment && paid.includes(order.actualStatus)) return "request";
  return "unavailable";
}

export function cancellationSnapshot(order: Row) {
  return JSON.stringify([order.actualStatus, order.canCancel, order.hasConfirmedPayment, getOrderPaymentBreakdown(order).fingerprint]);
}
