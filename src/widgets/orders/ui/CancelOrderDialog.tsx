"use client";
import React, { useRef } from "react";
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  Typography,
  TextField,
  Box,
  Alert,
  Stack,
  IconButton,
  Paper,
  Chip,
} from "@mui/material";
import { Close, Cancel, Warning } from "@mui/icons-material";
import {
  OrderCalculationSummary,
  cancellationSnapshot, customerCancellation, useOrderCasesQuery, type CustomerCancellation, type OrderCaseDetail,
  type ListOrdersModel,
} from "@/entities/order";
import { useBuyerCancellation, useOrderCancelAction } from "@/features/order-cancel";
import { OrderRefreshWarning } from "./OrderRefreshWarning";
import { useOrderActionsAvailable } from "../model/orderActionsContext";
import { useOrderDialogLifecycle } from "../model/useOrderDialogLifecycle";
type UserRole = "seller" | "customer";

interface CancelOrderDialogProps {
  open: boolean;
  onClose: () => void;
  order: ListOrdersModel;
  userRole: UserRole;
  consent?: string | null;
  onConsent?: () => void;
}

// Быстрые причины отмены для удобства
const quickReasons = {
  customer: [
    "Передумал покупать",
    "Нашёл дешевле",
    "Заказал по ошибке",
    "Слишком долгая обработка",
  ],
  seller: [
    "Товар закончился",
    "Ошибка в описании товара",
    "Невозможно выполнить доставку",
    "Подозрительный покупатель",
  ],
};

export const CancelOrderDialog = (props: CancelOrderDialogProps) => props.userRole === "customer"
  ? <BuyerCancelDialog {...props} /> : <SellerCancelWithAction {...props} />;

function BuyerCancelDialog(props: CancelOrderDialogProps) {
  const action = useBuyerCancellation(props.order, props.open);
  const history = useOrderCasesQuery(props.open ? props.order.orderId : null);
  const matchingParticipants = history.data?.every(detail =>
    (detail.buyerId == null || detail.buyerId === action.buyerId) &&
    (detail.sellerId == null || detail.sellerId === props.order.product.sellerId));
  const mode = matchingParticipants === false || action.needsCaseSync ? "reconcile" : customerCancellation(props.order, history.data);
  return <CancelForm {...props} cancelOrderAction={action} mode={mode} ready={history.isSuccess && !history.isFetching}
    openCase={history.data?.find(d => d.orderCase?.state === "OPEN")}
    historyError={history.isError} retryHistory={() => void Promise.all([history.refetch(), action.refreshOrder()])} />;
}

function SellerCancelWithAction(props: CancelOrderDialogProps) {
  const action = useOrderCancelAction(props);
  return <SellerCancelDialog {...props} cancelOrderAction={action} />;
}

export function SellerCancelDialog(props: CancelOrderDialogProps & { cancelOrderAction: ReturnType<typeof useOrderCancelAction> }) {
  return <CancelForm {...props} ready mode={props.order.actualStatus === "BOOKED" ? "direct" : "unavailable"} />;
}

const CancelForm = ({ open, onClose, order, userRole, consent, onConsent, cancelOrderAction, ready, mode, openCase, historyError, retryHistory }:
  CancelOrderDialogProps & { cancelOrderAction: Omit<ReturnType<typeof useOrderCancelAction>, "caseBlocked">; ready: boolean; mode: CustomerCancellation;
    openCase?: OrderCaseDetail; historyError?: boolean; retryHistory?: () => void }) => {
  const actionsAvailable = useOrderActionsAvailable(order.orderId);
  const lock = useRef(false);
  const buyer = userRole === "customer";
  const consentCurrent = !buyer || consent === cancellationSnapshot(order);
  const request = mode === "request";
  const { reason, comment } = cancelOrderAction.draft;
  const setReason = (reason: string) => cancelOrderAction.setDraft({ reason });
  const setComment = (comment: string) => cancelOrderAction.setDraft({ comment });
  const lifecycle = useOrderDialogLifecycle(open, () => {
    cancelOrderAction.resetDraft();
  });

  const handleClose = () => {
    if (lock.current || cancelOrderAction.isPending) return;
    onClose();
  };

  const handleQuickReasonClick = (quickReason: string) => {
    setReason(quickReason);
  };

  const handleCancel = async () => {
    if (lock.current || !canCancel || !open) return;
    lock.current = true;
    const generation = lifecycle.generation;
    try {
      await cancelOrderAction.cancelOrder({
        closureReason: reason.trim(),
        comment: [reason.trim(), comment.trim()].filter(Boolean).join("\n\n"),
      }, () => {
        if (lifecycle.isCurrent(generation)) onClose();
      });
    } finally { lock.current = false; }
  };

  const minimum = buyer ? 1 : 3;
  const canCancel = ready && consentCurrent && actionsAvailable && !cancelOrderAction.reviewBlocked && (mode === "direct" || request) && !cancelOrderAction.isAccepted && !cancelOrderAction.requiresCheck && reason.trim().length >= minimum && !cancelOrderAction.isPending;

  const handleCheckResult = () => {
    const generation = lifecycle.generation;
    void cancelOrderAction.checkResult(() => {
      if (lifecycle.isCurrent(generation)) onClose();
    });
  };

  return (
    <>
      {!open && (buyer || order.actualStatus !== "BOOKED") && cancelOrderAction.requiresCheck && (
        <Button disabled={cancelOrderAction.isPending} onClick={handleCheckResult}>Проверить результат отмены</Button>
      )}
    <Dialog
      open={open}
      TransitionProps={{ onExited: lifecycle.onExited }}
      onClose={handleClose}
      maxWidth="sm"
      fullWidth
      PaperProps={{
        sx: { borderRadius: 2 },
      }}
    >
      <DialogTitle>
        <Stack
          direction="row"
          alignItems="center"
          justifyContent="space-between"
        >
          <Stack direction="row" alignItems="center" spacing={1}>
            <Cancel color="error" />
            <Typography variant="h6">{mode === "open" ? "Открытое обращение" : request ? "Запрос отмены заказа" : "Отмена заказа"}</Typography>
          </Stack>
          <IconButton
            onClick={handleClose}
            size="small"
            aria-label="Закрыть окно отмены заказа"
            disabled={cancelOrderAction.isPending}
          >
            <Close />
          </IconButton>
        </Stack>
      </DialogTitle>

      <Box component="form" onSubmit={event => { event.preventDefault(); void handleCancel(); }}
        sx={{ display: "flex", flexDirection: "column", minHeight: 0 }}>
      <DialogContent>
        <OrderRefreshWarning orderId={order.orderId} />
        {!buyer && order.actualStatus !== "BOOKED" && <Alert severity="warning" sx={{ mb: 2 }}>Статус заказа изменился. Прямая отмена доступна только для забронированного заказа.</Alert>}
        {buyer && !ready && <Alert severity="info">{historyError ? "Не удалось загрузить обращения." : "Проверяем обращения заказа…"}
          {historyError && <Button onClick={retryHistory}>Повторить чтение</Button>}</Alert>}
        {buyer && mode === "open" && <Alert severity="info">{openCase?.orderCase?.kind === "CANCELLATION_REQUEST"
          ? "Запрос отмены открыт. Решение принимает администратор." : "По заказу открыто другое обращение."} {openCase?.orderCase?.openingComment}</Alert>}
        {buyer && mode === "reconcile" && <Alert severity="warning">Для отмены требуется сверка данных заказа. <Button onClick={retryHistory}>Обновить данные</Button></Alert>}
        {buyer && !consentCurrent && <Alert severity="info">Условия изменились.
          {(mode === "direct" || request) && <Button onClick={onConsent}>Принять новые условия</Button>}</Alert>}
        {cancelOrderAction.recoveryMessage && <Alert severity="warning" sx={{ mb: 2 }} action={cancelOrderAction.requiresCheck && <Button disabled={cancelOrderAction.isPending} onClick={handleCheckResult}>Проверить результат</Button>}>{cancelOrderAction.recoveryMessage}</Alert>}
        {/* Информация о заказе */}
        <Paper variant="outlined" sx={{ p: 2, mb: 3, bgcolor: "grey.50" }}>
          <Typography variant="subtitle2" gutterBottom>
            Заказ #{order.orderId}
          </Typography>
          <Typography variant="body2" color="text.secondary" gutterBottom>
            {order.product.name}
          </Typography>
          <OrderCalculationSummary order={order} />
        </Paper>

        {/* Предупреждение */}
        {(mode === "direct" || request) && <Alert severity="warning" icon={<Warning />} sx={{ mb: 3 }}>
          <Typography variant="body2">
            {request ? "Решение принимает администратор. До решения статус заказа сохраняется." : "Отмена необратима. Вторая сторона увидит причину отмены."}
          </Typography>
        </Alert>}

        {/* Быстрые причины */}
        <Box sx={{ mb: 2 }}>
          <Typography variant="subtitle2" gutterBottom>
            Выберите причину или введите свою:
          </Typography>
          <Stack direction="row" flexWrap="wrap" gap={1}>
            {quickReasons[userRole].map((quickReason) => (
              <Chip
                key={quickReason}
                label={quickReason}
                disabled={cancelOrderAction.isPending}
                onClick={() => handleQuickReasonClick(quickReason)}
                variant={reason === quickReason ? "filled" : "outlined"}
                color={reason === quickReason ? "primary" : "default"}
                size="small"
                sx={{ cursor: "pointer", minWidth: 44, minHeight: 44 }}
              />
            ))}
          </Stack>
        </Box>

        {/* Поле причины */}
        <TextField
          fullWidth
          label="Причина отмены"
          placeholder="Укажите причину отмены заказа..."
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          sx={{ mb: 2 }}
          required
          error={reason.length > 0 && reason.trim().length < minimum}
          helperText={
            !buyer && reason.length > 0 && reason.trim().length < minimum
              ? "Минимум 3 символа"
              : "Обязательное поле"
          }
          disabled={cancelOrderAction.isPending}
        />

        {/* Дополнительный комментарий */}
        <TextField
          fullWidth
          multiline
          rows={2}
          label="Дополнительный комментарий (необязательно)"
          placeholder="Можете добавить пояснения..."
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          sx={{ mb: 1 }}
          disabled={cancelOrderAction.isPending}
        />
      </DialogContent>

      <DialogActions sx={{ px: 3, pb: 3 }}>
        <Button onClick={handleClose} disabled={cancelOrderAction.isPending}>
          Назад
        </Button>
        <Button
          type="submit"
          variant="contained"
          color="error"
          disabled={!canCancel}
          startIcon={cancelOrderAction.isPending ? null : <Cancel />}
        >
          {cancelOrderAction.isPending ? "Отмена..." : request ? "Отправить запрос на отмену" : "Отменить заказ"}
        </Button>
      </DialogActions>
      </Box>
    </Dialog>
    </>
  );
};

export default CancelOrderDialog;
