"use client";

import { useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { cartApi, cartKeys, enqueueCartRefresh } from "@/entities/cart";
import { orderQueryKeys } from "@/entities/order";
import { productKeys } from "@/entities/product";
import { usePrivateScope } from "@/shared/lib/query";

export function useOrderCreateSideEffects() {
  const scope = usePrivateScope();
  const client = useQueryClient();
  const readCart = useCallback((isCurrent: () => boolean) => enqueueCartRefresh(scope.signal, async () => {
    if (!isCurrent()) return;
    const queryKey = scope.key(cartKeys.all);
    try {
      await client.cancelQueries({ queryKey, exact: true });
      if (!isCurrent()) return;
      await client.invalidateQueries({ queryKey, exact: true, refetchType: "none" });
      if (!isCurrent()) return;
      let completedRead = false;
      const items = await client.fetchQuery({
        queryKey,
        queryFn: async ({ signal }) => {
          const result = await cartApi.getCart({ size: 100 }, signal);
          completedRead = true;
          return result;
        },
        staleTime: 0,
        retry: 1,
      });
      if (completedRead && isCurrent()) return items;
    } catch {
      // The confirmed order receipt is independent of this read.
    }
  }), [scope, client]);

  const syncAfterSubmit = useCallback(async (products: readonly number[], isCurrent: () => boolean, includeCart = true) => {
    if (!isCurrent()) return;
    const keys = [
      scope.key(orderQueryKeys.customerOrders()), productKeys.lists(),
      ...products.flatMap(id => [
        scope.key(orderQueryKeys.orderData(id)), scope.key(productKeys.detail(id)),
        productKeys.detail(id), productKeys.detail(String(id)),
      ]),
    ];
    const cart = includeCart ? readCart(isCurrent) : undefined;
    await Promise.allSettled(keys.map(queryKey => client.cancelQueries({ queryKey })));
    if (!isCurrent()) return;
    await Promise.allSettled(keys.map(queryKey => client.invalidateQueries({ queryKey })));
    return await cart;
  }, [scope, client, readCart]);

  return { readCart, syncAfterSubmit };
}
