import type { ListOrdersModel } from "../model/types";
import type { OrderCaseDetail } from "../model/orderCase";

// Java legacy отдаёт московское время с точностью до секунды. ISO требует явного смещения.
export function orderHistoryTimestamp(value: string | null | undefined) {
  if (typeof value !== "string") return null;
  const local = /^(\d{2})\.(\d{2})\.(\d{4}) (\d{2}:\d{2}:\d{2})$/.exec(value);
  const iso = local ? `${local[3]}-${local[2]}-${local[1]}T${local[4]}+03:00` : value;
  const parts = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/.exec(iso);
  if (!parts) return null;
  const wall = `${parts[1]}T${parts[2]}`;
  const calendar = Date.parse(wall + "Z");
  const instant = Date.parse(wall + parts[4]);
  if (!Number.isFinite(calendar) || !Number.isFinite(instant) || new Date(calendar).toISOString().slice(0, 19) !== wall) return null;
  return BigInt(instant) * BigInt(1000000) + BigInt((parts[3] ?? "").padEnd(9, "0"));
}

type StatusSnapshot = Pick<ListOrdersModel, "actualStatus"> & {
  histories?: readonly Pick<ListOrdersModel["histories"][number], "status" | "changedAt">[];
};

export function cancellationHistoryAgrees(order: StatusSnapshot, cases: readonly OrderCaseDetail[] = []) {
  const events = new Map<bigint, Set<string>>();
  let latest: bigint | undefined;
  let cancelled: bigint | undefined;
  for (const entry of order.histories ?? []) {
    const time = orderHistoryTimestamp(entry?.changedAt);
    if (time === null || !entry.status) return false;
    const statuses = events.get(time) ?? new Set<string>();
    statuses.add(entry.status);
    events.set(time, statuses);
    if (latest === undefined || time > latest) latest = time;
    if (entry.status === "CANCELLED" && (cancelled === undefined || time > cancelled)) cancelled = time;
  }
  if (latest === undefined || cancelled === undefined || events.get(latest)?.size !== 1 || !events.get(latest)?.has(order.actualStatus)) return false;
  if (order.actualStatus === "CANCELLED") return true;
  return order.actualStatus === "DISPUTED" && cancelled < latest && events.get(cancelled)?.size === 1 &&
    cases.some(({ orderCase }) => orderCase?.kind === "PAYMENT_APPEAL" && orderCase.state === "OPEN");
}
