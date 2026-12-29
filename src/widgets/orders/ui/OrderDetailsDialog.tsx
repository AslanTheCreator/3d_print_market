"use client";

import { Box, Dialog, DialogContent, DialogTitle, IconButton, Stack, Typography } from "@mui/material";
import { Close, EmailOutlined, PersonOutline, PhoneOutlined, LocalShippingOutlined } from "@mui/icons-material";
import type { RefCallback } from "react";
import { OrderDetailCalculation, OrderDeliverySnapshot, OrderDeliveryTermsHistory, casesAllowDelivery,
  OrderStatusChip, shouldShowTrackingForRole, type ListOrdersModel } from "@/entities/order";
import { formatOrderDate, type OrderListSignal, type OrdersUserRole } from "../model/dashboardOrders";
import { CopyableOrderDetail, OrderDetailsSection } from "./OrderDetailsSection";
import { OrderHistory } from "./OrderHistory";
import { OrderCasesSection } from "./OrderCasesSection";
import type { useOrderCaseHistory } from "../model/useOrderCaseHistory";
import { OrderProductPreview } from "./OrderProductPreview";
import { useOrderActionsRecovery } from "../model/orderActionsContext";
import { OrderTracking } from "./OrderTracking";
import { DeliveryTermsEditor } from "@/features/order-delivery-terms";
import { OrderRefreshWarning } from "./OrderRefreshWarning";

interface OrderDetailsDialogProps {
  open: boolean;
  onClose: () => void;
  order: ListOrdersModel;
  userRole: OrdersUserRole;
  casesState: ReturnType<typeof useOrderCaseHistory>;
  signal?: OrderListSignal;
  primaryRef: RefCallback<HTMLDivElement>;
  problemRef: RefCallback<HTMLDivElement>;
  warningRef: RefCallback<HTMLDivElement>;
}

export const OrderDetailsDialog = ({ open, onClose, order, userRole, casesState, signal, primaryRef, problemRef, warningRef }: OrderDetailsDialogProps) => {
  const { retry, retryPending, actionsAvailable, missing } = useOrderActionsRecovery(order.orderId);
  const showTracking = shouldShowTrackingForRole(order.actualStatus, userRole);
  const { history } = casesState;
  const deliveryAvailable = actionsAvailable && history.isSuccess && casesAllowDelivery(history.data, order.orderId);
  const deliveryReadState = history.isError ? "error" : history.isFetching || history.isPending ? "checking" :
    history.data?.some(item => item.orderCase?.state === "OPEN") ? "open" : !deliveryAvailable ? "unavailable" : undefined;

  return <Dialog open={open} onClose={onClose} fullWidth maxWidth="md" aria-labelledby="order-details-title"
    PaperProps={{ sx: {
      m: { xs: 0, md: 4 }, width: { xs: "100%", md: "calc(100% - 64px)" },
      maxWidth: { xs: "none", md: 840 }, height: { xs: "100dvh", md: "auto" },
      maxHeight: { xs: "100dvh", md: "calc(100% - 64px)" }, borderRadius: { xs: 0, md: 2.5 },
      pt: { xs: "env(safe-area-inset-top, 0px)", md: 0 }, pb: { xs: "env(safe-area-inset-bottom, 0px)", md: 0 },
    } }}>
    <DialogTitle id="order-details-header" component="div" sx={{ px: 1.5, py: 0, display: "grid", columnGap: 0.75, alignItems: "center",
      gridTemplateColumns: { xs: "minmax(0, 1fr) auto", md: "minmax(0, 1fr) auto auto" },
      gridTemplateAreas: { xs: '"title close" "status status"', md: '"title status close"' } }}>
      <Stack spacing={0.25} sx={{ gridArea: "title", py: 1.25, minWidth: 0 }}>
        <Typography id="order-details-title" component="h2" variant="h6" fontWeight={700} fontSize={20}>Детали заказа №{order.orderId}</Typography>
        <Typography variant="caption" color="text.secondary">{formatOrderDate(order.createdAt)}</Typography>
      </Stack>
      <Box sx={{ gridArea: "status", px: { xs: 1.5, md: 0 }, mx: { xs: -1.5, md: 0 }, py: { xs: 1, md: 0 },
        borderTop: { xs: 1, md: 0 }, borderColor: "divider", bgcolor: { xs: "grey.100", md: "transparent" } }}>
        <OrderStatusChip status={order.actualStatus} />
      </Box>
      <IconButton onClick={onClose} aria-label="Закрыть детали заказа" sx={{ gridArea: "close", width: 44, height: 44 }}><Close /></IconButton>
    </DialogTitle>
    <DialogContent dividers sx={{ px: 1.5, pt: { xs: 0.5, md: 1.5 }, pb: 1.5, borderColor: "divider", bgcolor: { xs: "grey.100", md: "background.paper" }, overflowWrap: "anywhere",
      "& .MuiButton-root": { minHeight: 44, fontSize: 14, fontWeight: 600 },
      "& .MuiButton-root[data-order-detail-disclosure]": { fontSize: 16 },
      "& .MuiTypography-body2": { fontSize: 14, lineHeight: 1.5 },
      "& .MuiTypography-subtitle1": { fontSize: 16, lineHeight: 1.5 },
      "& .MuiTypography-caption": { fontSize: 12, lineHeight: 1.5 } }}>
      <Stack spacing={1.5} minWidth={0}>
        {(missing || !actionsAvailable && !casesState.blocked) && <OrderRefreshWarning orderId={order.orderId} />}
        <OrderCasesSection key={order.orderId} order={order} state={casesState} userRole={userRole} signal={signal}
          primaryRef={primaryRef} problemRef={problemRef} warningRef={warningRef}
          product={<OrderProductPreview order={order} userRole={userRole} imageSize={80} showOrderId={false} showCategory={false} nameLines="all" zoomable participantDetails />}
          calculation={<Box data-testid="order-payment-breakdown" data-terms-version={order.termsVersion ?? undefined}><OrderDetailCalculation order={order} onRefresh={retry} refreshDisabled={retryPending} actionPanel /></Box>}
          delivery={<OrderDetailsSection title="Доставка" testId="order-delivery" icon={<LocalShippingOutlined fontSize="small" />}>
            <OrderDeliverySnapshot order={order} participantDetails />
            {showTracking && <OrderTracking deliveryUrl={order.deliveryUrl ?? ""} />}
            {userRole === "seller" && <DeliveryTermsEditor key={order.orderId} order={order} context={{ role: "seller" }}
              available={deliveryAvailable} participantReadState={deliveryReadState} />}
            <OrderDeliveryTermsHistory context={{ role: userRole }} orderId={order.orderId} currency={order.calculation?.currency} sellerId={order.product.sellerId} />
          </OrderDetailsSection>}
          contacts={<OrderDetailsSection title={userRole === "customer" ? "Контакты продавца" : "Контакты покупателя"} testId="order-contacts" collapsible compact icon={<PersonOutline fontSize="small" />}>
            <CopyableOrderDetail label="Логин" value={order.userInfo.login ?? ""} icon={<PersonOutline fontSize="small" />} />
            <CopyableOrderDetail label="Телефон" value={order.userInfo.phoneNumber ?? ""} icon={<PhoneOutlined fontSize="small" />} />
            <CopyableOrderDetail label="Email" value={order.userInfo.mail ?? ""} icon={<EmailOutlined fontSize="small" />} />
          </OrderDetailsSection>}
          orderHistory={<OrderHistory order={order} />}
        />
      </Stack>
    </DialogContent>
  </Dialog>;
};
