import { expect, test } from "@playwright/test";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { bindBookingStockLifecycle } from "@/app/providers/bookingStockLifecycle";
import { cartKeys } from "@/entities/cart";
import { competingOrderWrite, customerCancellation, getAvailableOrderCaseKinds, getOrderPaymentBreakdown,
  getOrderProgressSteps, promoCancellationMode, promoGroupMember, orderQueryKeys, type ListOrdersDto } from "@/entities/order";
import { shareOrderRows, validateOrderRead } from "@/entities/order/model/orderSnapshots";
import { decodeOrderTermsEvents } from "@/entities/order/lib/orderTermsHistory";
import { paymentEvidence } from "@/features/order-payment/model/paymentEvidence";
import { caseIdentity, matchesCaseAttempt, type CaseAttempt } from "@/features/admin-order-case-management/model/result";
import { matchCreatedCase, type CreationIntent } from "@/features/order-case-create/model/result";
import { createPrivateScope } from "@/shared/lib/query";
import { productKeys } from "@/entities/product";
import { buyerOrderFixture, recordCancellation } from "./helpers/mobileAccount";
import { orderCalculation } from "./helpers/orderCalculation";
import { adminCaseFixture } from "./helpers/admin";

const free = orderCalculation({ goodsAmount: "0.00", deliveryAmount: "0.00", totalAmount: "0.00",
  confirmedPaidAmount: "0.00", remainingAmount: "0.00" });
const covered = orderCalculation({ goodsAmount: "1000.00", deliveryAmount: "0.00", totalAmount: "1000.00",
  confirmedPaidAmount: "1000.00", remainingAmount: "0.00" });

test("F19 exact financial state, covering payment and delivery independently", () => {
  const read = (calculation: ListOrdersDto["calculation"], termsVersion = 0) => getOrderPaymentBreakdown({ calculation, termsVersion });
  expect(read(free)).toMatchObject({ fullyCovered: true, freeOrder: true });
  expect(read(covered)).toMatchObject({ fullyCovered: true, freeOrder: false });
  expect(read(orderCalculation())).toMatchObject({ fullyCovered: false, freeOrder: false });
  for (const invalid of [null, { ...free, known: false }, { ...free, remainingAmount: null },
    { ...free, confirmedPaidAmount: null }, { ...free, remainingAmount: "0.01" },
    { ...free, deliveryAmount: null, totalAmount: null, remainingAmount: null },
    { ...free, deliveryAmount: "10.00", totalAmount: "10.00", remainingAmount: "10.00" }]) {
    expect(read(invalid)).toMatchObject({ fullyCovered: false, freeOrder: false });
  }
  expect(read(free, -1).freeOrder).toBe(false);
  expect(read(free).prepaymentSubmitBlock).toBeTruthy();
  expect(read(covered).paymentBlock).toBeTruthy();
});

test("F19 free ASSEMBLING cancellation, requests, disputes, group eligibility and participant rights", () => {
  const row = { ...buyerOrderFixture(1, "BOOKED", 1), actualStatus: "ASSEMBLING", calculation: free,
    paymentProofImageId: null, promotion: { code: "FREE", checkoutId: "2a957f1c-ec13-4c35-aaa2-ff758b175e87",
      originalGoodsAmount: "100.00", discountAmount: "100.00" } } as unknown as ListOrdersDto;
  expect(customerCancellation(row, [])).toBe("direct");
  expect(customerCancellation({ ...row, canCancel: false }, [])).toBe("request");
  expect(promoCancellationMode(row, "seller", [])).toBe("direct");
  for (const role of ["customer", "seller"] as const) {
    const access = { userId: role === "customer" ? 1 : 10, role, inOwnList: true };
    expect(getAvailableOrderCaseKinds(row, [], access)).toEqual(["CANCELLATION_REQUEST", "DISPUTE"]);
    expect(getAvailableOrderCaseKinds({ ...row, actualStatus: "ON_THE_WAY" }, [], access)).toEqual(["DISPUTE"]);
    expect(getAvailableOrderCaseKinds({ ...row, calculation: covered, hasConfirmedPayment: true }, [], access)).toEqual([]);
    expect(getAvailableOrderCaseKinds(row, [], { ...access, inOwnList: false })).toEqual([]);
    const open = [{ orderCase: { id: 2, orderId: 1, state: "OPEN" as const, kind: "DISPUTE" as const } }];
    expect(getAvailableOrderCaseKinds(row, open, access)).toEqual([]);
    expect(promoGroupMember(row, [], role).eligible).toBe(true);
    expect(promoGroupMember(row, open, role).eligible).toBe(false);
  }
  expect(getOrderProgressSteps(true, row).map(step => step.key)).toEqual(["BOOKED", "ASSEMBLING", "ON_THE_WAY", "COMPLETED"]);
  const prepaid = { ...row, calculation: covered, histories: [
    { status: "AWAITING_PREPAYMENT_APPROVAL" as const, comment: "", changedAt: "2026-07-01T10:00:00Z" },
    { status: "AWAITING_PAYMENT" as const, comment: "", changedAt: "2026-07-01T11:00:00Z" },
  ] };
  expect(getOrderProgressSteps(true, prepaid).map(step => step.key)).toEqual([
    "BOOKED", "AWAITING_PREPAYMENT", "AWAITING_PREPAYMENT_APPROVAL", "ASSEMBLING", "ON_THE_WAY", "COMPLETED",
  ]);
});

test("F19 reconciliation accepts a covered prepayment only with matching financial evidence", () => {
  const events = decodeOrderTermsEvents(JSON.stringify([
    { id: 12, actor_id: 7, kind: "PAYMENT_SUBMITTED", payload: '{"expectedVersion":0,"imageId":44}' },
    { id: 13, actor_id: 89, kind: "PAYMENT_APPROVED", payload: '{"request":{"expectedVersion":1},"imageId":44,"confirmedPaidAmount":"1000.00"}' },
  ]));
  const row = { actualStatus: "ASSEMBLING", termsVersion: 2, paymentProofImageId: 44, calculation: covered } as const;
  expect(paymentEvidence(row, events, "prepayment", 0, 44, 7, 11)).toBe("approved");
  expect(paymentEvidence({ ...row, calculation: orderCalculation() }, events, "prepayment", 0, 44, 7, 11)).toBe(false);
  expect(paymentEvidence({ ...row, calculation: free }, events, "prepayment", 0, 44, 7, 11)).toBe(false);
  const returned = decodeOrderTermsEvents(JSON.stringify([
    { id: 12, actor_id: 7, kind: "PAYMENT_SUBMITTED", payload: '{"expectedVersion":0,"imageId":44}' },
    { id: 13, actor_id: 89, kind: "PAYMENT_RETURNED", payload: '{"request":{"expectedVersion":1,"reason":"Условия обновлены"},"imageId":44,"confirmedPaidAmount":"1000.00"}' },
  ]));
  expect(paymentEvidence(row, returned, "full", 0, 44, 7, 11)).toBe("returned");
  expect(paymentEvidence({ ...row, calculation: orderCalculation() }, returned, "full", 0, 44, 7, 11)).toBe(false);
});

test("F19 rejection of a cancellation request reconciles a covered server transition", () => {
  const intent: CreationIntent = { orderId: 41, actor: 1, kind: "CANCELLATION_REQUEST", comment: "Отмена",
    images: [], previousStatus: "AWAITING_PAYMENT", floor: 0, baselineKnown: true };
  const detail = adminCaseFixture(301, "CANCELLATION_REQUEST", "AWAITING_PAYMENT");
  detail.orderStatus = "ASSEMBLING";
  detail.orderCase = { ...detail.orderCase, id: 301, orderId: 41, openedBy: 1, openingComment: "Отмена",
    state: "RESOLVED", outcome: "REJECTED", resolvedBy: 5, resolutionComment: "Решение", version: 2 };
  const attempt: CaseAttempt = { caseId: 301, kind: "resolve", outcome: "REJECTED", comment: "Решение",
    actor: 5, version: 1, identity: caseIdentity(detail), orderStatus: "AWAITING_PAYMENT",
    status: "unknown", checked: false, synced: false };
  expect(matchesCaseAttempt(detail, attempt)).toBe(true);
  expect(matchesCaseAttempt({ ...detail, orderStatus: "ON_THE_WAY" }, attempt)).toBe(false);
  expect(matchCreatedCase([detail], intent, "ASSEMBLING", 301, true).confirmed).toBe(true);
  expect(matchCreatedCase([detail], intent, "ASSEMBLING", 301, false).confirmed).toBe(false);
});

test("F19 observed booking cancellation invalidates current stock and prevents a stale booking snapshot", async () => {
  const client = new QueryClient();
  const scope = createPrivateScope(1, () => true);
  const other = createPrivateScope(2, () => true);
  const key = scope.key(orderQueryKeys.customerOrders());
  const booked = buyerOrderFixture(41, "BOOKED", 1) as unknown as ListOrdersDto;
  client.setQueryData(scope.key(cartKeys.all), []);
  client.setQueryData(other.key(cartKeys.all), []);
  const unbind = bindBookingStockLifecycle(client, scope);
  try {
    validateOrderRead(client, scope, key, [booked], 41);
    expect(client.getQueryState(scope.key(cartKeys.all))?.isInvalidated).toBe(false);
    const cancelled = structuredClone(booked);
    recordCancellation(cancelled as unknown as ReturnType<typeof buyerOrderFixture>);
    validateOrderRead(client, scope, key, [cancelled], 41);
    await expect.poll(() => client.getQueryState(scope.key(cartKeys.all))?.isInvalidated).toBe(true);
    expect(client.getQueryState(other.key(cartKeys.all))?.isInvalidated).toBe(false);
    expect(() => validateOrderRead(client, scope, key, [booked], 41)).toThrow();
    expect(shareOrderRows(client, scope, "customer")([cancelled], [booked])).toEqual([cancelled]);
    scope.dispose();
    expect(() => validateOrderRead(client, scope, key, [cancelled], 41)).toThrow("Сессия изменилась");
    expect(validateOrderRead(client, other, other.key(orderQueryKeys.customerOrders()), [booked], 41)).toEqual([booked]);
  } finally { unbind(); client.clear(); scope.dispose(); other.dispose(); }
});

test("F19 multiple observed expired bookings in one read refresh the active cart only once", async () => {
  const client = new QueryClient();
  const scope = createPrivateScope(1, () => true);
  const key = scope.key(orderQueryKeys.customerOrders());
  const booked = [41, 42].map(id => buyerOrderFixture(id, "BOOKED", 1) as unknown as ListOrdersDto);
  booked[1].product.id = booked[0].product.id;
  const cartKey = scope.key(cartKeys.all);
  const detailKey = productKeys.detail(booked[0].product.id);
  let reads = 0, detailReads = 0;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  client.setQueryData(cartKey, []);
  client.setQueryData(detailKey, {});
  const observer = new QueryObserver(client, { queryKey: cartKey, staleTime: Infinity,
    queryFn: async () => { reads++; await gate; return []; } });
  const detail = new QueryObserver(client, { queryKey: detailKey, staleTime: Infinity,
    queryFn: async () => { detailReads++; await gate; return {}; } });
  const stop = observer.subscribe(() => {});
  const stopDetail = detail.subscribe(() => {});
  const unbind = bindBookingStockLifecycle(client, scope);
  try {
    validateOrderRead(client, scope, key, booked);
    const cancelled = structuredClone(booked);
    for (const row of cancelled) recordCancellation(row as unknown as ReturnType<typeof buyerOrderFixture>);
    validateOrderRead(client, scope, key, cancelled);
    await expect.poll(() => reads).toBeGreaterThan(0);
    await expect.poll(() => detailReads).toBeGreaterThan(0);
    release();
    await expect.poll(() => observer.getCurrentResult().fetchStatus).toBe("idle");
    expect(reads).toBe(1);
    expect(detailReads).toBe(1);
    validateOrderRead(client, scope, key, cancelled);
    await Promise.resolve();
    expect(reads).toBe(1);
    expect(detailReads).toBe(1);
  } finally { release(); stop(); stopDetail(); unbind(); client.clear(); scope.dispose(); }
});

test("F19 queued stock refresh cannot affect a new session", async () => {
  const client = new QueryClient();
  const scope = createPrivateScope(1, () => true);
  const other = createPrivateScope(2, () => true);
  const key = scope.key(orderQueryKeys.customerOrders());
  const booked = buyerOrderFixture(41, "BOOKED", 1) as unknown as ListOrdersDto;
  const publicDetail = productKeys.detail(booked.product.id);
  client.setQueryData(publicDetail, {});
  client.setQueryData(other.key(cartKeys.all), []);
  const unbind = bindBookingStockLifecycle(client, scope);
  try {
    validateOrderRead(client, scope, key, [booked]);
    recordCancellation(booked as unknown as ReturnType<typeof buyerOrderFixture>);
    validateOrderRead(client, scope, key, [booked]);
    scope.dispose();
    await Promise.resolve();
    await Promise.resolve();
    expect(client.getQueryState(publicDetail)?.isInvalidated).toBe(false);
    expect(client.getQueryState(other.key(cartKeys.all))?.isInvalidated).toBe(false);
  } finally { unbind(); client.clear(); scope.dispose(); other.dispose(); }
});

test("F19 pending shipment or receipt reserves only the same order and session", async () => {
  const client = new QueryClient();
  const scope = createPrivateScope(1, () => true);
  const other = createPrivateScope(2, () => true);
  let complete!: () => void;
  const gate = new Promise<void>(resolve => { complete = resolve; });
  const mutation = client.getMutationCache().build(client, {
    mutationKey: scope.key(orderQueryKeys.participantTransition()), mutationFn: async (_: { orderId: number }) => gate,
  });
  const task = mutation.execute({ orderId: 41 });
  try {
    await expect.poll(() => competingOrderWrite(client, scope, 41, 10, 1)).toBe(true);
    expect(competingOrderWrite(client, scope, 42, 10, 1)).toBe(false);
    expect(competingOrderWrite(client, other, 41, 10, 1)).toBe(false);
  } finally { complete(); await task; client.clear(); scope.dispose(); other.dispose(); }
});
