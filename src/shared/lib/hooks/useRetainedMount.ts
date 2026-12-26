import { useState } from "react";

// Состояние впервые использованного компонента сохраняется при скрытии.
export function useRetainedMount(active: boolean) {
  const [mounted, setMounted] = useState(active);
  if (active && !mounted) setMounted(true);
  return active || mounted;
}
