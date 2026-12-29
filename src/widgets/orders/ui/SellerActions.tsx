"use client";

import React, { useCallback, useLayoutEffect, useState } from "react";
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
  offPage?: boolean;
  onActivityChange?: (active: boolean) => void;
}

export const SellerActions = ({ order, secondaryAction, offPage = false, onActivityChange }: SellerActionsProps) => {
  const [shippingDialogOpen, setShippingDialogOpen] = useState(false);
  const { actionsAvailable, retry, retryPending } = useOrderActionsRecovery(order.orderId);
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false);
  const [viewCaseId, setViewCaseId] = useState<number | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const evidence = useOrderCaseEvidence(order.orderId);
  const knownOpen = evidence?.open[0]?.orderCase;
  const conflicts = !!knownOpen || !!evidence?.incomplete || !!evidence?.cancelled;

  const cancelAction = useOrderCancelAction({ order, userRole: "seller" });
  const promoAction = useBuyerCancellation(order, cancelDialogOpen, "seller");
  const cancelBlocked = cancelAction.caseBlocked && !cancelAction.requiresCheck;
  const confirmationAction = useOrderConfirmationAction();
  const confirmationMounted = useRetainedMount(confirmationAction.isOpen);
  const shippingMounted = useRetainedMount(shippingDialogOpen);
  const active = confirmationAction.isOpen || shippingDialogOpen || cancelDialogOpen || viewCaseId !== null || reviewOpen;
  useLayoutEffect(() => { onActivityChange?.(active); }, [active, onActivityChange]);
  const openAction = (open: () => void) => {
    onActivityChange?.(true);
    open();
  };
  const onReviewOpen = useCallback((open: boolean) => {
    if (open) onActivityChange?.(true);
    setReviewOpen(open);
  }, [onActivityChange]);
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
          onClick={() => openAction(confirmationAction.open)}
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
            onClick={() => openAction(() => setShippingDialogOpen(true))}
            size="small"
            fullWidth={true}
          >
            Отправить товар
          </Button>
        )
      : null;

  return (
    <>
      <Stack spacing={{ xs: 0.75, md: 0.5 }} sx={{ alignItems: { md: "flex-end" }, minWidth: 0 }}>
        {!offPage && !conflicts && primaryAction}
        <SellerPaymentReview order={order} available={actionsAvailable && !conflicts} blockedByCase={conflicts} onOpen={onReviewOpen} offPage={offPage} />
        {offPage && order.actualStatus === "BOOKED" && !order.promotion && !promoAction.hasPromoState && cancelAction.requiresCheck && !cancelDialogOpen &&
          <Button disabled={cancelAction.isPending} onClick={() => void cancelAction.checkResult()}>Проверить результат отмены</Button>}
        {!offPage && knownOpen?.id != null && <Button variant="outlined" color="warning" sx={{ minHeight: 44 }}
          onClick={() => openAction(() => setViewCaseId(knownOpen.id!))}>{knownOpen.kind === "CANCELLATION_REQUEST" ? "Запрос отмены открыт" : "Открытое обращение"}</Button>}

        {!offPage && (secondaryAction || canCancel) && (
          <Box sx={{ display: "flex", justifyContent: { xs: "space-between", md: "flex-end" }, flexWrap: "wrap", gap: { md: 0.5 } }}>
            {canCancel && !conflicts && <Button
              variant="text"
              color="error"
              startIcon={<Cancel />}
              disabled={!actionsAvailable || cancelBlocked}
              onClick={() => { if (!cancelBlocked) openAction(() => setCancelDialogOpen(true)); }}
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
