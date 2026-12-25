import { Box, Typography } from "@mui/material";
import { useOrderCaseEvidence, type ListOrdersModel } from "@/entities/order";
import { useLatestPaymentReturn } from "@/features/order-payment";
import { getOrderActionHint, type OrdersUserRole } from "../model/dashboardOrders";

interface HintProps { order: ListOrdersModel; role: OrdersUserRole; desktop?: boolean }

export function OrderActionHint(props: HintProps) {
  const { order, role } = props;
  return role === "customer" && (order.actualStatus === "AWAITING_PAYMENT" || order.actualStatus === "AWAITING_PREPAYMENT")
    ? <CustomerReturnHint {...props} /> : <Hint {...props} />;
}

function CustomerReturnHint(props: HintProps) {
  const { returned } = useLatestPaymentReturn(props.order);
  return <Hint {...props} returned={!!returned} />;
}

function Hint({ order, role, desktop, returned }: HintProps & { returned?: boolean }) {
  const evidence = useOrderCaseEvidence(order.orderId);
  const hint = evidence?.open.length ? "Ожидайте решения по обращению." :
    evidence?.incomplete || evidence?.cancelled ? "Проверьте актуальные данные заказа." :
      role === "customer" && returned ? "Загрузите новый чек." : getOrderActionHint(order, role);
  if (!hint) return null;
  return <Box sx={desktop ? { flexGrow: 1 } : undefined}>
    {desktop && <Typography variant="caption" color="text.secondary">Следующий шаг:</Typography>}
    <Typography variant="body2">{hint}</Typography>
  </Box>;
}
