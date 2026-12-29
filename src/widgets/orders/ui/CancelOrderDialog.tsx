"use client";
import React, { useRef, useState } from "react";
import { createPortal } from "react-dom";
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
  OrderCalculationSummary, getOrderStatusMeta, promoCancellationMode,
  cancellationSnapshot, customerCancellation, useOrderCasesQuery, useOrderCaseEvidence, caseMatchesParty, OrderCasePartyConflict, type OrderCaseParty, type CustomerCancellation, type OrderCaseDetail,
  type ListOrdersModel,
} from "@/entities/order";
import { useBuyerCancellation, useOrderCancelAction } from "@/features/order-cancel";
import { OrderRefreshWarning } from "./OrderRefreshWarning";
import { useOrderActionsAvailable } from "../model/orderActionsContext";
import { useOrderDialogLifecycle } from "../model/useOrderDialogLifecycle";
import { OrderCaseInformation } from "./OrderCaseViewDialog";
import { useOrderCaseParty } from "../model/useOrderCaseParty";
import { usePrivateScope } from "@/shared/lib/query";
import { useRetainedMount } from "@/shared/hooks";
type UserRole = "seller" | "customer";

interface CancelOrderDialogProps {
  open: boolean;
  onClose: () => void;
  order: ListOrdersModel;
  userRole: UserRole;
  consent?: string | null;
  onConsent?: () => void;
  recoveryTarget?: HTMLElement | null;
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
  const mounted = useRetainedMount(props.open || action.requiresCheck);
  return mounted ? <BuyerCancelForm {...props} action={action} /> : null;
}

function BuyerCancelForm({ action, ...props }: CancelOrderDialogProps & { action: ReturnType<typeof useBuyerCancellation> }) {
  const party = useOrderCaseParty(props.order, props.userRole)!;
  const history = useOrderCasesQuery(props.open ? props.order.orderId : null, party.buyerId != null, party);
  const matchingParticipants = history.data?.every(detail => caseMatchesParty(detail, party));
  const mode = matchingParticipants === false || action.needsCaseSync ? "reconcile" : customerCancellation(props.order, history.data);
  return <CancelForm {...props} cancelOrderAction={action} mode={mode} ready={history.isSuccess && !history.isFetching}
    openCase={history.data?.find(d => d.orderCase?.state === "OPEN")}
    party={party} partyConflict={matchingParticipants === false || history.error instanceof OrderCasePartyConflict} historyError={history.isError} retryHistory={() => void Promise.all([history.refetch(), action.refreshOrder()])} />;
}

function SellerCancelWithAction(props: CancelOrderDialogProps) {
  const action = useOrderCancelAction(props);
  const promoAction = useBuyerCancellation(props.order, props.open, "seller");
  const free = props.order.actualStatus === "ASSEMBLING" && promoCancellationMode(props.order, "seller") === "direct";
  return <SellerCancelDialog {...props} cancelOrderAction={props.order.promotion || promoAction.hasPromoState || free ? promoAction : action} />;
}

type CancelAction = ReturnType<typeof useBuyerCancellation> | Omit<ReturnType<typeof useOrderCancelAction>, "caseBlocked">;

export function SellerCancelDialog(props: CancelOrderDialogProps & { cancelOrderAction: CancelAction }) {
  const mounted = useRetainedMount(props.open || props.cancelOrderAction.requiresCheck);
  return mounted ? <SellerCancelForm {...props} /> : null;
}

function SellerCancelForm(props: CancelOrderDialogProps & { cancelOrderAction: CancelAction }) {
  const party = useOrderCaseParty(props.order, props.userRole)!;
  const history = useOrderCasesQuery(props.open ? props.order.orderId : null, party.buyerId != null, party);
  const mode = "proposal" in props.cancelOrderAction ? promoCancellationMode(props.order, "seller") :
    props.order.actualStatus === "BOOKED" ? "direct" : "unavailable";
  return <CancelForm {...props} ready={history.isSuccess && !history.isFetching} mode={mode}
    openCase={history.data?.find(detail => detail.orderCase?.state === "OPEN")}
    party={party} partyConflict={history.error instanceof OrderCasePartyConflict || !!history.data?.some(row => !caseMatchesParty(row, party))}
    historyError={history.isError} retryHistory={() => void history.refetch()} />;
}

const CancelForm = ({ open, onClose, order, userRole, consent, onConsent, cancelOrderAction, ready, mode, openCase, historyError, retryHistory, party, partyConflict, recoveryTarget }:
  CancelOrderDialogProps & { cancelOrderAction: CancelAction; ready: boolean; mode: CustomerCancellation;
    openCase?: OrderCaseDetail; historyError?: boolean; retryHistory?: () => void; party: OrderCaseParty; partyConflict: boolean }) => {
  const actionsAvailable = useOrderActionsAvailable(order.orderId);
  const scope = usePrivateScope();
  const evidence = useOrderCaseEvidence(order.orderId);
  const detected = openCase ?? evidence?.open[0];
  const viewKey = JSON.stringify([scope.id, order.orderId, open]);
  const [view, setView] = useState<{ key: string; detail?: OrderCaseDetail }>({ key: viewKey });
  if (view.key !== viewKey) {
    setView({ key: viewKey });
  } else if (open && detected && !view.detail && !partyConflict && caseMatchesParty(detected, party)) {
    setView({ key: viewKey, detail: detected });
  }
  const viewCase = view.key === viewKey ? view.detail : undefined;
  const viewed = viewCase && (evidence?.resolved.find(detail => detail.orderCase?.id === viewCase.orderCase?.id) ??
    (openCase?.orderCase?.id === viewCase.orderCase?.id ? openCase : undefined) ?? viewCase);
  const conflict = partyConflict || !party.buyerId || (!!detected && !caseMatchesParty(detected, party)) ||
    (!!viewed && !caseMatchesParty(viewed, party));
  const viewing = !!viewed || !!detected || conflict;
  const lock = useRef(false);
  const buyer = userRole === "customer";
  const promoAction = "proposal" in cancelOrderAction ? cancelOrderAction : undefined;
  const proposal = promoAction?.proposal;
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
  const canCancel = !viewing && !proposal && ready && consentCurrent && actionsAvailable && !cancelOrderAction.reviewBlocked && (mode === "direct" || request) && !cancelOrderAction.isAccepted && !cancelOrderAction.requiresCheck && reason.trim().length >= minimum && !cancelOrderAction.isPending;

  const confirmGroup = async (kind: "direct" | "request") => {
    if (viewing || !promoAction || !proposal || !open || !actionsAvailable || lock.current || cancelOrderAction.isPending ||
        (kind === "direct" ? !proposal.canConfirm : !proposal.canRequest)) return;
    lock.current = true;
    const generation = lifecycle.generation;
    try { await promoAction.confirmProposal(kind, () => { if (lifecycle.isCurrent(generation)) onClose(); }); }
    finally { lock.current = false; }
  };

  const handleCheckResult = () => {
    const generation = lifecycle.generation;
    void cancelOrderAction.checkResult(() => {
      if (lifecycle.isCurrent(generation)) onClose();
    });
  };
  const recoveryButton = !open && (buyer || order.actualStatus !== "BOOKED" || promoAction?.hasPromoState) && cancelOrderAction.requiresCheck &&
    <Button disabled={cancelOrderAction.isPending} onClick={handleCheckResult}>Проверить результат отмены</Button>;

  return (
    <>
      {recoveryButton}
      {recoveryTarget && recoveryButton && createPortal(<Stack data-order-problem-content spacing={0.75}>
        {cancelOrderAction.recoveryMessage && <Typography variant="body2" color="text.secondary">{cancelOrderAction.recoveryMessage}</Typography>}
        {recoveryButton}
      </Stack>, recoveryTarget)}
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
            <Typography variant="h6">{viewing || mode === "open" ? "Открытое обращение" : request ? "Запрос отмены заказа" : "Отмена заказа"}</Typography>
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

      <Box component={viewing ? "div" : "form"} onSubmit={(event: React.FormEvent) => { event.preventDefault(); void handleCancel(); }}
        sx={{ display: "flex", flexDirection: "column", minHeight: 0 }}>
      <DialogContent>
        <OrderRefreshWarning orderId={order.orderId} />
        {!buyer && mode === "unavailable" && <Alert severity="warning" sx={{ mb: 2 }}>Статус или условия заказа изменились. Прямая отмена недоступна.</Alert>}
        {!ready && <Alert severity="info">{historyError ? "Не удалось загрузить обращения." : "Проверяем обращения заказа…"}
          {historyError && <Button onClick={retryHistory}>Повторить чтение</Button>}</Alert>}
        {buyer && mode === "open" && !conflict && <Alert severity="info">{openCase?.orderCase?.kind === "CANCELLATION_REQUEST"
          ? "Запрос отмены открыт. Решение принимает администратор." : "По заказу открыто другое обращение."} {openCase?.orderCase?.openingComment}</Alert>}
        {buyer && mode === "reconcile" && <Alert severity="warning">Для отмены требуется сверка данных заказа. <Button onClick={retryHistory}>Обновить данные</Button></Alert>}
        {buyer && !consentCurrent && <Alert severity="info">Условия изменились.
          {(mode === "direct" || request) && <Button onClick={onConsent}>Принять новые условия</Button>}</Alert>}
        {cancelOrderAction.recoveryMessage && <Alert severity="warning" sx={{ mb: 2 }} action={cancelOrderAction.requiresCheck && <Button disabled={cancelOrderAction.isPending} onClick={handleCheckResult}>Проверить результат</Button>}>{cancelOrderAction.recoveryMessage}</Alert>}
        {viewing ? <Stack spacing={2}>{conflict ? <Alert severity="warning">Участники или номер заказа в обращении требуют сверки.</Alert> :
          viewed && <OrderCaseInformation order={order} detail={viewed} role={userRole} />}
          <Button onClick={retryHistory}>Обновить обращение</Button></Stack> : <>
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

        {proposal && <Stack spacing={1.5} sx={{ mb: 2 }} data-testid="promo-cancel-group">
          <Alert severity="warning">{proposal.phase === "cannot" ? "Сервер отклонил отмену всей группы." :
            "Отдельная отмена нарушает условия промокода. Подтвердите отмену всей группы."}</Alert>
          <Typography>Причина: {proposal.reason}</Typography>
          {proposal.members.map(({ row, historical, eligible }) => <Paper key={row.orderId} variant="outlined" sx={{ p: 1.5, overflowWrap: "anywhere" }}>
            <Typography fontWeight={600}>Заказ №{row.orderId} — {row.product.name}</Typography>
            <Typography variant="body2">{getOrderStatusMeta(row.actualStatus).label} · {historical ? "Не входит в отмену" : eligible ? "Входит в группу" : "Отмена недоступна"}</Typography>
            <OrderCalculationSummary order={row} />
          </Paper>)}
          <Button onClick={() => void promoAction?.refreshProposal()} disabled={cancelOrderAction.isPending}>Обновить состав группы</Button>
          {proposal.canRequest && <Button variant="outlined" disabled={!actionsAvailable || cancelOrderAction.isPending}
            onClick={() => void confirmGroup("request")}>Запросить отмену текущего заказа</Button>}
        </Stack>}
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
                disabled={cancelOrderAction.isPending || !!proposal}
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
          disabled={cancelOrderAction.isPending || !!proposal}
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
          disabled={cancelOrderAction.isPending || !!proposal}
        />
        </>}
      </DialogContent>

      <DialogActions sx={{ px: 3, pb: 3 }}>
        <Button onClick={handleClose} disabled={cancelOrderAction.isPending}>
          Назад
        </Button>
        {!viewing && (proposal ? <Button variant="contained" color="error" disabled={!proposal.canConfirm || !actionsAvailable || cancelOrderAction.isPending}
          onClick={() => void confirmGroup("direct")}>Отменить всю группу</Button> : <Button
          type="submit"
          variant="contained"
          color="error"
          disabled={!canCancel}
          startIcon={cancelOrderAction.isPending ? null : <Cancel />}
        >
          {cancelOrderAction.isPending ? "Отмена..." : request ? "Отправить запрос на отмену" : "Отменить заказ"}
        </Button>)}
      </DialogActions>
      </Box>
    </Dialog>
    </>
  );
};

export default CancelOrderDialog;
