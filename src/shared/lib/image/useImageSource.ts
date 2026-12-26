"use client";

import { createContext, useContext, useLayoutEffect, useState } from "react";
import { useQuery, type QueryClient } from "@tanstack/react-query";
import { accessQueryKey, readWithAccess, useAccessScope } from "../query/privateScope";
import { isApiImageSource, readApiImage } from "./apiImage";

export function resetApiImages(client: QueryClient) {
  return client.resetQueries({ predicate: ({ queryKey }) =>
    (queryKey[0] === "private" ? queryKey[2] : queryKey[0]) === "apiImage" });
}

type ImageSourceStatus = "loading" | "refreshing" | "ready" | "missing" | "error";

// Only a parent that hides its subtree during every access check and remounts it
// after every successful check may own focus/reconnect revalidation of the images.
export const ParentImageRecheckContext = createContext(false);

export function useImageSource(source: string | null | undefined) {
  const rawSource = source || undefined;
  const apiSource = isApiImageSource(rawSource) ? rawSource : undefined;
  const scope = useAccessScope();
  const parentRechecks = useContext(ParentImageRecheckContext);
  const accessReady = scope.ready && !scope.signal.aborted && (scope.id === null || scope.isCurrent());
  const query = useQuery({
    queryKey: accessQueryKey(scope, ["apiImage", apiSource]),
    queryFn: ({ signal }) => readWithAccess(scope, signal, (authenticated, requestSignal) => {
      if (!apiSource) throw new Error("Не указан адрес изображения");
      return readApiImage(apiSource, authenticated, requestSignal);
    }),
    enabled: !!apiSource && accessReady,
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: !parentRechecks,
    refetchOnReconnect: !parentRechecks,
    ...(parentRechecks && { refetchOnMount: "always" }),
  });
  // Every API variant can become restricted after a category change. A paused or
  // running access check cannot authorize the previously received bytes.
  const checking = !accessReady || query.fetchStatus !== "idle" || query.isPending;
  const blob = apiSource && !checking && query.isSuccess ? query.data : undefined;
  const [object, setObject] = useState<{ blob: Blob; scope: typeof scope; source: string; url: string }>();

  useLayoutEffect(() => {
    let url: string | undefined;
    let active = true;
    const revoke = () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
      url = undefined;
    };
    scope.signal.addEventListener("abort", revoke, { once: true });
    queueMicrotask(() => {
      if (!active) return;
      if (!blob || !apiSource || scope.signal.aborted || (scope.id !== null && !scope.isCurrent())) {
        setObject(undefined);
        return;
      }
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
  const status: ImageSourceStatus = src ? "ready"
    : !rawSource ? "missing"
    : checking ? query.data ? "refreshing" : "loading"
    : query.isError ? "error"
    : "loading";
  return { src, unoptimized: !!apiSource, status,
    isLoading: status === "loading" || status === "refreshing", isError: status === "error" };
}
