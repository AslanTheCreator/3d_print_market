"use client";

import { memo, useCallback } from "react";
import { Box, Button, Paper, Stack, Typography } from "@mui/material";
import { ChevronRightRounded } from "@mui/icons-material";
import { getOrderPaymentBreakdown, OrderPromotion, OrderStatusChip, type ListOrdersModel } from "@/entities/order";
import { formatOrderDate, getOrderActionHint, needsListAction, type OrderListSignal, type OrdersUserRole } from "../model/dashboardOrders";
import { CustomerActions } from "./CustomerActions";
import { SellerActions } from "./SellerActions";
import { OrderProductPreview } from "./OrderProductPreview";
import { OrderRefreshWarning } from "./OrderRefreshWarning";
import type { OrderDetailTargets } from "../model/orderActionsContext";

interface OrderListEntryProps {
  order: ListOrdersModel;
  role: OrdersUserRole;
  signal?: OrderListSignal;
  visible: boolean;
  onOpenDetails: (order: ListOrdersModel, trigger: HTMLElement) => void;
  onActivityChange: (id: number, active: boolean) => void;
  detailTargets?: OrderDetailTargets;
}

export const OrderListEntry = memo(function OrderListEntry({ order, role, signal, visible, onOpenDetails, onActivityChange, detailTargets }: OrderListEntryProps) {
  const activity = useCallback((active: boolean) => onActivityChange(order.orderId, active), [onActivityChange, order.orderId]);
  const calculation = getOrderPaymentBreakdown(order);
  const customerPayment = role === "customer" && (order.actualStatus === "AWAITING_PAYMENT" || order.actualStatus === "AWAITING_PREPAYMENT");
  const details = visible ? <Button variant="outlined" onClick={event => onOpenDetails(order, event.currentTarget)} aria-label={`Подробнее о заказе №${order.orderId}`}
    endIcon={<ChevronRightRounded />} sx={{ ml: "auto", flexShrink: 0, color: { md: "text.secondary" },
      borderColor: { md: "transparent" }, "&:hover": { borderColor: { md: "transparent" }, bgcolor: { md: "action.hover" } },
      "& .MuiButton-endIcon": { display: { xs: "none", md: "inline-flex" }, ml: 0.25 },
    }}>Подробнее</Button> : undefined;
  const hint = signal?.recovery ? "Проверьте актуальные данные заказа." :
    signal?.caseAction ? "Можно приложить подтверждение оплаты к спору в деталях." :
    signal?.openCase ? "Ожидайте решения по обращению." :
    signal?.pending || signal?.blocked ? "Действие ожидает завершения проверки." : getOrderActionHint(order, role);
  const desktopHint = signal?.recovery || signal?.caseAction || signal?.openCase || signal?.pending || signal?.blocked ||
    calculation.fullyCovered && (customerPayment || role === "seller" && order.actualStatus === "BOOKED") ||
    role === "seller" && order.actualStatus === "AWAITING_PREPAYMENT_APPROVAL" && !!calculation.prepaymentBlock;
  const attention = visible && needsListAction(order, role, signal);

  // Сохранение одного экземпляра действий при уходе заказа из текущей страницы.
  // Только видимые строки получают оформление и семантику карточки.
  return (
    <Paper variant="outlined" role={visible ? "article" : undefined} aria-label={visible ? `Заказ №${order.orderId}` : undefined}
      data-testid={visible ? "order-card" : "order-operation"}
      sx={{ p: visible ? { xs: 1.25, sm: 1.5, md: 1.25 } : 1, borderRadius: 2, minWidth: 0,
        boxShadow: "none", borderColor: { xs: attention ? "primary.main" : "divider", md: "divider" } }}>
      <Box sx={{ display: "grid", rowGap: 0.75, columnGap: 2,
        gridTemplateColumns: visible ? { xs: "minmax(0, 1fr)", md: "minmax(0, 1fr) fit-content(45%)" } : "minmax(0, 1fr)", alignItems: "center" }}>
        {visible && <Stack key="header" direction="row" flexWrap="wrap" gap={0.75} alignItems="center" justifyContent="space-between" sx={{ gridColumn: "1 / -1" }}>
            <Box sx={{ minWidth: 0, maxWidth: "100%", "& .MuiChip-root": { maxWidth: "100%", height: "auto", minHeight: 24 }, "& .MuiChip-label": { whiteSpace: "normal", py: 0.25 } }}><OrderStatusChip status={order.actualStatus} /></Box>
            <Typography variant="caption" color="text.secondary" sx={{ ml: "auto", textAlign: "right" }}>№{order.orderId} · {formatOrderDate(order.createdAt)}</Typography>
        </Stack>}
        {!visible && <OrderRefreshWarning orderId={order.orderId} missingOnly />}
        {visible ? <Stack key="summary" spacing={{ xs: 0.75, md: 0.5 }} minWidth={0}>
          <OrderProductPreview order={order} userRole={role} imageSize={72} showCategory={false} showOrderId={false} nameLines="all"
            summary={<Stack direction="row" flexWrap="wrap" gap={{ xs: 1, md: 0.75 }} alignItems="baseline" justifyContent={{ xs: "space-between", md: "flex-start" }}>
              <Typography variant="body2" color="text.secondary">Итого с доставкой</Typography>
              <Typography fontWeight={700} sx={{ overflowWrap: "anywhere" }}>{calculation.totalLabel}</Typography>
            </Stack>} />
          {!customerPayment && calculation.message && calculation.message !== calculation.totalLabel &&
            <Typography variant="body2" color="warning.main">{calculation.message}</Typography>}
          {order.calculation?.deliveryAmount === null && <Typography variant="caption" color="text.secondary">{calculation.deliveryLabel}</Typography>}
          <OrderPromotion order={order} compact />
          {hint && (needsListAction(order, role, signal) || signal?.openCase || signal?.recovery || signal?.pending || signal?.blocked) &&
            <Typography variant="body2" color={signal?.recovery || signal?.openCase ? "warning.main" : "text.secondary"}
              sx={{ display: { xs: "block", md: desktopHint ? "block" : "none" } }}>{hint}</Typography>}
        </Stack> : <Stack key="operation" direction="row" gap={1} flexWrap="wrap" alignItems="center" justifyContent="space-between">
          <Typography variant="body2">Незавершённая операция по заказу №{order.orderId}</Typography>
          <Button sx={{ minHeight: 44 }} onClick={event => onOpenDetails(order, event.currentTarget)}>Подробнее о заказе</Button>
        </Stack>}
        <Box key="actions" sx={{ minWidth: 0, maxWidth: "100%", mt: { xs: 0.5, md: 0 },
          justifySelf: visible ? { md: "end" } : undefined,
          "& .MuiButton-root": { minHeight: 44, minWidth: 44, maxWidth: "100%", textTransform: "none", overflowWrap: "anywhere" },
          "& .MuiButton-fullWidth": { width: { md: "auto" } },
          "& .MuiAlert-root, & .MuiAlert-message": { minWidth: { md: 0 }, maxWidth: { md: "100%" }, overflowWrap: { md: "anywhere" } },
          "& .MuiButton-startIcon": { display: { xs: "none", sm: "inline-flex" } } }}>
          {role === "seller" ? <SellerActions order={order} offPage={!visible} onActivityChange={activity} secondaryAction={details} detailTargets={detailTargets} /> :
            <CustomerActions order={order} offPage={!visible} onActivityChange={activity} secondaryAction={details} detailTargets={detailTargets} />}
        </Box>
      </Box>
    </Paper>
  );
});
