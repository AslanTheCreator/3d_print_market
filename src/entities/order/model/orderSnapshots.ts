import { replaceEqualDeep, type QueryClient, type QueryKey } from "@tanstack/react-query";
import type { PrivateScope } from "@/shared/lib/query";
import { getOrderPaymentBreakdown } from "../lib/orderPaymentBreakdown";
import { orderApi } from "../api/orderApi";
import { orderQueryKeys } from "./queryKeys";
import { hasTermsVersion } from "./orderTerms";
import type { ListOrdersDto } from "./types";

export type ReviewedOrder = Pick<ListOrdersDto, "orderId" | "termsVersion" | "actualStatus" | "paymentProofImageId" | "calculation" | "promotion" | "deliveryCarrier" | "deliveryAddress"> & { sellerId?: number; product: { sellerId: number; id?: number } };
type ParticipantRole = "customer" | "seller";
type ReviewedCalculation = Pick<ReviewedOrder, "actualStatus" | "paymentProofImageId" | "deliveryCarrier" | "deliveryAddress"> & {
  version: number;
  calculation?: string;
  disputeCaseId?: number;
  disputeImage?: number;
  buyerSnapshot?: ReviewedOrder;
  sellerSnapshot?: ReviewedOrder;
};

// Запоминаем только версии, устаревание которых уже подтвердил сервер в этой сессии.
export function changedVersionKey(scope: PrivateScope, orderId: number, agentId?: number) {
  return scope.key(["deliveryChangedVersion", ...(agentId === undefined ? [] : [agentId]), orderId]);
}

export function aboveChangedDeliveryVersion(client: QueryClient, scope: PrivateScope, order: ReviewedOrder) {
  const outdated = client.getQueryData<number>(changedVersionKey(scope, order.orderId));
  const agentVersion = client.getQueryData<number>(changedVersionKey(scope, order.orderId, order.sellerId ?? order.product.sellerId));
  const floor = Math.max(outdated ?? -1, agentVersion ?? -1);
  return floor < 0 || (hasTermsVersion(order.termsVersion) && order.termsVersion > floor);
}

function reviewedKey(scope: PrivateScope, row: ReviewedOrder) {
  return scope.key(["reviewedOrderCalculation", row.sellerId ?? row.product.sellerId, row.orderId]);
}

export function deliveryVersionKeys(scope: PrivateScope, orderId: number, agentId: number) {
  return [changedVersionKey(scope, orderId), changedVersionKey(scope, orderId, agentId),
    scope.key(["reviewedOrderCalculation", agentId, orderId]), scope.key(["customerPaymentVersion", agentId, orderId])];
}

export function reviewedCalculation(client: QueryClient, scope: PrivateScope, row: ReviewedOrder) {
  return client.getQueryData<ReviewedCalculation>(reviewedKey(scope, row));
}

export function agreesWithReviewedOrder(row: ReviewedOrder, known: ReviewedCalculation) {
  if (!hasTermsVersion(row.termsVersion) || row.termsVersion < known.version) return false;
  if (row.termsVersion > known.version) return true;
  if ((row.deliveryCarrier ?? null) !== (known.deliveryCarrier ?? null) ||
      (row.deliveryAddress ?? null) !== (known.deliveryAddress ?? null) ||
      (known.calculation !== undefined && getOrderPaymentBreakdown(row).fingerprint !== known.calculation)) return false;
  if (!known.disputeCaseId) return !row.actualStatus.startsWith("AWAITING_") ||
    (row.actualStatus === known.actualStatus && row.paymentProofImageId === known.paymentProofImageId);
  const terminal = known.actualStatus === "DISPUTED" && (row.actualStatus === "FAILED" || row.actualStatus === "COMPLETED");
  return row.paymentProofImageId === known.paymentProofImageId && (row.actualStatus === known.actualStatus || terminal);
}

export function rememberReviewedCalculation(client: QueryClient, scope: PrivateScope, order: ReviewedOrder, dispute?: { caseId: number; imageId?: number }, role?: ParticipantRole) {
  if (!scope.isCurrent() || !hasTermsVersion(order.termsVersion)) return;
  const previous = reviewedCalculation(client, scope, order);
  if (previous && !agreesWithReviewedOrder(order, previous)) return;
  const breakdown = getOrderPaymentBreakdown(order);
  // Версия без пригодного расчёта задаёт нижнюю границу, сохраняя возможность уточнить её.
  const calculation = breakdown.message === null && breakdown.amounts.goodsAmount !== null &&
    breakdown.amounts.confirmedPaidAmount !== null ? breakdown.fingerprint : undefined;
  const protectedDispute = dispute || previous?.disputeCaseId;
  const key = reviewedKey(scope, order);
  const next: ReviewedCalculation = {
    ...previous, ...(dispute && { disputeCaseId: dispute.caseId,
      disputeImage: dispute.imageId ?? (dispute.caseId === previous?.disputeCaseId ? previous.disputeImage : undefined) }),
    ...((dispute || calculation && protectedDispute && role === "customer") && { buyerSnapshot: order }),
    ...(calculation && protectedDispute && role === "seller" && { sellerSnapshot: order }),
    version: order.termsVersion, calculation, deliveryCarrier: order.deliveryCarrier, deliveryAddress: order.deliveryAddress,
    actualStatus: order.actualStatus, paymentProofImageId: order.paymentProofImageId,
  };
  if (replaceEqualDeep(previous, next) !== previous) {
    client.getQueryCache().build(client, { queryKey: key, gcTime: Infinity });
    client.setQueryData(key, next);
  }
}

function currentRow(client: QueryClient, scope: PrivateScope, row: ReviewedOrder) {
  const known = reviewedCalculation(client, scope, row);
  const floor = client.getQueryData<number>(scope.key(["customerPaymentVersion", row.sellerId ?? row.product.sellerId, row.orderId]));
  return (!known || agreesWithReviewedOrder(row, known)) && (floor === undefined || hasTermsVersion(row.termsVersion) && row.termsVersion >= floor);
}

export function checkDisputeOrderRows<T extends ReviewedOrder>(client: QueryClient, scope: PrivateScope, rows: T[]) {
  if (!scope.isCurrent() || rows.some(row => !currentRow(client, scope, row))) throw new Error("Получена устаревшая версия заказа. Обновите данные.");
  return rows;
}

function olderThan(row: ReviewedOrder, previous?: ReviewedOrder) {
  return previous && hasTermsVersion(previous.termsVersion) && hasTermsVersion(row.termsVersion) &&
    row.termsVersion < previous.termsVersion;
}

export interface BookingObservation {
  status: "BOOKED" | "CANCELLED";
  productId: number;
  version?: number;
}

function bookingKey(scope: PrivateScope, row: ReviewedOrder) {
  return scope.key(orderQueryKeys.bookingObservation(row.product.sellerId, row.orderId));
}

export function isCancelledBooking(client: QueryClient, scope: PrivateScope, row: ReviewedOrder) {
  const known = client.getQueryData<BookingObservation>(bookingKey(scope, row));
  return known?.status === "CANCELLED" && known.productId === row.product.id;
}

// Сохраняем наблюдавшуюся бронь между фильтрами и GC. Серверный CANCELLED необратим в BOOKED.
function observeBooking(client: QueryClient, scope: PrivateScope, row: ReviewedOrder) {
  const key = bookingKey(scope, row);
  const known = client.getQueryData<BookingObservation>(key);
  const productId = row.product.id;
  if (!scope.isCurrent() || !Number.isSafeInteger(productId) || !productId || productId <= 0 ||
      known?.status === "CANCELLED" || (known && known.productId !== productId) ||
      (known?.version !== undefined && (!hasTermsVersion(row.termsVersion) || row.termsVersion < known.version))) return;
  if (row.actualStatus === "BOOKED" || (row.actualStatus === "CANCELLED" && known?.status === "BOOKED")) {
    client.getQueryCache().build(client, { queryKey: key, gcTime: Infinity });
    client.setQueryData<BookingObservation>(key, {
      status: row.actualStatus, productId, version: hasTermsVersion(row.termsVersion) ? row.termsVersion : undefined,
    });
  } else if (known) client.removeQueries({ queryKey: key, exact: true });
}

// Согласование выполняется в момент записи TanStack Query. Возвращаем целую строку той же роли.
export function shareOrderRows(client: QueryClient, scope: PrivateScope, role?: ParticipantRole | boolean) {
  return (previous: unknown, incoming: unknown) => {
    if (!Array.isArray(incoming)) return replaceEqualDeep(previous, incoming);
    const before = new Map<number, ReviewedOrder>((previous as ReviewedOrder[] | undefined)?.map(row => [row.orderId, row]));
    const display = (incoming as ReviewedOrder[]).flatMap(row => {
      const old = before.get(row.orderId);
      if (row.actualStatus === "BOOKED" && isCancelledBooking(client, scope, row)) {
        return old && old.actualStatus !== "BOOKED" && old.product.id === row.product.id &&
          old.product.sellerId === row.product.sellerId ? [old] : [];
      }
      const known = reviewedCalculation(client, scope, row);
      // F05 сохраняет экран устаревших условий со своей заблокированной формой.
      if (!known?.disputeCaseId && known?.actualStatus !== "DISPUTED") return [row];
      let display = row;
      if (!currentRow(client, scope, row) || olderThan(row, old)) {
        const backup = role === "seller" || role === false ? known.sellerSnapshot : role ? known.buyerSnapshot : undefined;
        const saved = old && currentRow(client, scope, old) ? old : backup;
        if (!saved || saved.product.sellerId !== row.product.sellerId || !currentRow(client, scope, saved)) return [];
        display = saved;
      }
      return [aboveChangedDeliveryVersion(client, scope, display) ? display : { ...display, calculation: null }];
    });
    return replaceEqualDeep(previous, display);
  };
}

export function shareLocatedOrder(client: QueryClient, scope: PrivateScope) {
  return (previous: unknown, incoming: unknown) => {
    if (!scope.isCurrent()) throw new Error("Сессия изменилась");
    const row = incoming as ReviewedOrder | null;
    if (row && (!currentRow(client, scope, row) || olderThan(row, previous as ReviewedOrder | undefined) ||
      row.actualStatus === "BOOKED" && isCancelledBooking(client, scope, row))) {
      throw new Error("Получена устаревшая версия заказа. Обновите данные.");
    }
    return replaceEqualDeep(previous, incoming);
  };
}

// queryFn возвращает исходные строки. Для контрольного GET проверяем цель до записи в кэш.
export function validateOrderRead<T extends ReviewedOrder>(client: QueryClient, scope: PrivateScope, key: QueryKey,
  rows: T[], target?: number, cached?: readonly T[]): T[] {
  if (!scope.isCurrent()) throw new Error("Сессия изменилась");
  const previous = client.getQueryData<T[] | T | null>(key);
  const cachedRows = cached ?? (Array.isArray(previous) ? previous : previous && "orderId" in previous ? [previous] : []);
  const before = new Map(cachedRows.map(row => [row.orderId, row]));
  const seen = new Set<number>();
  for (const row of rows) {
    if (!Number.isSafeInteger(row?.orderId) || row.orderId < 1 || !Number.isSafeInteger(row.product?.sellerId) || row.product.sellerId < 1 ||
        seen.has(row.orderId)) throw new Error("Некорректный список заказов");
    seen.add(row.orderId);
    const old = before.get(row.orderId);
    if (old && reviewedCalculation(client, scope, old) && old.product.sellerId !== row.product.sellerId) throw new Error("Продавец заказа изменился");
    if (row.orderId === target && (!currentRow(client, scope, row) || old?.actualStatus === "DISPUTED" && olderThan(row, old) ||
        row.actualStatus === "BOOKED" && isCancelledBooking(client, scope, row))) {
      throw new Error("Получена устаревшая версия заказа. Обновите данные.");
    }
  }
  for (const row of rows) {
    if (currentRow(client, scope, row) && aboveChangedDeliveryVersion(client, scope, row)) observeBooking(client, scope, row);
    const known = reviewedCalculation(client, scope, row);
    if (known && currentRow(client, scope, row)) {
      const last = key.at(-1);
      const role = key[0] === "private" && (last === "customer" || last === "seller") ? last : undefined;
      rememberReviewedCalculation(client, scope, row, undefined, role);
    }
  }
  return rows;
}

export async function readParticipantOrders(client: QueryClient, scope: PrivateScope, role: "seller" | "customer", signal: AbortSignal, target?: number) {
  const seller = role === "seller";
  const rows = seller ? await orderApi.getSellerOrders(signal) : await orderApi.getCustomerOrders(signal);
  signal.throwIfAborted();
  return validateOrderRead(client, scope, scope.key(seller ? orderQueryKeys.sellerOrders() : orderQueryKeys.customerOrders()), rows, target);
}
