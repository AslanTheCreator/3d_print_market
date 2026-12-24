import { Box, Typography } from "@mui/material";
import { useOrderCaseEvidence, type ListOrdersModel } from "@/entities/order";
import { useLatestPaymentReturn } from "@/features/order-payment";
import { getOrderActionHint, type OrdersUserRole } from "../model/dashboardOrders";

export function OrderActionHint({ order, role, desktop }: { order: ListOrdersModel; role: OrdersUserRole; desktop?: boolean }) {
  const evidence = useOrderCaseEvidence(order.orderId);
  const { returned } = useLatestPaymentReturn(order);
  const hint = evidence?.open.length ? "Ожидайте решения по обращению." :
    evidence?.incomplete || evidence?.cancelled ? "Проверьте актуальные данные заказа." :
      role === "customer" && returned ? "Загрузите новый чек." : getOrderActionHint(order, role);
  if (!hint) return null;
  return <Box sx={desktop ? { flexGrow: 1 } : undefined}>
    {desktop && <Typography variant="caption" color="text.secondary">Следующий шаг:</Typography>}
    <Typography variant="body2">{hint}</Typography>
  </Box>;
}
