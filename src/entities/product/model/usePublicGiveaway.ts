import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { parsePositiveSafeInteger } from "@/shared/lib";
import { accessQueryKey, readWithAccess, useAccessScope } from "@/shared/lib/query";
import { ApiError } from "@/shared/lib/errorHandler";
import { giveawayApi } from "../api/giveawayApi";
import { getGiveawayTiming, getGiveawayWindow } from "../lib/giveawayTiming";
import { readGiveawayAfterBoundary } from "./readGiveawayAfterBoundary";
import type { GiveawayResponse } from "./giveaway";

export const giveawayKeys = {
  all: ["giveaways"] as const,
  active: () => ["giveaways", "active"] as const,
  details: () => ["giveaways", "detail"] as const,
  detail: (id: number) => ["giveaways", "detail", id] as const,
};

export function usePublicGiveaway(productId?: number) {
  const client = useQueryClient();
  const scope = useAccessScope();
  const valid = productId === undefined || parsePositiveSafeInteger(productId) !== null;
  const queryKey = accessQueryKey(scope, productId === undefined ? giveawayKeys.active() : giveawayKeys.detail(productId));
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => readWithAccess(scope, signal, (authenticated, requestSignal) => readGiveawayAfterBoundary(
      () => productId === undefined ? giveawayApi.active(requestSignal, authenticated) : giveawayApi.detail(productId, requestSignal, authenticated),
      requestSignal, client.getQueryData<GiveawayResponse | null>(queryKey),
    )),
    enabled: valid && scope.ready,
    staleTime: 0,
    gcTime: scope.id === null ? undefined : 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
    retry: false,
  });
  const denied = query.error instanceof ApiError && [401, 403].includes(query.error.statusCode ?? 0);
  const data = !scope.ready || denied || (scope.id !== null && !query.isFetchedAfterMount) ? undefined : query.data;
  const [, setNow] = useState(Date.now);
  const [completion, setCompletion] = useState<{ id: number | undefined; ended: boolean }>();
  const { refetch } = query;
  const timeWindow = getGiveawayWindow(data);
  const start = timeWindow?.start, end = timeWindow?.end;

  useEffect(() => {
    if (!valid || !scope.ready) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let previous = Date.now();
    if (end !== undefined) setCompletion({ id: productId, ended: previous >= end });
    const refresh = () => { void refetch({ cancelRefetch: true }); };
    const tick = () => {
      clearTimeout(timer);
      const now = Date.now();
      setNow(now);
      if (end !== undefined && now >= end) setCompletion({ id: productId, ended: true });
      // Только пересечение границы вызывает GET; секундные тики обновляют лишь UI.
      const crossed = [start, end].some(boundary => boundary !== undefined && previous < boundary && boundary <= now);
      if (crossed) refresh();
      previous = now;
      const next = [start, end].find(boundary => boundary !== undefined && boundary > now);
      if (next !== undefined) timer = setTimeout(tick, Math.min(1000, next - now));
      return crossed;
    };
    const resume = () => {
      if (document.visibilityState === "hidden") return;
      if (!tick()) refresh();
    };
    tick();
    window.addEventListener("focus", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [start, end, productId, refetch, scope.ready, valid]);

  const timing = getGiveawayTiming(data, Date.now());
  const ended = !denied && (timing.phase === "ended" || (!data && completion?.id === productId && completion?.ended === true));
  return { ...query, data, timing, ended, denied };
}
