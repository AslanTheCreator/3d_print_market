"use client";
import { useQuery, useQueryClient, skipToken } from "@tanstack/react-query";
import type { AgentSummary } from "@/entities/agent";
import { hasAdminGiveawayAccess } from "@/entities/product";
import { userApi, userKeys, type UserProfileModel } from "@/entities/user";
import { usePrivateScope } from "@/shared/lib/query";

export function useGiveawayOwners(session: number | null, agents: AgentSummary[] | undefined, detailOwner?: number | null) {
  const scope = usePrivateScope();
  const client = useQueryClient();
  const profile = useQuery<UserProfileModel>({ queryKey: ["admin", session, "access"], queryFn: skipToken, enabled: false });
  const current = () => scope.id === session && scope.isCurrent() && hasAdminGiveawayAccess(client, session);
  const known = (id: number | null | undefined) => {
    if (!current() || !Number.isSafeInteger(id) || !id || id < 1) return undefined;
    const matches = agents?.filter(agent => agent.id === id);
    if (matches?.length === 1 && matches[0].login) return matches[0].login;
    if (profile.isSuccess && profile.data.id === id && profile.data.login) return profile.data.login;
    return undefined;
  };
  const id = detailOwner ?? 0;
  const exact = useQuery({
    queryKey: scope.key([...userKeys.byId(id), "exact-public-identity"]),
    enabled: current() && Number.isSafeInteger(id) && id > 0 && !known(id),
    queryFn: async ({ signal }) => {
      if (!current()) throw new Error("Доступ ADMIN не подтверждён");
      const requestSignal = AbortSignal.any([signal, scope.signal]);
      const identity = await userApi.findPublicIdentity(id, requestSignal);
      requestSignal.throwIfAborted();
      if (!current()) throw new Error("Доступ ADMIN изменился");
      return identity;
    },
    retry: false,
  });
  return (owner: number | null | undefined) => {
    const confirmed = known(owner);
    if (confirmed) return confirmed;
    if (!Number.isSafeInteger(owner) || !owner || owner < 1) return "Не указан";
    if (current()) {
      if (owner === id && exact.isSuccess && exact.data?.id === owner) return exact.data.login;
      const cached = client.getQueryState<{ id: number; login: string } | null>(scope.key([...userKeys.byId(owner), "exact-public-identity"]));
      if (cached?.status === "success" && cached.data?.id === owner) return cached.data.login;
    }
    return `#${owner}`;
  };
}
