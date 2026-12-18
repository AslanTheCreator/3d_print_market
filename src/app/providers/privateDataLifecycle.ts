import type { QueryClient } from "@tanstack/react-query";
import { useAuthStore } from "@/entities/session";
import { isSessionCatalogKey } from "@/entities/product";
import type { createPrivateScope } from "@/shared/lib/query";

export function dropAgeAccessQueries(client: QueryClient, session: number | null) {
  const filters = { predicate: ({ queryKey }: { queryKey: readonly unknown[] }) =>
    isSessionCatalogKey(queryKey) ||
    (session !== null && queryKey[0] === "admin" && queryKey[1] === session && queryKey[2] === "images") ||
    (session !== null && queryKey[0] === "private" && queryKey[1] === session &&
      (["apiImage", "images", "imageMetadata", "giveaways"].includes(String(queryKey[2])) ||
        (queryKey[2] === "products" && ["detail", "name-suggestions"].includes(String(queryKey[3]))))),
  };
  void client.cancelQueries(filters);
  client.removeQueries(filters);
}

export function bindPrivateDataLifecycle(
  client: QueryClient,
  scope: ReturnType<typeof createPrivateScope>,
  clearProjection: () => void,
  clearDraft: (remoteChange: boolean) => void,
) {
  clearProjection();
  return useAuthStore.subscribe((state, previous) => {
    if (state.accountRevision === previous.accountRevision && state.isAuthenticated === previous.isAuthenticated) return;
    scope.dispose();
    const filters = { predicate: (query: { queryKey: readonly unknown[] }) =>
      query.queryKey[0] === "private" || query.queryKey[0] === "admin" || isSessionCatalogKey(query.queryKey) };
    void client.cancelQueries(filters);
    client.removeQueries(filters);
    client.getMutationCache().clear();
    clearProjection();
    // Initial cookie restoration is not a logout: disk drafts are checked by profile ID.
    if (previous.isInitialized || !state.isAuthenticated) clearDraft(state.externalSessionChange);
  });
}
