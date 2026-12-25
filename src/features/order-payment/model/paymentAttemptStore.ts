import { type QueryClient, type QueryKey } from "@tanstack/react-query";
import { subscribeToCache, type PrivateScope } from "@/shared/lib/query";

export function paymentAttemptStore<T extends { token: symbol }>(client: QueryClient, scope: PrivateScope,
  orderId: number, agentId: number, key: QueryKey, related: QueryKey[], protectedAttempt: (attempt?: T) => boolean, otherBusy: () => boolean, draftGcTime?: number) {
  // Обе стадии сверяются с последней фактически прочитанной версией, как при защите F03.
  const versionKey = scope.key(["customerPaymentVersion", agentId, orderId]);
  const minimumVersion = () => client.getQueryData<number>(versionKey);
  const cache = client.getQueryCache();
  const dependencies = { queries: [key, ...related, versionKey] };
  const read = () => client.getQueryData<T>(key);
  function write(attempt: T) {
    if (protectedAttempt(read()) !== protectedAttempt(attempt)) client.removeQueries({ queryKey: key, exact: true });
    const gcTime = protectedAttempt(attempt) ? Infinity : draftGcTime;
    cache.build(client, { queryKey: key, ...(gcTime !== undefined && { gcTime }) });
    client.setQueryData(key, attempt);
  }
  return {
    read, otherBusy, minimumVersion,
    confirmVersion(version: number) {
      if (!scope.isCurrent() || !Number.isSafeInteger(version) || version < 0) return;
      cache.build(client, { queryKey: versionKey, gcTime: Infinity });
      client.setQueryData<number>(versionKey, previous => Math.max(previous ?? version, version));
    },
    subscribe: (notify: () => void) => subscribeToCache(client, dependencies, notify),
    begin(attempt: T) {
      if (!scope.isCurrent() || protectedAttempt(read()) || otherBusy()) return false;
      write(attempt);
      return true;
    },
    update(attempt: T) {
      if (scope.isCurrent() && read()?.token === attempt.token) write(attempt);
    },
    discard(token?: symbol) {
      if (scope.isCurrent() && (!token || token === read()?.token) && !protectedAttempt(read())) client.removeQueries({ queryKey: key, exact: true });
    },
  };
}
