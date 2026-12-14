import { accessTokenOwner, tokenStorage } from "@/shared/lib";

export const browserSessionKey = "figurzilla:auth-generation";

export function currentBrowserActor() {
  return accessTokenOwner(tokenStorage.getAccessToken());
}

export function readBrowserSession() {
  return localStorage.getItem(browserSessionKey);
}

export function changeBrowserSession() {
  try {
    localStorage.setItem(browserSessionKey, crypto.randomUUID());
  } catch {
    // Login and logout still work when browser storage is disabled.
    // Checkout handles unavailable cross-tab storage before sending.
  }
}

let logoutCleanup: ((owner: number) => Promise<void>) | undefined;

export function registerLogoutCleanup(cleanup: (owner: number) => Promise<void>) {
  logoutCleanup = cleanup;
}

export async function cleanAfterLogout(owner: number | undefined) {
  if (owner !== undefined) await logoutCleanup?.(owner);
}
