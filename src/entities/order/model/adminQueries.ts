import { usePrivateScope, type PrivateScope } from "@/shared/lib/query";
import { replaceEqualDeep, skipToken, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { validateOrderRead, shareOrderRows } from "./orderSnapshots";
import { hasAdminOrderCaseAccess } from "./adminOrderCaseQueries";
import { adminOrderApi } from "../api/adminOrderApi";
import type { AdminOrderDto, AdminOrderFilter } from "./admin";
export const adminOrderKeys = {
  located: (session: number | null, agentId?: number, orderId?: number) => ["admin", session, "orders", "located", agentId, orderId] as const,
  history: (session: number | null, agentId: number, orderId: number) => ["admin", session, "terms-history", agentId, orderId] as const,
  all: (session: number | null) => ["admin", session, "orders"] as const,
  list: (session: number | null, filter: AdminOrderFilter) => ["admin", session, "orders", filter] as const,
};
export interface AdminOrderPage {
  rows: AdminOrderDto[];
  serverCount: number;
}

export function adminOrderPageOptions(client: QueryClient, scope: PrivateScope, session: number | null, filter: AdminOrderFilter,
  target?: number, current = () => hasAdminOrderCaseAccess(client, session)) {
  const queryKey = adminOrderKeys.list(session, filter);
  const share = shareOrderRows(client, scope);
  return {
    queryKey,
    structuralSharing: (previous: unknown, incoming: unknown) => {
      if (!scope.isCurrent() || !current()) throw new Error("Доступ к заказу изменился");
      const page = incoming as AdminOrderPage;
      return replaceEqualDeep(previous, { ...page, rows: share((previous as AdminOrderPage | undefined)?.rows, page.rows) });
    },
    queryFn: async ({ signal }: { signal: AbortSignal }): Promise<AdminOrderPage> => {
      if (!scope.isCurrent() || !current()) throw new Error("Доступ к заказу изменился");
      const rows = await adminOrderApi.list(filter, signal);
      signal.throwIfAborted();
      if (!scope.isCurrent() || !current()) throw new Error("Доступ к заказу изменился");
      const cached = client.getQueryData<AdminOrderPage>(queryKey)?.rows;
      return { rows: validateOrderRead(client, scope, queryKey, rows, target, cached), serverCount: rows.length };
    },
    retry: false as const,
  };
}

export function useAdminOrders(session: number | null, filter: AdminOrderFilter, passive = false) {
  const client = useQueryClient();
  const scope = usePrivateScope();
  const options = adminOrderPageOptions(client, scope, session, filter);
  return useQuery({
    ...options,
    queryFn: passive ? skipToken : options.queryFn,
    enabled: !passive && session !== null,
  });
}
