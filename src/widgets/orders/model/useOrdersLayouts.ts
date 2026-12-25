import { useMemo, useSyncExternalStore } from "react";
import { useTheme } from "@mui/material";
import { useRetainedMount } from "@/shared/hooks";

export function useOrdersLayouts(hasOrders: boolean) {
  const query = useTheme().breakpoints.up("md").replace(/^@media\s*/, "");
  const store = useMemo(() => {
    const media = typeof window === "undefined" ? undefined : window.matchMedia(query);
    return {
      read: () => media?.matches,
      subscribe: (notify: () => void) => {
        media?.addEventListener("change", notify);
        return () => media?.removeEventListener("change", notify);
      },
    };
  }, [query]);
  // До определения viewport сохраняем одинаковый SSR/hydration skeleton.
  const desktop = useSyncExternalStore(store.subscribe, store.read, () => undefined);
  const desktopMounted = useRetainedMount(hasOrders && desktop === true);
  const mobileMounted = useRetainedMount(hasOrders && desktop === false);
  return { ready: desktop !== undefined, desktopMounted, mobileMounted };
}
