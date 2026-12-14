"use client";

import { useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { cartKeys } from "@/entities/cart";
import { orderQueryKeys } from "@/entities/order";
import { productKeys } from "@/entities/product";
import { usePrivateScope } from "@/shared/lib/query";

export function useOrderCreateSideEffects() {
  const scope = usePrivateScope();
  const client = useQueryClient();
  return useCallback(async (products: readonly number[], isCurrent: () => boolean, includeCart = true) => {
    if (!isCurrent()) return;
    const keys = [
      ...(includeCart ? [scope.key(cartKeys.all)] : []),
      scope.key(orderQueryKeys.customerOrders()), productKeys.lists(),
      ...products.flatMap(id => [
        scope.key(orderQueryKeys.orderData(id)), scope.key(productKeys.detail(id)),
        productKeys.detail(id), productKeys.detail(String(id)),
      ]),
    ];
    await Promise.allSettled(keys.map(queryKey => client.cancelQueries({ queryKey })));
    if (!isCurrent()) return;
    await Promise.allSettled(keys.map(queryKey => client.invalidateQueries({ queryKey })));
  }, [scope, client]);
}
