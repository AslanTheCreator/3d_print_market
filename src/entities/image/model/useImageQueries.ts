import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { accessQueryKey, readWithAccess, useAccessScope, usePrivateScope } from "@/shared/lib/query";
import { imageApi } from "../api/imageApi";
import type { ImageMetadata, ImageResponse } from "./types";

const IMAGE_QUERY_KEY = "images";
const IMAGE_METADATA_QUERY_KEY = "imageMetadata";

export const useOrderImagesQuery = (orderId: number, imageIds: readonly number[], admin?: { agentId: number; current: () => boolean }) => {
  const scope = usePrivateScope();
  const ids = [...new Set(imageIds.filter(id => Number.isSafeInteger(id) && id > 0))].sort((a, b) => a - b);
  return useQuery({
    queryKey: scope.key(["orderImages", ...(admin ? ["admin", admin.agentId] : []), orderId, ...ids]),
    queryFn: ({ signal }) => {
      if (!scope.isCurrent() || (admin && !admin.current()) || !Number.isSafeInteger(orderId) || orderId <= 0) throw new Error("Order images are unavailable outside the current session");
      return imageApi.getOrderImages(ids, signal);
    },
    enabled: scope.id !== null && (!admin || admin.current()) && Number.isSafeInteger(orderId) && orderId > 0 && ids.length > 0,
    retry: false,
    staleTime: 0,
    gcTime: 0,
  });
};

const normalizeImageIds = (
  imageIds: number | (number | null)[] | null | undefined,
) => {
  if (!imageIds) {
    return [];
  }

  const ids = Array.isArray(imageIds) ? imageIds : [imageIds];

  return ids.filter((id): id is number => id !== null && id > 0);
};

export const useImagesQuery = (
  imageIds: number | number[] | null | undefined,
) => {
  const scope = useAccessScope();
  const normalizedIds = useMemo(() => normalizeImageIds(imageIds), [imageIds]);

  const query = useQuery<ImageResponse[]>({
    queryKey: accessQueryKey(scope, [IMAGE_QUERY_KEY, ...normalizedIds]),
    queryFn: ({ signal }) => readWithAccess(scope, signal, (authenticated, requestSignal) =>
      imageApi.getImages(normalizedIds, authenticated, requestSignal)),
    enabled: scope.ready && normalizedIds.length > 0,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
  return { ...query, data: query.isSuccess && scope.ready ? query.data : undefined };
};

export const useImageMetadataQuery = (
  imageIds: number | (number | null)[] | null | undefined,
) => {
  const scope = useAccessScope();
  const normalizedIds = useMemo(
    () => [...new Set(normalizeImageIds(imageIds))].sort((a, b) => a - b),
    [imageIds],
  );

  const query = useQuery<ImageMetadata[]>({
    queryKey: accessQueryKey(scope, [IMAGE_METADATA_QUERY_KEY, ...normalizedIds]),
    queryFn: ({ signal }) => readWithAccess(scope, signal, (authenticated, requestSignal) =>
      imageApi.getImageMetadata(normalizedIds, requestSignal, authenticated)),
    enabled: scope.ready && normalizedIds.length > 0,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
  return { ...query, data: query.isSuccess && scope.ready ? query.data : undefined };
};
