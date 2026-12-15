"use client";

import { useEffect, useState } from "react";
import { useQuery, type QueryClient } from "@tanstack/react-query";
import { accessQueryKey, readWithAccess, useAccessScope } from "../query/privateScope";
import { isApiImageSource, readApiImage } from "./apiImage";

export function resetApiImages(client: QueryClient) {
  return client.resetQueries({ predicate: ({ queryKey }) =>
    (queryKey[0] === "private" ? queryKey[2] : queryKey[0]) === "apiImage" });
}

export function useImageSource(source: string | null | undefined) {
  const rawSource = source ?? undefined;
  const apiSource = isApiImageSource(rawSource) ? rawSource : undefined;
  const scope = useAccessScope();
  const query = useQuery({
    queryKey: accessQueryKey(scope, ["apiImage", apiSource]),
    queryFn: ({ signal }) => readWithAccess(scope, signal, (authenticated, requestSignal) => {
      if (!apiSource) throw new Error("Не указан адрес изображения");
      return readApiImage(apiSource, authenticated, requestSignal);
    }),
    enabled: !!apiSource && scope.ready && (scope.id === null || scope.isCurrent()),
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: true,
  });
  const blob = query.isSuccess && !query.isFetching && scope.ready && !scope.signal.aborted ? query.data : undefined;
  const [object, setObject] = useState<{ blob: Blob; scope: typeof scope; source: string; url: string }>();

  useEffect(() => {
    if (!blob || !apiSource || scope.signal.aborted) return;
    let url: string | undefined;
    let active = true;
    const revoke = () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
      url = undefined;
    };
    scope.signal.addEventListener("abort", revoke, { once: true });
    queueMicrotask(() => {
      if (!active || scope.signal.aborted) return;
      url = URL.createObjectURL(blob);
      setObject({ blob, scope, source: apiSource, url });
    });
    return () => {
      scope.signal.removeEventListener("abort", revoke);
      revoke();
    };
  }, [apiSource, blob, scope]);

  const src = !apiSource ? rawSource
    : blob && object?.blob === blob && object.scope === scope && object.source === apiSource ? object.url
    : undefined;
  return { src, unoptimized: !!apiSource, isError: !!apiSource && query.isError };
}
