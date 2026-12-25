"use client";

import React, { useState } from "react";
import { Button, Stack, Box } from "@mui/material";
import { CheckCircle, LocalShipping, Cancel } from "@mui/icons-material";
import { ListOrdersModel, getSellerOrderActionFlags, promoCancellationMode, useOrderCaseEvidence } from "@/entities/order";
import {
  ConfirmationDialog,
  useOrderConfirmationAction,
} from "@/features/order-confirmation";
import { SellerPaymentReview } from "@/features/order-payment";
import { useBuyerCancellation, useOrderCancelAction } from "@/features/order-cancel";
import { SellerCancelDialog } from "./CancelOrderDialog";
import ShippingDialog from "./ShippingDialog";
import { OrderCaseViewDialog } from "./OrderCaseViewDialog";
import { useRetainedMount } from "@/shared/hooks";

import { useOrderActionsRecovery } from "../model/orderActionsContext";

interface SellerActionsProps {
  order: ListOrdersModel;
  secondaryAction?: React.ReactNode;
}

export const SellerActions = ({ order, secondaryAction }: SellerActionsProps) => {
  const [shippingDialogOpen, setShippingDialogOpen] = useState(false);
  const { actionsAvailable, retry, retryPending } = useOrderActionsRecovery(order.orderId);
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false);
  const [viewCaseId, setViewCaseId] = useState<number | null>(null);
  const evidence = useOrderCaseEvidence(order.orderId);
  const knownOpen = evidence?.open[0]?.orderCase;
  const conflicts = !!knownOpen || !!evidence?.incomplete || !!evidence?.cancelled;

  const cancelAction = useOrderCancelAction({ order, userRole: "seller" });
  const promoAction = useBuyerCancellation(order, cancelDialogOpen, "seller");
  const cancelBlocked = cancelAction.caseBlocked && !cancelAction.requiresCheck;
  const confirmationAction = useOrderConfirmationAction();
  const confirmationMounted = useRetainedMount(confirmationAction.isOpen);
  const shippingMounted = useRetainedMount(shippingDialogOpen);
  const isPreorder = order.product.availability === "PREORDER";
  const { canConfirmOrder, canShipOrder, canCancel: canCancelBooking } =
    getSellerOrderActionFlags(order.actualStatus);
  const canCancelFree = order.actualStatus === "ASSEMBLING" && promoCancellationMode(order, "seller") === "direct";
  const canCancel = canCancelBooking || canCancelFree;

  const primaryAction = canConfirmOrder
    ? (
        <Button
          variant="contained"
          color="primary"
          startIcon={<CheckCircle />}
          onClick={confirmationAction.open}
          disabled={!actionsAvailable || confirmationAction.mutation.isPending}
          size="small"
          fullWidth={true}
        >
          {confirmationAction.mutation.isPending
            ? "Подтверждение..."
            : isPreorder
              ? "Подтвердить предзаказ"
              : "Подтвердить заказ"}
        </Button>
      )
    : canShipOrder
      ? (
          <Button
            variant="contained"
            color="secondary"
            startIcon={<LocalShipping />}
            disabled={!actionsAvailable}
            onClick={() => setShippingDialogOpen(true)}
            size="small"
            fullWidth={true}
          >
            Отправить товар
          </Button>
        )
      : null;

  return (
    <>
      <Stack spacing={0.75}>
        {!conflicts && primaryAction}
        <SellerPaymentReview order={order} available={actionsAvailable && !conflicts} blockedByCase={conflicts} />
        {knownOpen?.id != null && <Button variant="outlined" color="warning" sx={{ minHeight: 44 }}
          onClick={() => setViewCaseId(knownOpen.id!)}>{knownOpen.kind === "CANCELLATION_REQUEST" ? "Запрос отмены открыт" : "Открытое обращение"}</Button>}

        {(secondaryAction || canCancel) && (
          <Box sx={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap" }}>
            {canCancel && !conflicts && <Button
              variant="text"
              color="error"
              startIcon={<Cancel />}
              disabled={!actionsAvailable || cancelBlocked}
              onClick={() => { if (!cancelBlocked) setCancelDialogOpen(true); }}
              size="small"
              sx={{ px: 0.5, ...(secondaryAction && { color: "text.secondary" }) }}
            >
              Отменить
            </Button>}
            {secondaryAction}
          </Box>
        )}
      </Stack>

      {confirmationMounted && <ConfirmationDialog
        actionsAvailable={actionsAvailable && !conflicts}
        onRetry={retry}
        retryPending={retryPending}
        open={confirmationAction.isOpen}
        onClose={confirmationAction.close}
        order={order}
        confirmationMutation={confirmationAction.mutation}
      />}

      {shippingMounted && <ShippingDialog
        open={shippingDialogOpen}
        onClose={() => setShippingDialogOpen(false)}
        order={order}
      />}

      <SellerCancelDialog cancelOrderAction={order.promotion || promoAction.hasPromoState || canCancelFree ? promoAction : cancelAction}
        open={cancelDialogOpen}
        onClose={() => setCancelDialogOpen(false)}
        order={order}
        userRole="seller"
      />
      {viewCaseId !== null && <OrderCaseViewDialog order={order} caseId={viewCaseId} role="seller" onClose={() => setViewCaseId(null)} />}
    </>
  );
};
