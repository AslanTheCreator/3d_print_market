import { Alert, Button } from "@mui/material";
import { useOrderActionsRecovery } from "../model/orderActionsContext";

export function OrderRefreshWarning({ orderId, missingOnly }: { orderId: number; missingOnly?: boolean }) {
  const { actionsAvailable, missing, retry, retryPending } = useOrderActionsRecovery(orderId);
  if (actionsAvailable || missingOnly && !missing) return null;
  return <Alert severity="warning" action={retry && <Button color="inherit" sx={{ minWidth: 44, minHeight: 44 }} disabled={retryPending} onClick={retry}>Повторить загрузку</Button>}>
    {missing ? "Заказ отсутствует в актуальном списке. Показаны последние известные данные. Действия недоступны до подтверждения актуального состояния." :
      "Не удалось обновить заказы. Действия недоступны до успешной загрузки."}
  </Alert>;
}
