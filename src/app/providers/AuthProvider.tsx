"use client";

import { ReactNode, useEffect } from "react";
import { flushSync } from "react-dom";
import { registerLogoutCleanup, subscribeBrowserSession, useAuthStore, useTokenRefresh } from "@/entities/session";
import { registerAuthSessionAdapter } from "@/shared/api";
import { purgeCheckoutOnLogout } from "@/features/order-create";

registerLogoutCleanup(purgeCheckoutOnLogout);

const expireSession = async () => {
  if (!await useAuthStore.getState().expireSession()) return;
  const state = useAuthStore.getState();
  if (state.isAuthenticated || !state.isBrowserSessionCurrent()) return;

  if (typeof window !== "undefined") {
    window.location.assign(new URL("/auth/login", window.location.origin));
  }
};

registerAuthSessionAdapter({
  getSessionSignal: credentials => useAuthStore.getState().getSessionSignal(credentials),
  refreshAccessToken: async () => {
    const signal = useAuthStore.getState().getSessionSignal();
    if (signal.aborted) return false;
    const success = await useAuthStore.getState().refreshToken();
    // Teardown cancels query waiters; expiry must not depend on a surviving request.
    if (!success && !signal.aborted) await expireSession();
    return success;
  },
  onSessionExpired: () => { void expireSession(); },
});

interface AuthProviderProps {
  children: ReactNode;
}

export function AuthProvider({ children }: AuthProviderProps) {
  const initializeAuth = useAuthStore((state) => state.initializeAuth);
  // Инициализируем автоматическое обновление токенов
  useTokenRefresh();

  // Проверяем авторизацию при монтировании
  useEffect(() => {
    const unsubscribe = subscribeBrowserSession(force => {
      flushSync(() => useAuthStore.getState().synchronizeSession(force));
    });
    void initializeAuth();
    return unsubscribe;
  }, [initializeAuth]);

  return <>{children}</>;
}
