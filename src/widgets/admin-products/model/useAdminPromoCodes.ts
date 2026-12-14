import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { adminPromoCodeApi, type CreatePromoCode, type PromoCode, type PromoCodePage } from "@/entities/promo-code";
import { useSessionProfile } from "@/entities/user";
import { ApiError } from "@/shared/lib/errorHandler";
import { usePrivateMutation, usePrivateScope } from "@/shared/lib/query";

type Write = { kind: "create"; input: CreatePromoCode }
  | { kind: "status"; id: number; enabled: boolean; expiresAt: string }
  | { kind: "delete"; id: number };

export function isPromoAccessError(error: unknown) {
  return error instanceof ApiError && (error.isStatus(401) || error.isStatus(403) || error.isCode("ACCESS_DENIED"));
}

export function useAdminPromoCodes(filters: PromoCodePage, id: number | null) {
  const scope = usePrivateScope();
  const client = useQueryClient();
  const profile = useSessionProfile(scope.id, true);
  const [denied, setDenied] = useState(false);
  const lock = useRef(false);
  const root = scope.key(["admin-promocodes"]);
  const lists = [...root, "list"];
  const listKey = [...lists, filters];
  const detailKey = (detailId: number | null) => [...root, "detail", detailId];
  const allowed = scope.id !== null && profile.isSuccess && profile.data.role === "ADMIN" && !denied;

  function hasAccess() {
    const access = client.getQueryState<{ role: string }>(["admin", scope.id, "access"]);
    return scope.isCurrent() && access?.status === "success" && access.data?.role === "ADMIN";
  }

  const list = useQuery({
    queryKey: listKey,
    queryFn: async ({ signal }) => {
      if (!hasAccess()) throw new Error("Доступ ADMIN не подтверждён");
      const rows = await adminPromoCodeApi.list(filters, signal);
      if (!hasAccess()) throw new Error("Доступ ADMIN не подтверждён");
      return rows;
    },
    enabled: allowed, retry: false, refetchOnMount: "always",
  });
  const detail = useQuery({
    queryKey: detailKey(id),
    queryFn: async ({ signal }) => {
      if (id === null || !hasAccess()) throw new Error("Доступ ADMIN не подтверждён");
      const promo = await adminPromoCodeApi.detail(id, signal);
      if (!hasAccess()) throw new Error("Доступ ADMIN не подтверждён");
      return promo;
    },
    enabled: allowed && id !== null, retry: false, refetchOnMount: "always",
  });
  const forbidden = denied || isPromoAccessError(list.error) || isPromoAccessError(detail.error);

  const mutation = usePrivateMutation({
    mutationFn: async (write: Write) => {
      const signal = scope.signal;
      if (!hasAccess()) throw new ApiError("Доступ ADMIN не подтверждён", "ACCESS_DENIED", 403);
      if (write.kind === "create") return adminPromoCodeApi.create(write.input, signal);
      if (write.kind === "status") return adminPromoCodeApi.setEnabled(write.id, write.enabled, signal);
      await adminPromoCodeApi.remove(write.id, signal);
      return null;
    },
    retry: false,
    networkMode: "always",
  });

  async function run(write: Write) {
    if (lock.current || !allowed || forbidden || !hasAccess()) {
      return { ok: false as const, error: new ApiError("Действие пока недоступно"), uncertain: false };
    }
    lock.current = true;
    let sent = false;
    try {
      const access = await profile.refetch({ cancelRefetch: false });
      if (access.error) throw access.error;
      if (!hasAccess()) throw new ApiError("Доступ ADMIN не подтверждён", "ACCESS_DENIED", 403);
      if (write.kind === "status" && write.enabled && Date.parse(write.expiresAt) <= Date.now()) {
        throw new ApiError("Срок действия промокода истёк", "PROMO_CODE_EXPIRED", 400);
      }
      sent = true;
      const promo = await mutation.mutateAsync(write);
      // A GET started before the receipt could still contain the previous state.
      await client.cancelQueries({ queryKey: root });
      if (!hasAccess()) throw new ApiError("Доступ ADMIN не подтверждён", "ACCESS_DENIED", 403);

      let pageEmptied = false;
      if (write.kind === "delete" || write.kind === "status") {
        const currentPage = client.getQueryData<PromoCode[]>(listKey);
        pageEmptied = currentPage?.length === 1 && currentPage[0].id === write.id
          && (!promo || (filters.status !== undefined && promo.status !== filters.status));
        for (const [key, rows] of client.getQueriesData<PromoCode[]>({ queryKey: lists })) {
          if (!rows?.some((row) => row.id === write.id)) continue;
          const filter = key.at(-1) as PromoCodePage;
          const next = rows.flatMap((row) => row.id !== write.id ? [row]
            : promo && (!filter.status || filter.status === promo.status) ? [promo] : []);
          client.setQueryData(key, next);
        }
        if (write.kind === "delete") client.removeQueries({ queryKey: detailKey(write.id), exact: true });
      }
      if (promo) client.setQueryData(detailKey(promo.id), promo);
      return { ok: true as const, promo, pageEmptied };
    } catch (error) {
      if (scope.isCurrent() && isPromoAccessError(error)) setDenied(true);
      const known = error instanceof ApiError && error.statusCode !== undefined
        && error.statusCode >= 400 && error.statusCode < 500 && error.statusCode !== 408;
      if (scope.isCurrent() && write.kind !== "create" && error instanceof ApiError
        && (error.isCode("PROMO_CODE_EXPIRED") || error.isCode("PROMO_CODE_NOT_FOUND") || error.isStatus(404))) {
        void client.invalidateQueries({ queryKey: detailKey(write.id), exact: true });
        void client.invalidateQueries({ queryKey: lists });
      }
      return { ok: false as const, error, uncertain: sent && !known };
    } finally {
      lock.current = false;
    }
  }

  return {
    list, detail, run, allowed, forbidden,
    refreshLists: () => client.invalidateQueries({ queryKey: lists }),
    async retryAccess() {
      const result = await profile.refetch();
      if (!result.isSuccess || !hasAccess()) return;
      const [freshList, freshDetail] = await Promise.all([list.refetch(), id === null ? undefined : detail.refetch()]);
      if (hasAccess() && !isPromoAccessError(freshList.error) && !isPromoAccessError(freshDetail?.error)) setDenied(false);
    },
  };
}
