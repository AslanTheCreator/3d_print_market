import type { QueryClient } from "@tanstack/react-query";
import { cartKeys } from "@/entities/cart";
import { orderQueryKeys, type BookingObservation } from "@/entities/order";
import { productKeys } from "@/entities/product";
import type { PrivateScope } from "@/shared/lib/query";

export function bindBookingStockLifecycle(client: QueryClient, scope: PrivateScope) {
  const refreshed = new Set<string>();
  const pendingProducts = new Set<number>();
  let queued = false;
  let active = true;
  const flush = async () => {
    queued = false;
    const ids = [...pendingProducts];
    pendingProducts.clear();
    if (!active || !scope.isCurrent()) return;
    const keys = [productKeys.catalog(scope.id), productKeys.catalog(null), scope.key(productKeys.userLists()),
      scope.key(cartKeys.all), ...ids.flatMap(id => [productKeys.detail(id), productKeys.detail(String(id)),
        scope.key(productKeys.detail(id)), scope.key(orderQueryKeys.orderData(id))])];
    await Promise.allSettled(keys.map(queryKey => client.cancelQueries({ queryKey })));
    if (active && scope.isCurrent()) await Promise.allSettled(keys.map(queryKey => client.invalidateQueries({ queryKey })));
  };
  const unsubscribe = client.getQueryCache().subscribe(event => {
    const { query } = event;
    const key = query.queryKey;
    if (event.type !== "updated" || event.action.type !== "success" || !scope.isCurrent() ||
      key[0] !== "private" || key[1] !== scope.id || key[2] !== "orderBooking" || refreshed.has(query.queryHash)) return;
    const booking = query.state.data as BookingObservation | undefined;
    if (booking?.status !== "CANCELLED") return;
    refreshed.add(query.queryHash);
    pendingProducts.add(booking.productId);
    if (!queued) {
      queued = true;
      queueMicrotask(() => void flush());
    }
  });
  return () => {
    active = false;
    pendingProducts.clear();
    unsubscribe();
  };
}
