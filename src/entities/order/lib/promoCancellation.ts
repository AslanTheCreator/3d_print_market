import { cancellationHistoryAgrees } from "./cancellationHistory";
import { cancellationSnapshot, customerCancellation } from "./customerCancellation";
import { getOrderPaymentBreakdown, getOrderPromotion } from "./orderPaymentBreakdown";
import type { OrderCaseDetail } from "../model/orderCase";
import type { ListOrdersDto, ListOrdersModel } from "../model/types";

export type CancellationRole = "customer" | "seller";
export type PromoParty = { actor: number; buyer: number; seller: number; role: CancellationRole };

export function promoCheckoutId(order: Pick<ListOrdersDto, "promotion">) {
  const id = order.promotion?.checkoutId;
  return typeof id === "string" && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id) ? id : null;
}

export function matchesPromoParty(order: ListOrdersDto, party: PromoParty) {
  return party.buyer !== party.seller && order.product.sellerId === party.seller &&
    (party.role === "seller" ? party.actor === party.seller && order.userInfo.id === party.buyer :
      party.actor === party.buyer && order.userInfo.id === party.seller);
}

export function promoCancellationMode(order: ListOrdersDto | ListOrdersModel, role: CancellationRole, cases?: readonly OrderCaseDetail[]) {
  if (role === "customer") return customerCancellation(order, cases);
  if (cases?.some(detail => detail.orderCase?.state !== "RESOLVED")) return "open";
  const calculation = getOrderPaymentBreakdown(order);
  return (order.actualStatus === "BOOKED" || (order.actualStatus === "ASSEMBLING" && calculation.freeOrder)) && !calculation.prepaymentBlock &&
    order.hasConfirmedPayment === false && calculation.amounts.confirmedPaidAmount !== null &&
    !/[1-9]/.test(calculation.amounts.confirmedPaidAmount) ? "direct" : "unavailable";
}

// Узкое исключение F18: после серверного отказа группы участник может обратиться за отменой BOOKED.
export function canRequestPromoCancellation(order: ListOrdersDto | ListOrdersModel, role: CancellationRole, cases: readonly OrderCaseDetail[]) {
  if (role === "customer" && customerCancellation(order, cases) === "request") return true;
  const calculation = getOrderPaymentBreakdown(order);
  if (order.actualStatus === "ASSEMBLING" && calculation.freeOrder && order.hasConfirmedPayment === false &&
    cases.every(detail => detail.orderCase?.orderId === order.orderId && detail.orderCase.state === "RESOLVED")) return true;
  return !!promoCheckoutId(order) && order.actualStatus === "BOOKED" && !calculation.prepaymentBlock &&
    order.hasConfirmedPayment === false && calculation.amounts.confirmedPaidAmount !== null &&
    !/[1-9]/.test(calculation.amounts.confirmedPaidAmount) &&
    cases.every(detail => detail.orderCase?.orderId === order.orderId && detail.orderCase.state === "RESOLVED");
}

export function promoGroupRows(rows: readonly ListOrdersDto[], targetId: number, checkoutId: string, party: PromoParty) {
  const group = rows.filter(row => promoCheckoutId(row) === checkoutId).sort((a, b) => a.orderId - b.orderId);
  if (!group.some(row => row.orderId === targetId) || group.some(row => !matchesPromoParty(row, party))) {
    throw new Error("Состав группы промокода не подтверждён");
  }
  return group;
}

export function promoGroupMember(row: ListOrdersDto, cases: readonly OrderCaseDetail[], role: CancellationRole) {
  const historical = row.actualStatus === "CANCELLED" || row.actualStatus === "FAILED" ||
    (row.actualStatus === "DISPUTED" && cases.some(detail => detail.orderCase?.kind === "PAYMENT_APPEAL" && detail.orderCase.state === "OPEN"));
  const promotion = getOrderPromotion(row);
  const eligible = !historical && promoCancellationMode(row, role, cases) === "direct" &&
    !!promotion && promotion.originalLabel !== null && promotion.discountLabel !== null &&
    row.paymentProofImageId == null && cases.every(detail => detail.orderCase?.state === "RESOLVED");
  return { row, cases, historical, eligible, fingerprint: JSON.stringify([
    row.orderId, row.userInfo.id, row.product.id, row.product.name, row.product.count, row.promotion,
    cancellationSnapshot(row), row.deliveryCarrier, row.deliveryAddress, row.paymentProofImageId,
    [...cases].sort((a, b) => (a.orderCase?.id ?? 0) - (b.orderCase?.id ?? 0)).map(detail => detail.orderCase),
  ]) };
}
export type PromoGroupMember = ReturnType<typeof promoGroupMember>;

export function promoGroupConfirmed(expected: readonly ListOrdersDto[], rows: readonly ListOrdersDto[], party: PromoParty) {
  return expected.length > 1 && expected.every(before => {
    const row = rows.find(item => item.orderId === before.orderId);
    return !!row && matchesPromoParty(row, party) && promoCheckoutId(row) === promoCheckoutId(before) &&
      row.product.id === before.product.id && typeof row.termsVersion === "number" &&
      typeof before.termsVersion === "number" && row.termsVersion >= before.termsVersion &&
      cancellationHistoryAgrees(row);
  });
}
