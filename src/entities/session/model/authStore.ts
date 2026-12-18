"use client";

import { serializeApiError } from "@/shared/lib/errorHandler";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { tokenRefreshManager, tokenStorage } from "@/shared/lib";
import { authApi } from "../api/authApi";
import { advanceSessionGeneration, getSessionSignal } from "./sessionGeneration";
import { createAuthStorage } from "./authPersistence";
import { captureBrowserSession, changeBrowserSession, cleanAfterLogout, currentBrowserActor, isBrowserSessionCurrent, matchesBrowserSession, rememberBrowserSession, withBrowserSessionLock } from "./browserSession";

let pendingRefresh: { generation: AbortSignal; promise: Promise<boolean> } | null = null;
let sessionOwner: number | undefined;
let persistUser = true;

export interface AuthState {
  isAuthenticated: boolean;
  isInitialized: boolean;
  sessionRevision: number;
  accountRevision: number;
  externalSessionChange: boolean;
  user: {
    id?: string;
    mail?: string;
  } | null;
  login: (mail: string, password: string) => Promise<boolean>;
  logout: () => Promise<void>;
  expireSession: (cleanupCheckout?: boolean) => boolean | Promise<boolean>;
  initializeAuth: () => Promise<void>;
  synchronizeSession: (force?: boolean) => void;
  isBrowserSessionCurrent: () => boolean;
  checkAuthStatus: () => boolean;
  refreshToken: () => Promise<boolean>;
  setAuthenticated: () => void;
  getSessionSignal: (credentials?: { accessToken: string | undefined }) => AbortSignal;
}

const log = (message: string): void => {
  if (process.env.NODE_ENV !== "development") return;
  console.log(`[AuthStore] ${message}`);
};

export const useAuthStore = create<AuthState>()(
  persist(
    (set, get) => ({
      isAuthenticated: false,
      isInitialized: false,
      sessionRevision: 0,
      accountRevision: 0,
      externalSessionChange: false,
      user: null,
      isBrowserSessionCurrent,
      getSessionSignal: (credentials) => {
        const signal = getSessionSignal();
        const snapshot = captureBrowserSession();
        // A request from the old UI may run before the browser delivers its event.
        if (!isBrowserSessionCurrent(snapshot)) {
          get().synchronizeSession(true);
        } else if (credentials && credentials.accessToken !== snapshot.access) {
          // A concurrent cookie update invalidates this captured header, not the current session.
          return AbortSignal.abort();
        }
        return signal;
      },

      login: async (mail: string, password: string) => {
        if (!isBrowserSessionCurrent()) get().synchronizeSession();
        let generation = advanceSessionGeneration();
        tokenRefreshManager.stop();
        try {
          const success = await authApi.loginUser({ mail, password }, () => {
            // Requests started with the previous account while login was pending also expire.
            generation = advanceSessionGeneration();
            sessionOwner = currentBrowserActor();
            persistUser = true;
            rememberBrowserSession();
            log("Login successful");
            set((state) => ({
              isAuthenticated: true,
              isInitialized: true,
              externalSessionChange: false,
              user: { mail },
              sessionRevision: state.sessionRevision + 1,
              accountRevision: state.accountRevision + 1,
            }));
            changeBrowserSession();
            rememberBrowserSession();

            if (tokenRefreshManager.isInitialized()) {
              tokenRefreshManager.start();
            }

          });
          return success && !generation.aborted;
        } catch (error) {
          if (generation.aborted) return false;
          set({ isAuthenticated: false, user: null });
          throw error;
        }
      },

      logout: async () => {
        await get().expireSession(true);
      },

      expireSession: (cleanupCheckout = false) => {
        const generation = getSessionSignal();
        const expected = captureBrowserSession();
        if (!isBrowserSessionCurrent(expected)) {
          get().synchronizeSession();
          return false;
        }
        let cleanup: Promise<void> | undefined;
        const committed = withBrowserSessionLock(() => {
          if (generation.aborted) return false;
          if (!matchesBrowserSession(expected)) {
            get().synchronizeSession();
            return false;
          }
          if (cleanupCheckout) cleanup = cleanAfterLogout(sessionOwner ?? currentBrowserActor());
          sessionOwner = undefined;
          advanceSessionGeneration();
          log("Logging out");
          tokenRefreshManager.stop();
          authApi.logout();
          persistUser = true;
          rememberBrowserSession();
          set((state) => ({
            isAuthenticated: false,
            isInitialized: true,
            externalSessionChange: false,
            user: null,
            sessionRevision: state.sessionRevision + 1,
            accountRevision: state.accountRevision + 1,
          }));
          changeBrowserSession();
          rememberBrowserSession();
          return true;
        });
        return cleanupCheckout ? Promise.resolve(committed).then(async success => {
          await cleanup;
          return success;
        }) : committed;
      },

      setAuthenticated: () => {
        sessionOwner = currentBrowserActor();
        advanceSessionGeneration();
        tokenRefreshManager.stop();
        persistUser = true;
        rememberBrowserSession();
        log("Setting authenticated");
        set((state) => ({
          isAuthenticated: true,
          isInitialized: true,
          externalSessionChange: false,
          user: null,
          sessionRevision: state.sessionRevision + 1,
          accountRevision: state.accountRevision + 1,
        }));
        changeBrowserSession();
        rememberBrowserSession();

        if (tokenRefreshManager.isInitialized()) {
          tokenRefreshManager.start();
        }
      },

      initializeAuth: async () => {
        const generation = getSessionSignal();
        try {
          rememberBrowserSession();
          const accessToken = tokenStorage.getAccessToken();
          const refreshToken = tokenStorage.getRefreshToken();

          if (accessToken) {
            sessionOwner = currentBrowserActor();
            log("Access token found, setting authenticated");
            set((state) => ({
              isAuthenticated: true,
              sessionRevision: state.sessionRevision + 1,
              accountRevision: state.accountRevision + 1,
            }));

            if (tokenRefreshManager.isInitialized()) {
              tokenRefreshManager.start();
            }
          } else if (refreshToken) {
            log("Only refresh token found, attempting refresh");
            const refreshSuccess = await get().refreshToken();
            if (generation.aborted) return;
            if (refreshSuccess) sessionOwner = currentBrowserActor();

            set({
              isAuthenticated: refreshSuccess,
            });

            if (!refreshSuccess) {
              set({ user: null });
            }
          } else {
            log("No tokens found");
            set({
              isAuthenticated: false,
              user: null,
            });
          }
        } catch (error) {
          if (generation.aborted) return;
          console.error("Auth initialization failed:", serializeApiError(error));
          set({
            isAuthenticated: false,
            user: null,
          });
        } finally {
          if (!generation.aborted) set({ isInitialized: true });
        }
      },

      synchronizeSession: (force = false) => {
        if (!force && isBrowserSessionCurrent()) return;

        advanceSessionGeneration();
        tokenRefreshManager.stop();
        rememberBrowserSession();
        sessionOwner = currentBrowserActor();
        // Another tab owns the cookies and persisted login hint. Never clear or rewrite them here.
        persistUser = false;
        const authenticated = Boolean(tokenStorage.getAccessToken());
        const needsRefresh = !authenticated && tokenStorage.canRefresh();
        set(state => ({
          isAuthenticated: authenticated,
          isInitialized: !needsRefresh,
          externalSessionChange: true,
          user: null,
          sessionRevision: state.sessionRevision + 1,
          accountRevision: state.accountRevision + 1,
        }));

        if (needsRefresh) void get().initializeAuth();
        else if (authenticated && tokenRefreshManager.isInitialized() && tokenStorage.canRefresh()) {
          tokenRefreshManager.start();
        }
      },

      checkAuthStatus: () => {
        if (!isBrowserSessionCurrent()) {
          get().synchronizeSession();
          return get().isAuthenticated;
        }
        const accessToken = tokenStorage.getAccessToken();
        const isAuth = !!accessToken;

        if (get().isAuthenticated !== isAuth) {
          advanceSessionGeneration();
          tokenRefreshManager.stop();
          log(`Auth status changed: ${isAuth}`);
          set((state) => ({
            isAuthenticated: isAuth,
            sessionRevision: state.sessionRevision + 1,
            accountRevision: state.accountRevision + 1,
          }));
        }

        return isAuth;
      },

      refreshToken: () => {
        const generation = get().getSessionSignal();
        if (generation.aborted) return Promise.resolve(false);
        if (pendingRefresh?.generation === generation) return pendingRefresh.promise;
        const browserSession = captureBrowserSession();
        if (!isBrowserSessionCurrent(browserSession)) {
          get().synchronizeSession(true);
          return Promise.resolve(false);
        }
        const refreshToken = browserSession.refresh;
        log("Refreshing token...");

        function ownsRefresh() {
          if (generation.aborted) return false;
          if (matchesBrowserSession(browserSession)) return true;

          get().synchronizeSession(true);
          return false;
        }

        const promise = (async () => {
          try {
            const accessToken = await authApi.refreshAccessToken(refreshToken);
            return await withBrowserSessionLock(() => {
              if (!ownsRefresh()) return false;
              tokenStorage.saveTokens({ accessToken, refreshToken });
              rememberBrowserSession();
              log("Token refreshed successfully");
              set((state) => ({
                isAuthenticated: true,
                sessionRevision: state.sessionRevision + 1,
                accountRevision: state.isAuthenticated ? state.accountRevision : state.accountRevision + 1,
              }));
              if (!generation.aborted && tokenRefreshManager.isInitialized()) {
                tokenRefreshManager.reset();
              }
              return true;
            });
          } catch (error) {
            return await withBrowserSessionLock(() => {
              if (!ownsRefresh()) return false;
              console.error("Token refresh failed:", serializeApiError(error));
              set({ isAuthenticated: false, user: null });
              return false;
            });
          }
        })();
        pendingRefresh = { generation, promise };
        void promise.finally(() => {
          if (pendingRefresh?.promise === promise) pendingRefresh = null;
        });
        return promise;
      },
    }),
    {
      name: "auth-storage",
      storage: createJSONStorage(() => createAuthStorage(undefined, () => persistUser)),
      partialize: (state) => ({
        user: state.user,
      }),
    },
  ),
);
