let activeDetailPath: string | null = null;
let restoration: { pathname: string; readId?: string } | null = null;

const detailPath = (productId: string) => `/catalog/${productId}/detail`;

export function observeProductDetailHistory() {
  const onPopState = () => {
    const pathname = window.location.pathname.replace(/\/$/, "");
    restoration = pathname !== activeDetailPath && /^\/catalog\/\d+\/detail$/.test(pathname)
      ? { pathname } : null;
  };

  // The form guard handles rejected traversals in the capture phase.
  window.addEventListener("popstate", onPopState);
  return () => {
    window.removeEventListener("popstate", onPopState);
    restoration = null;
  };
}

export function needsProductDetailRefresh(productId: string, readId: string) {
  return restoration?.pathname === detailPath(productId) &&
    (restoration.readId === undefined || restoration.readId === readId);
}

export function enterProductDetail(productId: string) {
  activeDetailPath = detailPath(productId);
  return () => { activeDetailPath = null; };
}

export function recheckRestoredProductDetail(productId: string, readId: string, refresh: () => void) {
  if (restoration?.pathname !== detailPath(productId)) return;
  // Keep blocking the old read across a remount during session initialization.
  if (restoration.readId === undefined) {
    restoration.readId = readId;
    refresh();
  } else if (restoration.readId !== readId) {
    restoration = null;
  }
}
