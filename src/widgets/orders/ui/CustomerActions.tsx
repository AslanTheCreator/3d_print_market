"use client";

import React, { useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  Box,
  Typography,
  Paper,
  Alert,
} from "@mui/material";
import { Payment, ThumbUp, Cancel, RateReview } from "@mui/icons-material";
import {
  OrderCalculationSummary,
  getOrderPaymentBreakdown,
  ListOrdersModel,
  getCustomerOrderActionFlags,
  customerCancellation,
  cancellationSnapshot,
  useOrderCaseEvidence,
} from "@/entities/order";
import {
  PaymentDialog,
  PaymentReturnNotice,
  useLatestPaymentReturn,
  useOrderPaymentAction,
} from "@/features/order-payment";
import { useOrderReceiptAction } from "@/features/order-receipt";
import { transformToApiError } from "@/shared/lib/errorHandler";
import { CancelOrderDialog } from "./CancelOrderDialog";
import { LeaveReviewDialog } from "./LeaveReviewDialog";
import { OrderRefreshWarning } from "./OrderRefreshWarning";
import { OrderCaseViewDialog } from "./OrderCaseViewDialog";

import { useOrderActionsRecovery, type OrderDetailTargets } from "../model/orderActionsContext";
import { useLeaveReview } from "../model/useLeaveReview";
import { useRetainedMount } from "@/shared/hooks";

interface CustomerActionsProps {
  order: ListOrdersModel;
  secondaryAction?: React.ReactNode;
  offPage?: boolean;
  onActivityChange?: (active: boolean) => void;
  detailTargets?: OrderDetailTargets;
}

export const CustomerActions = ({ order, secondaryAction, offPage = false, onActivityChange, detailTargets }: CustomerActionsProps) => {
  const { actionsAvailable, retry, retryPending } = useOrderActionsRecovery(order.orderId);
  const [cancelConsent, setCancelConsent] = useState<string | null>(null);
  const cancelMode = customerCancellation(order);
  const evidence = useOrderCaseEvidence(order.orderId);
  const knownOpen = evidence?.open[0]?.orderCase;
  const conflicts = !!knownOpen || !!evidence?.incomplete || !!evidence?.cancelled;
  const [viewCaseId, setViewCaseId] = useState<number | null>(null);
  const { returned } = useLatestPaymentReturn(order);
  const knownRequest = knownOpen?.kind === "CANCELLATION_REQUEST";
  const canCancel = !!knownOpen || cancelMode === "direct" || cancelMode === "request";
  const [reviewDialogOpen, setReviewDialogOpen] = useState(false);
  const review = useLeaveReview({ order, open: reviewDialogOpen, onClose: () => setReviewDialogOpen(false) });

  const paymentAction = useOrderPaymentAction();
  const prepaymentAction = useOrderPaymentAction();
  const receiptAction = useOrderReceiptAction();
  const receiptMounted = useRetainedMount(receiptAction.isOpen);
  const reviewMounted = useRetainedMount(reviewDialogOpen);
  const active = paymentAction.isOpen || prepaymentAction.isOpen || receiptAction.isOpen ||
    reviewDialogOpen || cancelConsent !== null || viewCaseId !== null;
  useLayoutEffect(() => { onActivityChange?.(active); }, [active, onActivityChange]);
  const openAction = (open: () => void) => {
    onActivityChange?.(true);
    open();
  };
  const receiptErrorMessage = receiptAction.mutation.error
    ? transformToApiError(receiptAction.mutation.error).message
    : null;
  const isReceiptStatusCurrent = order.actualStatus === "ON_THE_WAY";
  const {
    canPay,
    canPrePay,
    canConfirmReceipt,
  } = getCustomerOrderActionFlags(order.actualStatus);

  const calculation = getOrderPaymentBreakdown(order);
  const paymentBlock = canPay ? calculation.paymentBlock : canPrePay ? calculation.prepaymentSubmitBlock : null;
  const coveredPaymentStage = (canPay || canPrePay) && calculation.fullyCovered;

  const handleConfirmReceipt = () => {
    if (!actionsAvailable || conflicts || receiptAction.mutation.isPending || !isReceiptStatusCurrent) {
      return;
    }

    receiptAction.mutation.mutate(
      {
        orderId: order.orderId,
      },
      {
        onSuccess: () => {
          receiptAction.close();
        },
      },
    );
  };

  const primaryAction = (detail = false) => coveredPaymentStage || conflicts ? null : canPay
    ? (
        <Button
          variant="contained"
          color="primary"
          startIcon={<Payment />}
          disabled={!actionsAvailable || detail && !detailTargets?.available || !!paymentBlock || !!knownOpen || evidence?.incomplete || evidence?.cancelled}
          onClick={() => openAction(paymentAction.open)}
          size="small"
          fullWidth={true}
        >
          {returned ? "Загрузить новый чек" : "Подтвердить оплату"}
        </Button>
      )
    : canPrePay
      ? (
          <Button
            variant="contained"
            color="primary"
            startIcon={<Payment />}
            disabled={!actionsAvailable || detail && !detailTargets?.available || !!paymentBlock || !!knownOpen || evidence?.incomplete || evidence?.cancelled}
            onClick={() => openAction(prepaymentAction.open)}
            size="small"
            fullWidth={true}
          >
            {returned ? "Загрузить новый чек" : "Подтвердить предоплату"}
          </Button>
        )
      : canConfirmReceipt
        ? (
            <Button
              variant="contained"
              color="success"
              startIcon={<ThumbUp />}
              onClick={() => openAction(receiptAction.open)}
              disabled={!actionsAvailable || detail && !detailTargets?.available || receiptAction.mutation.isPending}
              size="small"
              fullWidth={true}
            >
              {receiptAction.mutation.isPending
                ? "Подтверждение..."
                : "Подтвердить получение"}
            </Button>
          )
        : review.canLeaveReview
          ? (
              <Button
                variant={detail ? "outlined" : "contained"}
                color="primary"
                startIcon={<RateReview />}
                disabled={!actionsAvailable || detail && !detailTargets?.available}
                onClick={() => openAction(() => setReviewDialogOpen(true))}
                size="small"
                fullWidth={true}
                sx={(theme) => detail ? { color: "text.secondary", borderColor: "divider" } : ({
                  [theme.breakpoints.up("md")]: {
                    bgcolor: "transparent", color: "text.secondary", boxShadow: "none", border: "1px solid", borderColor: "divider",
                    "&:hover": { bgcolor: "action.hover", boxShadow: "none" },
                    "&.Mui-disabled": { bgcolor: "transparent", color: "action.disabled" },
                  },
                })}
              >
                Оставить отзыв
              </Button>
            )
          : null;

  const cancel = (detail = false) => canCancel && <Button variant={detail ? "outlined" : "text"}
    color={detail ? "primary" : "error"} startIcon={detail ? undefined : <Cancel />}
    disabled={!knownOpen && (!actionsAvailable || detail && !detailTargets?.available)}
    onClick={() => openAction(() => knownOpen?.id != null ? setViewCaseId(knownOpen.id) : setCancelConsent(cancellationSnapshot(order)))}
    size="small" sx={detail ? { minHeight: 44, width: { xs: "100%", md: "auto" } } : { px: 0.5, ...(secondaryAction && { color: "text.secondary" }) }}>
    {knownRequest ? "Запрос отмены открыт" : knownOpen ? "Открытое обращение" : evidence?.cancelled ? "Проверить отмену" : cancelMode === "request" ? "Запросить отмену" : detail ? "Отменить заказ" : "Отменить"}
  </Button>;
  const reviewRecovery = <>
    {review.isChecking && <Typography variant="caption" role="status">Проверяем состояние отзыва…</Typography>}
    {review.needsCheck && <Button sx={{ minHeight: 44 }} onClick={() => void review.checkResult()}>Проверить состояние отзыва</Button>}
  </>;

  return (
    <>
      <Stack spacing={{ xs: 0.75, md: 0.5 }} sx={{ alignItems: { md: "flex-end" }, minWidth: 0 }}>
        {!offPage && returned && <PaymentReturnNotice reason={returned.reason} />}
        {!offPage && primaryAction()}
        {!offPage && cancelMode === "reconcile" && <Typography variant="caption">Для отмены требуется сверка данных заказа.</Typography>}
        {!offPage && paymentBlock && <Typography variant="caption">{paymentBlock}</Typography>}
        {!offPage && coveredPaymentStage && <Button disabled={retryPending} onClick={retry}>Обновить заказ</Button>}
        {!offPage && review.publishedHere && <Typography variant="caption">Отзыв оставлен</Typography>}
        {reviewRecovery}

        {!offPage && (secondaryAction || canCancel) && (
          <Box>
            <Stack direction="row" spacing={0.5} flexWrap="wrap" justifyContent={{ xs: "space-between", md: "flex-end" }}>
              {cancel()}

              {secondaryAction}
            </Stack>
          </Box>
        )}
      </Stack>

      {detailTargets?.warning && returned && createPortal(<PaymentReturnNotice reason={returned.reason} />, detailTargets.warning)}
      {detailTargets?.primary && createPortal(<Stack spacing={0.75} minWidth={0}>
        {primaryAction(true)}
        {paymentBlock && <Typography variant="caption">{paymentBlock}</Typography>}
        {coveredPaymentStage && <Button disabled={retryPending} onClick={retry}>Обновить заказ</Button>}
        {review.publishedHere && <Typography variant="caption">Отзыв оставлен</Typography>}
        {reviewRecovery}
      </Stack>, detailTargets.primary)}
      {detailTargets?.problem && (canCancel || cancelMode === "reconcile") && createPortal(
        <Stack data-order-problem-content spacing={0.5} direction={{ xs: "column", md: "row" }} flexWrap="wrap" alignItems={{ md: "center" }}>
          {cancel(true)}
          {cancelMode === "reconcile" && <><Typography variant="caption">Для отмены требуется сверка данных заказа.</Typography>
            <Button disabled={retryPending} onClick={retry}>Обновить данные</Button></>}
        </Stack>, detailTargets.problem)}

      <PaymentDialog
        actionsAvailable={actionsAvailable && !conflicts}
        onRetry={retry}
        retryPending={retryPending}
        open={paymentAction.isOpen}
        onClose={paymentAction.close}
        order={order}
        paymentType="payment"
        recoveryTarget={detailTargets?.primary}
      />

      <PaymentDialog
        actionsAvailable={actionsAvailable && !conflicts}
        onRetry={retry}
        retryPending={retryPending}
        open={prepaymentAction.isOpen}
        onClose={prepaymentAction.close}
        order={order}
        paymentType="prepayment"
        recoveryTarget={detailTargets?.primary}
      />

      {receiptMounted && <Dialog
        open={receiptAction.isOpen}
        onClose={() => {
          if (!receiptAction.mutation.isPending) {
            receiptAction.close();
          }
        }}
        maxWidth="sm"
        fullWidth
        PaperProps={{
          sx: { borderRadius: 2 },
        }}
      >
        <DialogTitle>Подтвердить получение заказа</DialogTitle>
        <DialogContent>
          <Paper variant="outlined" sx={{ p: 2, mb: 2.5, bgcolor: "grey.50" }}>
            <Typography variant="subtitle2" gutterBottom>
              Заказ #{order.orderId}
            </Typography>
            <Typography variant="body2" color="text.secondary" gutterBottom>
              {order.product.name}
            </Typography>
            <OrderCalculationSummary order={order} />
          </Paper>

          <Typography variant="body2" color="text.secondary">
            Подтвердите получение, если заказ доставлен и всё в порядке.
          </Typography>

          {receiptErrorMessage && (
            <Alert severity="error" sx={{ mt: 2 }}>
              Не удалось подтвердить получение: {receiptErrorMessage}
            </Alert>
          )}

          <OrderRefreshWarning orderId={order.orderId} />

          {!isReceiptStatusCurrent && (
            <Alert severity="info" sx={{ mt: 2 }}>
              Статус заказа уже обновился. Закройте диалог и проверьте
              актуальный этап заказа.
            </Alert>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 3 }}>
          <Button
            onClick={receiptAction.close}
            disabled={receiptAction.mutation.isPending}
          >
            Отмена
          </Button>
          <Button
            onClick={handleConfirmReceipt}
            variant="contained"
            color="success"
            disabled={
              receiptAction.mutation.isPending || !actionsAvailable || conflicts || !isReceiptStatusCurrent
            }
          >
            Подтвердить получение
          </Button>
        </DialogActions>
      </Dialog>}

      <CancelOrderDialog
        open={cancelConsent !== null}
        consent={cancelConsent}
        onConsent={() => setCancelConsent(cancellationSnapshot(order))}
        onClose={() => setCancelConsent(null)}
        order={order}
        userRole="customer"
        recoveryTarget={detailTargets?.problem}
      />

      {reviewMounted && <LeaveReviewDialog
        orderId={order.orderId}
        product={order.product}
        review={review}
      />}
      {viewCaseId !== null && <OrderCaseViewDialog order={order} caseId={viewCaseId} role="customer" onClose={() => setViewCaseId(null)} />}
    </>
  );
};
