import { useEffect, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useProductById } from "./useProductQueries";
import { productKeys } from "./queryKeys";
import { productApi } from "../api/productApi";
import { getProductDetailFailure, type ProductDetailFailure } from "../lib/productDetailFailure";
import { getImageUrl, parsePositiveSafeInteger } from "@/shared/lib";
import { useAccessScope } from "@/shared/lib/query";
import type { ProductDetail } from "./types";
import type { ImageGalleryImage } from "@/shared/ui/image-gallery";

interface UseProductDetailsOptions {
  productId: string;
  initialProduct?: ProductDetail;
  initialDataUpdatedAt?: number;
  initialFailure?: ProductDetailFailure;
  authReady: boolean;
}

export const useProductDetails = ({
  productId,
  initialProduct,
  initialDataUpdatedAt,
  initialFailure,
  authReady,
}: UseProductDetailsOptions) => {
  const id = parsePositiveSafeInteger(productId);
  const queryClient = useQueryClient();
  const scope = useAccessScope();

  useEffect(() => {
    if (id !== null && initialProduct && initialDataUpdatedAt !== undefined &&
      initialDataUpdatedAt > (queryClient.getQueryState(productKeys.detail(id))?.dataUpdatedAt ?? 0)) {
      queryClient.setQueryData(productKeys.detail(id), initialProduct, { updatedAt: initialDataUpdatedAt });
    }
  }, [id, initialProduct, initialDataUpdatedAt, queryClient]);

  const publicQuery = useProductById(productId, {
    initialProduct,
    initialDataUpdatedAt,
    enabled: !initialFailure,
  });
  const publicFailure = initialFailure ?? (publicQuery.isError ? getProductDetailFailure(publicQuery.error) : undefined);
  const needsSession = publicFailure === "restricted" || publicFailure === "unauthorized";
  const useSession = needsSession && authReady && scope.id !== null && scope.isCurrent();

  const privateQuery = useQuery({
    queryKey: scope.key(productKeys.detail(id ?? 0)),
    queryFn: async ({ signal }) => {
      if (id === null || !scope.isCurrent()) throw new Error("Сессия завершена");
      const requestSignal = AbortSignal.any([signal, scope.signal]);
      const product = await productApi.getProductById(id, { authenticated: true, signal: requestSignal });
      requestSignal.throwIfAborted();
      if (!scope.isCurrent()) throw new Error("Сессия завершена");
      return product;
    },
    enabled: useSession && id !== null,
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: true,
  });

  const query = useSession ? privateQuery : publicQuery;
  const failure = useSession
    ? privateQuery.isFetchedAfterMount && privateQuery.isError
      ? getProductDetailFailure(privateQuery.error)
      : undefined
    : publicFailure;
  const productCard = useSession
    ? privateQuery.isFetchedAfterMount && privateQuery.isSuccess && privateQuery.fetchStatus === "idle"
      ? privateQuery.data : undefined
    : publicFailure ? undefined : publicQuery.data;

  const allImages = useMemo<ImageGalleryImage[]>(() => {
    return (
      productCard?.image
        .flatMap((image) => {
          const previewSrc = getImageUrl(image, "medium");

          if (!previewSrc) {
            return [];
          }

          const galleryImage: ImageGalleryImage = {
            previewSrc,
            unoptimized: useSession,
          };
          const thumbnailSrc = getImageUrl(image, "thumbnail");
          const originalSrc = getImageUrl(image, "original");

          if (thumbnailSrc) {
            galleryImage.thumbnailSrc = thumbnailSrc;
          }

          if (originalSrc) {
            galleryImage.originalSrc = originalSrc;
          }

          return [galleryImage];
        })
        ?? []
    );
  }, [productCard?.image, useSession]);

  return {
    productCard,
    allImages,
    galleryAccessRevision: useSession && productCard
      ? queryClient.getQueryState(scope.key(productKeys.detail(id ?? 0)))?.dataUpdateCount
      : undefined,
    failure,
    isLoading: (needsSession && !authReady) || (!failure && !productCard),
    refetch: query.refetch,
    isFetching: query.isFetching,
    retryOnServer: !!initialFailure && !useSession,
  };
};
