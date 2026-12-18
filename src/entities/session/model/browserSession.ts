import { accessTokenOwner, tokenStorage } from "@/shared/lib";

export const browserSessionKey = "figurzilla:auth-generation";

let sessionChannel: BroadcastChannel | undefined;
let observedSession: ReturnType<typeof captureBrowserSession> | undefined;

export function currentBrowserActor() {
  return accessTokenOwner(tokenStorage.getAccessToken());
}

export function readBrowserSession() {
  return localStorage.getItem(browserSessionKey);
}

// Credentials stay in this document's memory. Only the opaque generation is published.
export function captureBrowserSession() {
  let epoch: string | null | undefined;
  try { epoch = readBrowserSession(); } catch { /* Storage is optional. */ }
  return { epoch, access: tokenStorage.getAccessToken(), refresh: tokenStorage.getRefreshToken() };
}

export function matchesBrowserSession(previous: ReturnType<typeof captureBrowserSession>, current = captureBrowserSession()) {
  return (previous.epoch === undefined || current.epoch === undefined || previous.epoch === current.epoch) &&
    previous.refresh === current.refresh &&
    (previous.refresh ? !previous.access || !current.access ||
      accessTokenOwner(previous.access) === accessTokenOwner(current.access) : previous.access === current.access);
}

export function rememberBrowserSession() {
  observedSession = captureBrowserSession();
}

export function isBrowserSessionCurrent(snapshot = captureBrowserSession()) {
  return !observedSession || matchesBrowserSession(observedSession, snapshot);
}

// Serialize only the credential commit, not the network request or checkout journal cleanup.
export function withBrowserSessionLock<T>(commit: () => T): T | Promise<T> {
  if (typeof navigator !== "undefined" && navigator.locks) {
    return navigator.locks.request(browserSessionKey, commit);
  }
  return commit();
}

export function changeBrowserSession() {
  let epoch: string;
  try { epoch = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join(""); }
  catch { return; }
  try {
    localStorage.setItem(browserSessionKey, epoch);
  } catch {
    // Login and logout still work when browser storage is disabled.
    // Checkout handles unavailable cross-tab storage before sending.
    try { sessionChannel?.postMessage(epoch); } catch { /* The channel may be unavailable too. */ }
  }
}

export function subscribeBrowserSession(synchronize: (force?: boolean) => void) {
  let channel: BroadcastChannel | undefined;
  const onStorage = (event: StorageEvent) => {
    if (event.key === browserSessionKey || event.key === null) {
      let unavailable = false;
      try { readBrowserSession(); } catch { unavailable = true; }
      synchronize(unavailable);
    }
  };
  const onFocus = () => synchronize();
  const onVisibility = () => { if (!document.hidden) synchronize(); };
  window.addEventListener("storage", onStorage);
  window.addEventListener("focus", onFocus);
  document.addEventListener("visibilitychange", onVisibility);
  try {
    channel = new BroadcastChannel(browserSessionKey);
    sessionChannel = channel;
    channel.onmessage = event => {
      if (typeof event.data === "string") synchronize(true);
    };
  } catch { /* Cookie ownership checks still apply without browser storage. */ }

  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("focus", onFocus);
    document.removeEventListener("visibilitychange", onVisibility);
    channel?.close();
    if (sessionChannel === channel) sessionChannel = undefined;
  };
}

let logoutCleanup: ((owner: number) => Promise<void>) | undefined;

export function registerLogoutCleanup(cleanup: (owner: number) => Promise<void>) {
  logoutCleanup = cleanup;
}

export async function cleanAfterLogout(owner: number | undefined) {
  if (owner !== undefined) await logoutCleanup?.(owner);
}
