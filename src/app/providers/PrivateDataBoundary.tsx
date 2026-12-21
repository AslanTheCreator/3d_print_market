"use client";

import { useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { useQueryClient } from "@tanstack/react-query";
import { useAuthStore } from "@/entities/session";
import { bindCartQuantityProjection, useCartQuantityStore } from "@/entities/cart";
import { clearProductFormDraft, clearProductFormDraftMemory } from "@/widgets/create-product-form";
import { AccessScopeContext, createPrivateScope, PrivateScopeContext } from "@/shared/lib/query";
import { bindPrivateDataLifecycle, dropAgeAccessQueries } from "./privateDataLifecycle";
import { bindBookingStockLifecycle } from "./bookingStockLifecycle";

export function PrivateDataBoundary({ children }: { children: ReactNode }) {
  const client = useQueryClient();
  const authenticated = useAuthStore(state => state.isAuthenticated);
  const initialized = useAuthStore(state => state.isInitialized);
  const revision = useAuthStore(state => state.accountRevision);
  const id = initialized && authenticated ? revision : null;
  const scope = useMemo(() => createPrivateScope(id, () => {
    const state = useAuthStore.getState();
    return id !== null && state.isAuthenticated && state.accountRevision === revision && state.isBrowserSessionCurrent();
  }, initialized), [id, initialized, revision]);
  const access = useMemo(() => {
    const verified = createPrivateScope(id, scope.isCurrent, initialized);
    const guest = createPrivateScope(null, () => false);
    return {
      verified: { ...verified, signal: AbortSignal.any([scope.signal, verified.signal]) },
      guest: { ...guest, signal: AbortSignal.any([scope.signal, guest.signal]) },
    };
  }, [id, initialized, scope]);
  const [externalSession, setExternalSession] = useState<typeof access>();

  useLayoutEffect(() => {
    const releaseAgeAccess = () => {
      access.verified.dispose();
      flushSync(() => setExternalSession(access));
      dropAgeAccessQueries(client, id);
    };
    const onPageHide = (event: PageTransitionEvent) => {
      if (event.persisted) releaseAgeAccess();
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) window.location.reload();
    };
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [access, client, id]);

  useLayoutEffect(() => {
    // Persisted quantities have no confirmed owner; rebuild them from this account's GET.
    const unbindLifecycle = bindPrivateDataLifecycle(client, scope,
      () => useCartQuantityStore.getState().clearQuantities(), remoteChange => {
        // The new account may already have saved a draft in the initiating tab.
        if (remoteChange) clearProductFormDraftMemory();
        else clearProductFormDraft();
      });
    const unbindProjection = bindCartQuantityProjection(client, scope);
    const unbindBooking = bindBookingStockLifecycle(client, scope);
    return () => {
      unbindBooking();
      unbindProjection();
      unbindLifecycle();
    };
  }, [client, scope]);

  return <PrivateScopeContext.Provider key={revision} value={scope}>
    <AccessScopeContext.Provider value={externalSession === access ? access.guest : access.verified}>
      {children}
    </AccessScopeContext.Provider>
  </PrivateScopeContext.Provider>;
}
