import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { connectDev } from "./backend.mjs";
import { decodeOrderTermsEvents } from "../../src/entities/order/lib/orderTermsHistory";
import { getOrderCaseImageGroups } from "../../src/entities/order/lib/orderCaseImages";
import { latestReturn } from "../../src/features/order-payment/model/paymentEvidence";

test("C01-A real returned evidence, replacement and cancellation request", async () => {
  const dev = await connectDev({ requireCheckout: true });
  const productId = await dev.product("PURCHASABLE", { price: 100, categoryIds: [32], originality: "ORIGINAL" });
  const items = [{ productId, count: 1 }];
  const preview = dev.success(await dev.request("buyer", "/order/promo/preview", { items }));
  const ids = dev.success(await dev.request("buyer", "/order/BOOKED", [{
    ...items[0], deliveryCarrier: "YANDEX", deliveryAddress: `Synthetic pickup ${dev.marker}`, comment: dev.marker,
  }], "POST", undefined, { "X-Checkout-Quote": preview.quote, "Idempotency-Key": randomUUID() }));
  expect(ids).toHaveLength(1);
  const id = ids[0];
  dev.manifest.orders.push(id);
  await dev.save();
  const booked = await dev.readOrder(id);
  dev.success(await dev.request("seller", `/order/${id}/delivery`, {
    expectedVersion: booked.termsVersion, carrier: booked.deliveryCarrier, address: booked.deliveryAddress, deliveryAmount: "0.00", reason: dev.marker,
  }, "PUT"));
  await dev.transition(id, "AWAITING_PREPAYMENT", "seller", {}, "AWAITING_PAYMENT");
  const first = await dev.upload(id);
  const submit = async (imageId: number) => {
    const before = await dev.readOrder(id);
    dev.success(await dev.request("buyer", `/order/${id}/payments/full`, { expectedVersion: before.termsVersion, imageId }));
    return dev.readOrder(id, "seller");
  };
  const pending = await submit(first);
  expect(pending.actualStatus).toBe("AWAITING_PAYMENT_APPROVAL");
  const reason = "Synthetic unreadable evidence";
  dev.success(await dev.request("seller", `/order/${id}/payments/review/return`, { expectedVersion: pending.termsVersion, reason }));
  const returned = await dev.readOrder(id);
  expect(returned.actualStatus).toBe("AWAITING_PAYMENT");
  const returnEvents = decodeOrderTermsEvents(JSON.stringify(dev.success(await dev.request("buyer", `/order/${id}/terms-history`))));
  expect(latestReturn(returnEvents, returned, "full", dev.profiles.buyer.id)).toEqual(expect.objectContaining({ imageId: first, reason }));
  await dev.save();
  const second = await dev.upload(id);
  expect(second).not.toBe(first);
  const replacement = await submit(second);
  dev.success(await dev.request("seller", `/order/${id}/payments/review/approve`, { expectedVersion: replacement.termsVersion }));
  const assembled = await dev.readOrder(id);
  expect(assembled.actualStatus).toBe("ASSEMBLING");
  const open = await dev.open(id, "CANCELLATION_REQUEST");
  for (const role of ["buyer", "seller"] as const) {
    const row = await dev.readOrder(id, role);
    const cases = await dev.cases(id, role);
    const response = dev.success(await dev.request(role, `/order/${id}/terms-history`));
    const events = decodeOrderTermsEvents(JSON.stringify(response));
    const groups = getOrderCaseImageGroups(row, cases, events);
    expect(row.actualStatus).toBe("ASSEMBLING");
    expect(cases.some((entry: typeof open) => entry.orderCase.id === open.orderCase.id && entry.orderCase.state === "OPEN")).toBe(true);
    expect(groups.proofIds).toEqual(expect.arrayContaining([first, second]));
    expect(groups.orderImageIds).not.toContain(first);
    expect(groups.proofEvents).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "PAYMENT_RETURNED", imageId: first, reason }),
      expect.objectContaining({ kind: "PAYMENT_APPROVED", imageId: second }),
    ]));
    expect(latestReturn(events, row, "full", dev.profiles.buyer.id)).toBeUndefined();
    dev.manifest.checks.push({ role, listKeys: Object.keys(row).sort(), status: row.actualStatus, caseId: open.orderCase.id,
      proofIds: groups.proofIds, paymentEvents: groups.proofEvents.map(event => ({ id: event.id, kind: event.kind, expectedVersion: event.expectedVersion })) });
  }
  await dev.save();
  // v1.43: продавец данного синтетического заказа — обычный участник, не агент.
  const adminHistory = await dev.request("admin", `/admin/actions/agents/${dev.profiles.seller.id}/orders/${id}/terms-history`);
  const participantHistory = await dev.request("admin", `/order/${id}/terms-history`);
  await dev.save();
  expect([adminHistory.status, adminHistory.data?.code]).toEqual([404, "PARTICIPANT_NOT_FOUND"]);
  expect([participantHistory.status, participantHistory.data?.code]).toEqual([403, "ACCESS_DENIED"]);
  const shipment = await dev.request("seller", `/order/${id}/ON_THE_WAY?deliveryUrl=https%3A%2F%2Fexample.invalid%2Fc01&comment=C01`, undefined, "POST");
  await dev.save();
  expect([shipment.status, shipment.data?.code]).toEqual([409, "ORDER_CASE_ALREADY_OPEN"]);
  expect((await dev.readOrder(id)).actualStatus).toBe("ASSEMBLING");
  await dev.resolve(open.orderCase.id, "REJECTED", "ASSEMBLING", id);
  await dev.save();
});
