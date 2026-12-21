export const orderQueryKeys = {
  all: ["orders"] as const,
  termsHistory: (orderId: number) => ["orders", "terms-history", orderId] as const,
  caseHistories: () => [...orderQueryKeys.all, "cases"] as const,
  cases: (orderId: number | null) => [...orderQueryKeys.caseHistories(), orderId] as const,
  orderData: (productId: number) =>
    [...orderQueryKeys.all, "data", productId] as const,
  sellerOrders: () => [...orderQueryKeys.all, "seller"] as const,
  adminReviewAttempt: (agentId: number, orderId: number) => ["adminPaymentReview", agentId, orderId] as const,
  reviewAttempt: (orderId: number) => ["sellerPaymentReview", orderId] as const,
  cancelAttempt: (orderId: number) => ["orderCancel", orderId] as const,
  bookingObservation: (sellerId: number, orderId: number) => ["orderBooking", sellerId, orderId] as const,
  caseEvidence: (orderId: number) => ["orderCaseEvidence", orderId] as const,
  sellerConfirmation: (kind: "order") => ["sellerConfirmation", kind] as const,
  participantTransition: () => ["participantOrderTransition"] as const,
  customerOrders: () => [...orderQueryKeys.all, "customer"] as const,
};
