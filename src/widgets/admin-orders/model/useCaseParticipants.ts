import { useQueries, useQueryClient } from "@tanstack/react-query";
import { hasAdminOrderCaseAccess, type OrderCaseDetail } from "@/entities/order";
import { userApi, userKeys } from "@/entities/user";
import { parsePositiveSafeInteger } from "@/shared/lib";
import { usePrivateScope } from "@/shared/lib/query";

export function useCaseParticipants(data: OrderCaseDetail | undefined, session: number | null, enabled: boolean) {
  const scope = usePrivateScope();
  const client = useQueryClient();
  const current = () => enabled && session !== null && scope.id === session && scope.isCurrent() && hasAdminOrderCaseAccess(client, session);
  const ids = current() ? [...new Set([parsePositiveSafeInteger(data?.buyerId), parsePositiveSafeInteger(data?.sellerId)].filter((id): id is number => id !== null))] : [];
  const queries = useQueries({ queries: ids.map(id => ({
    queryKey: scope.key([...userKeys.byId(id), "exact-public-identity"]),
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      if (!current()) throw new Error("Доступ ADMIN не подтверждён");
      const requestSignal = AbortSignal.any([signal, scope.signal]);
      const identity = await userApi.findPublicIdentity(id, requestSignal);
      requestSignal.throwIfAborted();
      if (!current()) throw new Error("Доступ ADMIN изменился");
      return identity;
    },
    staleTime: 120_000, retry: false,
  })) });
  return (id: number | null | undefined) => {
    const result = queries[ids.indexOf(id ?? 0)];
    return current() && result?.isSuccess && result.data?.id === id ? result.data : null;
  };
}
