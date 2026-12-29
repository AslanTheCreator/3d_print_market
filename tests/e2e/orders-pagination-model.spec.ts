import { expect, test } from "@playwright/test";
import type { ListOrdersModel } from "@/entities/order";
import { filterOrdersByStatus, getOrdersFilterCount, getOrdersPage, sortOrders, type OrderListSignal } from "@/widgets/orders/model/dashboardOrders";

const orders = Array.from({ length: 237 }, (_, index) => ({
  orderId: index + 1, actualStatus: index % 3 === 0 ? "COMPLETED" : "BOOKED",
  createdAt: new Date(Date.UTC(2026, 6, 1 + index)).toISOString(),
})) as ListOrdersModel[];

test("counts use the full list and pages preserve the entire sorted result", () => {
  for (const role of ["customer", "seller"] as const) {
    expect(getOrdersFilterCount(orders, "completed", role)).toBe(79);
    expect(getOrdersFilterCount(orders, "active", role)).toBe(158);
    const sorted = sortOrders(filterOrdersByStatus(orders, "all", role), "oldest", role);
    const collected = Array.from({ length: 12 }, (_, index) => getOrdersPage(sorted, index + 1).orders).flat();
    expect(collected.map(order => order.orderId)).toEqual(orders.map(order => order.orderId));
    for (const count of [0, 1, 20, 21, 237]) {
      const source = sorted.slice(0, count);
      const page = getOrdersPage(source, 99);
      expect(page.pageCount).toBe(Math.max(1, Math.ceil(count / 20)));
      expect(page.page).toBe(page.pageCount);
      expect(page.orders.length).toBeLessThanOrEqual(20);
      expect(page.orders.at(-1)).toEqual(source.at(-1));
    }
  }
});

test("passive OPEN is disputed and only concrete recovery or action belongs in attention", () => {
  const rows = orders.slice(1, 4);
  Object.assign(rows[2], { reviewId: null, canLeaveReview: true });
  const idle: OrderListSignal = { openCase: false, recovery: false, pending: false, blocked: false,
    operation: false, caseAction: false };
  const signals = { 2: { ...idle, openCase: true }, 3: { ...idle, recovery: true }, 4: idle };
  expect(filterOrdersByStatus(rows, "disputed", "customer", signals).map(row => row.orderId)).toEqual([2]);
  expect(filterOrdersByStatus(rows, "attention", "customer", signals).map(row => row.orderId)).toEqual([3]);
  expect(sortOrders(rows, "attention", "customer", signals).map(row => row.orderId)).toEqual([3, 2, 4]);
  const withReviewRecovery = { ...signals, 4: { ...idle, recovery: true, operation: true } };
  expect(filterOrdersByStatus(rows, "attention", "customer", withReviewRecovery).map(row => row.orderId)).toEqual([3, 4]);
  expect(sortOrders(rows, "attention", "customer", withReviewRecovery).map(row => row.orderId)).toEqual([4, 3, 2]);
});
