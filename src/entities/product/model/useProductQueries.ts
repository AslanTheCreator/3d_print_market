import { accessQueryKey, readWithAccess, useAccessScope, usePrivateScope } from "@/shared/lib/query";
import { parsePositiveSafeInteger } from "@/shared/lib";
import { getProductDetailFailure } from "../lib/productDetailFailure";
import { hashKey, useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { productApi } from "../api/productApi";
import { productKeys } from "./queryKeys";
import type { Product, ProductDetail } from "./types";
import type { ProductFilter, SortBy } from "./productRequest";
import { useInfiniteProducts } from "./useInfiniteProducts";

interface ProductByIdOptions {
  initialProduct?: ProductDetail;
  initialDataUpdatedAt?: number;
  staleTime?: number;
  enabled?: boolean;
}

interface ProductsInfiniteOptions {
  sessionKey?: number | null;
  restartOnCriteriaChange?: boolean;
  initialProducts?: Product[];
  initialDataUpdatedAt?: number;
  staleTime?: number;
  enabled?: boolean;
}

interface ProductNameSuggestionsOptions {
  enabled?: boolean;
  staleTime?: number;
}

export const useProductById = (id?: string, options?: ProductByIdOptions) => {
  const productId = parsePositiveSafeInteger(id);

  return useQuery<ProductDetail>({
    queryKey: productKeys.detail(productId ?? 0),
    queryFn: ({ signal }) => {
      if (productId === null) throw new Error("Некорректный ID товара");
      return productApi.getProductById(productId, { signal });
    },
    enabled: (options?.enabled ?? true) && productId !== null,
    initialData: options?.initialProduct,
    initialDataUpdatedAt: options?.initialDataUpdatedAt,
    staleTime: options?.staleTime ?? 5 * 60 * 1000,
    retry: (failureCount, error) => {
      const failure = getProductDetailFailure(error);
      return productId !== null && failureCount < 2 && (failure === "network" || failure === "unavailable");
    },
  });
};

export const useProductForEdit = (id?: string, ownerId?: number) => {
  const productId = parsePositiveSafeInteger(id);
  const scope = usePrivateScope();

  return useQuery<ProductDetail>({
    queryKey: scope.key([...productKeys.edit(productId ?? 0), ownerId ?? null]),
    queryFn: ({ signal }) => {
      if (productId === null || ownerId === undefined || !scope.isCurrent()) {
        throw new Error("Контекст редактирования недоступен");
      }
      return readWithAccess(scope, signal, (_, requestSignal) =>
        productApi.getProductById(productId, { editOwnerId: ownerId, signal: requestSignal }));
    },
    enabled: scope.ready && scope.id !== null && productId !== null && ownerId !== undefined,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: (count, error) => {
      const failure = getProductDetailFailure(error);
      return count < 2 && (failure === "network" || failure === "unavailable");
    },
  });
};

export const useProductNameSuggestions = (
  name: string,
  options?: ProductNameSuggestionsOptions,
) => {
  const normalizedName = name.trim();
  const scope = useAccessScope();

  const query = useQuery<string[]>({
    queryKey: accessQueryKey(scope, productKeys.nameSuggestions(normalizedName)),
    queryFn: ({ signal }) => readWithAccess(scope, signal, (authenticated, requestSignal) =>
      productApi.findProductNames(normalizedName, authenticated, requestSignal)),
    enabled: scope.ready && (options?.enabled ?? true) && normalizedName.length >= 2,
    staleTime: scope.id === null ? options?.staleTime ?? 5 * 60 * 1000 : 0,
    gcTime: scope.id === null ? undefined : 0,
    refetchOnWindowFocus: scope.id !== null,
    retry: false,
  });
  return { ...query, data: query.isSuccess && !query.isFetching && scope.ready ? query.data : undefined };
};

export const useProductsInfinite = (
  size: number,
  filters?: ProductFilter,
  sortBy?: SortBy,
  options?: ProductsInfiniteOptions,
) => {
  const scope = useAccessScope();
  const sessionKey = scope.id === null ? null : options?.sessionKey ?? scope.id;
  const catalogId = useId();
  const criteria = options?.restartOnCriteriaChange
    ? hashKey([size, filters, sortBy ?? "DATE_DESC"])
    : null;
  const [traversal, setTraversal] = useState({ criteria, revision: 0 });
  let revision = traversal.revision;
  if (traversal.criteria !== criteria) {
    revision++;
    setTraversal({ criteria, revision });
  }

  const catalogKey = productKeys.catalog(sessionKey);
  // A new traversal must not restore the pages or SSR seed of an earlier one.
  const queryKey = revision === 0 ? catalogKey : [...catalogKey, { catalogId, revision }];

  return useInfiniteProducts({
    size,
    filters,
    sortBy,
    fetchFunction: (params, signal) => sessionKey === null
      ? productApi.getProducts(params, false, signal)
      : readWithAccess(scope, signal, (authenticated, requestSignal) => {
        if (!authenticated) throw new Error("Контекст каталога изменился");
        return productApi.getProducts(params, authenticated, requestSignal);
      }),
    queryKey,
    initialData:
      revision === 0 && sessionKey === null && options?.initialProducts !== undefined
        ? {
            pages: [options.initialProducts],
            pageParams: [null],
          }
        : undefined,
    initialDataUpdatedAt: options?.initialDataUpdatedAt,
    staleTime: options?.staleTime,
    enabled: (options?.enabled ?? true) && (sessionKey === null || scope.isCurrent()),
  });
};

export const USER_PRODUCTS_PAGE_SIZE = 100;

export const useUserProductsInfinite = (
  size: number,
  filters?: ProductFilter,
  sortBy?: SortBy,
  options?: { enabled?: boolean },
) => {
  const scope = usePrivateScope();
  return useInfiniteProducts({
    size,
    filters,
    sortBy,
    fetchFunction: productApi.getUserProducts,
    refetchOnWindowFocus: true,
    enabled: scope.id !== null && (options?.enabled ?? true),
    queryKey: scope.key(productKeys.userLists()),
  });
};
