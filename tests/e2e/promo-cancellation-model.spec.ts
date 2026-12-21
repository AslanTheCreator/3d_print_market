import { expect, test } from "@playwright/test";
import { authClient } from "@/shared/api";
import { QueryClient } from "@tanstack/react-query";
import { createPrivateScope } from "@/shared/lib/query";
import { promoCheckoutId, promoGroupRows, promoGroupMember, promoGroupConfirmed, canRequestPromoCancellation,
  postCustomerCancellation, cancellationReserved, orderCaseWriteBlocked, orderQueryKeys, type ListOrdersDto, type PromoParty } from "@/entities/order";
import { buyerOrderFixture, recordCancellation } from "./helpers/mobileAccount";

const checkoutId = "2a957f1c-ec13-4c35-aaa2-ff758b175e87";
const party: PromoParty = { actor: 1, buyer: 1, seller: 10, role: "customer" };
const order = (id: number, group = checkoutId) => ({
  ...buyerOrderFixture(id, "BOOKED", id), promotion: { code: "FIGURE500", checkoutId: group, originalGoodsAmount: "4500.00", discountAmount: "500.00" },
  paymentProofImageId: null,
});

test("F18 uses checkout identity and party, excludes terminal positions and blocks paid or disputed ones", () => {
  const first = order(1);
  const second = order(2);
  const excluded = order(3);
  recordCancellation(excluded);
  const unrelated = order(4, "00000000-0000-0000-0000-000000000001");
  const rows = [first, second, excluded, unrelated] as unknown as ListOrdersDto[];
  const group = promoGroupRows(rows, 1, checkoutId, party);
  expect(group.map(row => row.orderId)).toEqual([1, 2, 3]);
  expect(group.map(row => promoGroupMember(row, [], "customer").eligible)).toEqual([true, true, false]);
  expect(promoGroupMember(group[2], [], "customer").historical).toBe(true);
  for (const status of ["COMPLETED", "DISPUTED", "ASSEMBLING"] as const) {
    const member = promoGroupMember({ ...group[1], actualStatus: status }, [], "customer");
    expect(member.historical).toBe(false);
    expect(member.eligible).toBe(false);
  }
  expect(promoGroupMember({ ...group[1], paymentProofImageId: 7 }, [], "customer").eligible).toBe(false);
  expect(promoGroupMember({ ...group[1], actualStatus: "DISPUTED" },
    [{ orderCase: { orderId: 2, state: "OPEN", kind: "PAYMENT_APPEAL" } }], "customer").historical).toBe(true);
  expect(promoGroupMember({ ...group[1], promotion: { ...second.promotion, discountAmount: "499.99" } }, [], "customer").eligible).toBe(false);
  expect(promoGroupRows(rows, 1, checkoutId, party)).toHaveLength(3);
  expect(() => promoGroupRows([...rows, { ...group[1], orderId: 8, product: { ...group[1].product, sellerId: 99 } }], 1, checkoutId, party)).toThrow();
  expect(promoCheckoutId({ promotion: { ...first.promotion, checkoutId: null } })).toBeNull();
  expect(canRequestPromoCancellation(group[0], "customer", [])).toBe(true);
  expect(canRequestPromoCancellation({ ...group[0], promotion: undefined }, "customer", [])).toBe(false);
  expect(canRequestPromoCancellation(group[0], "customer", [{ orderCase: { orderId: 1, state: "OPEN" } }])).toBe(false);
});

test("F18 reconciliation requires server cancellation history for every expected row", () => {
  const fixtures = [order(1), order(2)];
  const before = structuredClone(fixtures) as unknown as ListOrdersDto[];
  recordCancellation(fixtures[0]);
  expect(promoGroupConfirmed(before, fixtures as unknown as ListOrdersDto[], party)).toBe(false);
  expect(promoGroupConfirmed(before, [fixtures[0]] as unknown as ListOrdersDto[], party)).toBe(false);
  recordCancellation(fixtures[1]);
  expect(promoGroupConfirmed(before, fixtures as unknown as ListOrdersDto[], party)).toBe(true);
});

test("F18 direct and group payloads are explicit, exact and never replay after refresh", async () => {
  const adapter = authClient.defaults.adapter;
  const bodies: unknown[] = [];
  authClient.defaults.adapter = async config => {
    expect(config.replayAfterRefresh).toBe(false);
    bodies.push(JSON.parse(config.data));
    return { data: "1", status: 200, statusText: "OK", headers: {}, config };
  };
  try {
    const signal = new AbortController().signal;
    await postCustomerCancellation(1, "direct", " причина ", signal);
    await postCustomerCancellation(1, "direct", " причина ", signal, true);
    await expect(postCustomerCancellation(1, "request", "причина", signal, true)).rejects.toThrow();
    expect(bodies).toEqual([{ comment: "причина" }, { comment: "причина", cancelPromoGroup: true }]);
  } finally { authClient.defaults.adapter = adapter; }
});

test("F18 owner and sibling reservations block competing payment and case paths in exactly one private scope", () => {
  const client = new QueryClient();
  const scope = createPrivateScope(1, () => true);
  const other = createPrivateScope(2, () => true);
  try {
    client.setQueryData(scope.key(orderQueryKeys.cancelAttempt(1)), { busy: true, recovery: "unknown", intent: { group: [1, 2] } });
    client.setQueryData(scope.key(orderQueryKeys.cancelAttempt(2)), { groupOwner: 1, recovery: "unknown" });
    for (const id of [1, 2]) {
      expect(cancellationReserved(client, scope, id, { allowAfterCancellation: true })).toBe(true);
      expect(orderCaseWriteBlocked(client, scope, id)).toBe(true);
      expect(cancellationReserved(client, other, id)).toBe(false);
    }
    expect(cancellationReserved(client, scope, 3)).toBe(false);
  } finally { client.clear(); scope.dispose(); other.dispose(); }
});
