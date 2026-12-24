import type { OrderCaseDetail } from "../model/orderCase";

export interface OrderCaseParty {
  orderId: number;
  buyerId?: number;
  sellerId: number;
}

export function caseMatchesParty(detail: OrderCaseDetail, party: OrderCaseParty) {
  return (detail.orderCase?.orderId == null || detail.orderCase.orderId === party.orderId) &&
    (detail.buyerId == null || detail.buyerId === party.buyerId) &&
    (detail.sellerId == null || detail.sellerId === party.sellerId);
}

export class OrderCasePartyConflict extends Error {
  constructor(message = "Участники или номер заказа в обращении требуют сверки.") { super(message); }
}
