"use client";

import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  IconButton,
  Paper,
  Stack,
  Typography,
} from "@mui/material";
import {
  Close,
  EmailOutlined,
  LocalShippingOutlined,
  LocationOnOutlined,
  PersonOutline,
  PhoneOutlined,
} from "@mui/icons-material";
import {
  OrderCalculationSummary,
  OrderDeliverySnapshot,
  OrderDeliveryTermsHistory,
  casesAllowDelivery,
  hasTermsVersion,
  OrderStatusChip,
  shouldShowTrackingForRole,
  type ListOrdersModel,
} from "@/entities/order";
import {
  formatOrderDate,
  getOrderPeerLabel,
  type OrdersUserRole,
} from "../model/dashboardOrders";
import {
  CopyableOrderDetail,
  OrderDetailsSection,
} from "./OrderDetailsSection";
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
}

export const OrderDetailsDialog = ({
  open,
  onClose,
  order,
  userRole,
  casesState,
}: OrderDetailsDialogProps) => {
  const { retry, retryPending, actionsAvailable, missing } = useOrderActionsRecovery(order.orderId);
  const peerLabel = getOrderPeerLabel(userRole);
  const showTracking = shouldShowTrackingForRole(
    order.actualStatus,
    userRole,
  );

  return (
    <Dialog
      open={open}
      onClose={onClose}
      fullWidth
      maxWidth="md"
      aria-labelledby="order-details-title"
      PaperProps={{
        sx: {
          m: { xs: 0, md: 4 },
          width: { xs: "100%", md: "calc(100% - 64px)" },
          maxWidth: { xs: "none", md: 900 },
          height: { xs: "100dvh", md: "auto" },
          maxHeight: { xs: "100dvh", md: "calc(100% - 64px)" },
          borderRadius: { xs: 0, md: 2.5 },
          pt: { xs: "env(safe-area-inset-top, 0px)", md: 0 },
          pb: { xs: "env(safe-area-inset-bottom, 0px)", md: 0 },
        },
      }}
    >
      <DialogTitle id="order-details-title" sx={{ pr: 7 }}>
        <Stack spacing={0.75}>
          <Typography variant="h6" fontWeight={800}>
            Детали заказа №{order.orderId}
          </Typography>
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
            <OrderStatusChip status={order.actualStatus} />
            <Typography variant="caption" color="text.secondary">
              Создан {formatOrderDate(order.createdAt)}
            </Typography>
          </Stack>
        </Stack>
        <IconButton
          onClick={onClose}
          aria-label="Закрыть детали заказа"
          sx={{ position: "absolute", right: 12, top: 12 }}
        >
          <Close />
        </IconButton>
      </DialogTitle>

      <DialogContent dividers sx={{ bgcolor: "grey.50" }}>
        <Stack spacing={2}>
          {missing && <OrderRefreshWarning orderId={order.orderId} />}
          <Paper variant="outlined" sx={{ p: { xs: 1.5, sm: 2 }, borderRadius: 2 }}>
            <OrderProductPreview
              order={order}
              userRole={userRole}
              imageSize={84}
              nameLines="all"
              zoomable
            />
            <Divider sx={{ my: 1.5 }} />
            <Box data-testid="order-payment-breakdown">
              <OrderCalculationSummary order={order} onRefresh={retry} refreshDisabled={retryPending} />
            </Box>
          </Paper>

          <Box
            sx={{
              display: "grid",
              gridTemplateColumns: { xs: "1fr", md: "repeat(2, minmax(0, 1fr))" },
              gap: 2,
            }}
          >
            <OrderDetailsSection
              title="Контакты"
              icon={<PersonOutline />}
              testId="order-contacts"
            >
              <Typography variant="caption" color="text.secondary">
                {peerLabel}
              </Typography>
              <CopyableOrderDetail
                label="Логин"
                value={order.userInfo.login ?? ""}
                icon={<PersonOutline fontSize="small" />}
              />
              <CopyableOrderDetail
                label="Телефон"
                value={order.userInfo.phoneNumber ?? ""}
                icon={<PhoneOutlined fontSize="small" />}
              />
              <CopyableOrderDetail
                label="Email"
                value={order.userInfo.mail ?? ""}
                icon={<EmailOutlined fontSize="small" />}
              />
            </OrderDetailsSection>

            <OrderDetailsSection
              title="Доставка"
              icon={<LocalShippingOutlined />}
              testId="order-delivery"
            >
              <Stack direction="row" spacing={1} alignItems="flex-start">
                <LocationOnOutlined
                  fontSize="small"
                  sx={{ color: "text.secondary", mt: 0.25 }}
                />
                <OrderDeliverySnapshot order={order} />
              </Stack>
              {userRole === "seller" && <DeliveryTermsEditor key={order.orderId} order={order} context={{ role: "seller" }}
                available={actionsAvailable && casesState.history.isSuccess && casesAllowDelivery(casesState.history.data, order.orderId)} />}
              {userRole === "customer" && hasTermsVersion(order.termsVersion) &&
                <Typography variant="caption">Версия условий: {order.termsVersion}</Typography>}
              <OrderDeliveryTermsHistory context={{ role: userRole }} orderId={order.orderId} currency={order.calculation?.currency} />

            </OrderDetailsSection>
          </Box>

          {showTracking && <OrderTracking deliveryUrl={order.deliveryUrl ?? ""} />}

          <OrderCasesSection key={order.orderId} order={order} state={casesState} userRole={userRole} />

          <OrderHistory order={order} />
        </Stack>
      </DialogContent>

      <DialogActions sx={{ px: 3, py: 2 }}>
        <Button onClick={onClose} variant="contained">
          Закрыть
        </Button>
      </DialogActions>
    </Dialog>
  );
};
