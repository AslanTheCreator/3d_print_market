import { useEffect } from "react";

export function usePromoExpiry(deadline: number | undefined, onExpiry: () => void) {
  useEffect(() => {
    if (deadline === undefined) return;
    let timer: ReturnType<typeof setTimeout>;
    function schedule(instant: number) {
      timer = setTimeout(() => {
        if (Date.now() < instant) schedule(instant);
        else onExpiry();
      }, Math.max(0, Math.min(instant - Date.now(), 2_147_483_647)));
    }
    schedule(deadline);
    return () => clearTimeout(timer);
  }, [deadline, onExpiry]);
}
