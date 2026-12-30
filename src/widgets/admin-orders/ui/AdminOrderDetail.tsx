"use client";
import { useCallback, useState, type ReactNode } from "react";
import { Alert, Box, Button, IconButton, Paper, Stack, Typography } from "@mui/material";
import { AccountBalanceWalletOutlined, BoltOutlined, Close, CreditCardOutlined, HistoryOutlined, Inventory2Outlined, LocalShippingOutlined, PersonOutline, AttachFileOutlined } from "@mui/icons-material";
import { AdminImages, type ImageMetadata } from "@/entities/image";
import {
  getOrderStatusMeta,
  getOrderStatusActionHint,
  getOrderPaymentBreakdown,
  sortOrderHistories,
  getOrderReviewState,
  OrderProductThumbnail,
  OrderDetailCalculation,
  OrderDetailGroup,
  getOrderCaseImageGroups,
  OrderDeliverySnapshot,
  OrderDeliveryTermsHistory,
  hasAgentId,
  type AdminOrderFilter,
  OrderStatusChip,
  type AdminOrderDto,
} from "@/entities/order";
import { AdminPaymentReview } from "@/features/order-payment";
import { AdminOrderActions } from "@/features/admin-order-action";
import { DeliveryTermsEditor } from "@/features/order-delivery-terms";
import { formatDateTime } from "@/shared/lib";

function WorkspaceSection({ title, icon, children, hideWhenIdle = false }: { title: string; icon: ReactNode; children: ReactNode; hideWhenIdle?: boolean }) {
  return <Paper component="section" variant="outlined" sx={{ borderRadius: 1.5, minWidth: 0, overflowWrap: "anywhere", ...(hideWhenIdle && { "&:not(:has([data-admin-operation-active], button, [role=alert], [role=status]))": { display: "none" } }) }}>
    <Stack direction="row" alignItems="center" gap={1} sx={{ px: 1.5, py: { xs: 0.75, sm: 1 }, bgcolor: "#f7f7fa", borderBottom: 1, borderColor: "divider", borderTopLeftRadius: 12, borderTopRightRadius: 12 }}>
      {icon}<Typography component="h3" fontSize={{ xs: 16, sm: 17 }} fontWeight={700}>{title}</Typography>
    </Stack>
    <Stack spacing={0.75} sx={{ p: { xs: 1, sm: 1.5 }, minWidth: 0, "& [data-order-detail-disclosure]": { minHeight: 44 } }}>{children}</Stack>
  </Paper>;
}

function ProofSummary({ id, title, session }: { id: number; title: string; session: number | null }) {
  const [issue, setIssue] = useState(false);
  return <Box sx={{ display: "grid", gridTemplateColumns: issue ? "minmax(0, 1fr)" : "104px minmax(0, 1fr)", alignItems: "start", gap: 1.5 }}>
    <AdminImages ids={[id]} session={session} compact singleKnownFile viewerLabel="Подтверждение оплаты" onIssueChange={setIssue} />
    <Stack spacing={0.25} minWidth={0}>
      <Typography variant="body2" fontWeight={600}>{title}</Typography>
      <Typography variant="caption" color="text.secondary">Файл #{id}</Typography>
      {!issue && <Typography variant="caption" color="text.secondary">Откройте чек по миниатюре.</Typography>}
    </Stack>
  </Box>;
}
const safeUrl = (value: string) => {
  try {
    return ["http:", "https:"].includes(new URL(value).protocol)
      ? value
      : undefined;
  } catch {
    return undefined;
  }
};
export function AdminOrderDetail({
  order,
  productImage,
  filter,
  reviewAgentValid,
  onReviewing,
  onEditing,
  session,
  locked,
  readError,
  inCurrentList,
  locatedForDelivery,
  refresh,
  lockPanel,
  changed,
  close,
}: {
  order: AdminOrderDto;
  productImage?: ImageMetadata;
  filter: AdminOrderFilter;
  reviewAgentValid: boolean;
  onReviewing: (open: boolean) => void;
  onEditing: (editing: boolean) => void;
  session: number | null;
  locked: boolean;
  readError: boolean;
  inCurrentList: boolean;
  locatedForDelivery: boolean;
  refresh: () => void;
  lockPanel: (value: boolean) => void;
  changed: (preserveDraft?: boolean) => Promise<void>;
  close: () => void;
}) {
  const trackingUrl = safeUrl(order.deliveryUrl ?? "");
  const files = getOrderCaseImageGroups(order, []);
  const payment = getOrderPaymentBreakdown(order);
  const financeAvailable = inCurrentList || locatedForDelivery;
  const [attachmentsOpen, setAttachmentsOpen] = useState(false);
  const [attachmentIssue, setAttachmentIssue] = useState(false);
  const onAttachmentIssue = useCallback((issue: boolean) => {
    setAttachmentIssue(issue);
    if (issue) setAttachmentsOpen(true);
  }, [setAttachmentIssue, setAttachmentsOpen]);
  const terminal = ["COMPLETED", "CANCELLED", "FAILED"].includes(order.actualStatus);
  const noRegisteredPayment = financeAvailable && !readError && !payment.prepaymentBlock &&
    order.hasConfirmedPayment === false && Object.values(payment.amounts).every(amount => amount !== null) && payment.amounts.confirmedPaidAmount !== null &&
    !/[1-9]/.test(payment.amounts.confirmedPaidAmount) && order.paymentProofImageId === null &&
    Array.isArray(order.images) && order.images.length === 0 && order.histories.length > 0 &&
    order.histories.every(event => ["BOOKED", "ASSEMBLING", "ON_THE_WAY", "COMPLETED", "CANCELLED"].includes(event.status));
  const routineFreeOrder = payment.freeOrder && ["BOOKED", "ASSEMBLING", "ON_THE_WAY", "COMPLETED", "CANCELLED"].includes(order.actualStatus);
  const hideProof = noRegisteredPayment && (routineFreeOrder || (order.actualStatus === "BOOKED" && order.histories.every(event => event.status === "BOOKED")));
  const actionHint = terminal ? undefined : order.actualStatus === "BOOKED" ? "Проверьте данные заказа перед подтверждением." :
    order.actualStatus === "AWAITING_PREPAYMENT_APPROVAL" ? "Покупатель предъявил подтверждение предоплаты. Проверьте чек перед принятием решения." :
      order.actualStatus === "AWAITING_PAYMENT_APPROVAL" ? "Покупатель предъявил подтверждение полной оплаты. Проверьте чек перед принятием решения." :
        getOrderStatusActionHint(order.actualStatus, "seller");
  return (
    <Stack sx={{ height: "100%", minHeight: 0, minWidth: 0, overflowWrap: "anywhere" }}>
      <Box component="header" sx={{ flexShrink: 0, px: { xs: 1.5, sm: 2.5 }, py: { xs: 0.75, sm: 1.5 }, borderBottom: 1, borderColor: "divider", bgcolor: "background.paper" }}>
        <Stack direction="row" justifyContent="space-between" alignItems="center" gap={1}>
          <Typography component="h2" fontSize={{ xs: 22, sm: 26 }} fontWeight={800} lineHeight={1.2}>Заказ №{order.orderId}</Typography>
          <IconButton aria-label="Закрыть" disabled={locked} onClick={close}><Close /></IconButton>
        </Stack>
        <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap">
          <Typography variant="body2" color="text.secondary">Создан {formatDateTime(order.createdAt)}</Typography>
          <OrderStatusChip status={order.actualStatus} />
        </Stack>
      </Box>
      <Box data-testid="admin-order-scroll" sx={{ flex: 1, minHeight: 0, overflowY: "auto", overflowX: "hidden", containerType: "inline-size", p: { xs: 1.25, sm: 2.5 }, bgcolor: "background.paper" }}>
        <Stack spacing={1.5} minWidth={0}>
          {(readError || !inCurrentList) && <Alert severity="warning" action={readError && <Button color="inherit" disabled={locked} onClick={refresh}>Повторить чтение заказа</Button>}>{readError ? "Не удалось обновить заказ. Проверьте актуальные данные." : "Заказ отсутствует в текущей выборке"}</Alert>}
          {financeAvailable && payment.prepaymentBlock && <Alert severity="warning">{payment.prepaymentBlock}</Alert>}
          <Box data-testid="admin-order-grid" sx={{ display: "grid", gap: { xs: 1.25, sm: 1.5 }, alignItems: "start", gridTemplateAreas: '"product" "side" "rest"', gridTemplateColumns: "minmax(0, 1fr)",
            "@container (min-width: 930px)": { gridTemplateAreas: '"product side" "rest side"', gridTemplateColumns: "minmax(0, 57fr) minmax(0, 43fr)", gridTemplateRows: "auto 1fr" } }}>
            <Box sx={{ gridArea: "product", minWidth: 0 }}>
              <WorkspaceSection title="Товар и участники" icon={<Inventory2Outlined fontSize="small" />}>
                <Stack direction="row" spacing={1.5} alignItems="flex-start">
                  <OrderProductThumbnail image={productImage} name={order.product.name} size={96} zoomable />
                  <Stack minWidth={0} spacing={0.5} flex={1}>
                    <Typography variant="subtitle1" fontWeight={700} lineHeight={1.3}>{order.product.name}</Typography>
                    <Typography variant="body2" color="text.secondary">Количество: {order.product.count}</Typography>
                    <Box sx={{ borderTop: 1, borderColor: "divider", mt: 0.5, pt: 0.75 }}>
                      <Typography variant="body2">Покупатель: {order.userInfo.login}</Typography>
                      <Typography variant="body2">Бот: {order.sellerLogin} (#{order.sellerId})</Typography>
                    </Box>
                    {getOrderReviewState(order, "admin") === "published" && <Typography variant="caption">Отзыв оставлен</Typography>}
                  </Stack>
                </Stack>
                <OrderDetailGroup title="Контакты покупателя" collapsible compact icon={<PersonOutline fontSize="small" />}>
                  <Typography variant="body2">{order.userInfo.login}</Typography>
                  <Typography variant="body2">{order.userInfo.phoneNumber}</Typography>
                  <Typography variant="body2">{order.userInfo.mail}</Typography>
                </OrderDetailGroup>
              </WorkspaceSection>
            </Box>
            <Stack spacing={{ xs: 1.25, sm: 1.5 }} sx={{ gridArea: "side", minWidth: 0 }}>
              <WorkspaceSection title="Финансы" icon={<AccountBalanceWalletOutlined fontSize="small" />}>
                {financeAvailable ? <OrderDetailCalculation order={order} onRefresh={refresh} refreshDisabled={locked} adminPanel /> : <Typography>Актуальный расчёт недоступен</Typography>}
              </WorkspaceSection>
              <WorkspaceSection title="Действия по заказу" icon={<BoltOutlined fontSize="small" />} hideWhenIdle={terminal}>
                {actionHint && <Typography variant="body2" color="text.secondary" sx={{ order: { xs: 1, sm: 0 } }}>{actionHint}</Typography>}
                {reviewAgentValid ? <AdminPaymentReview order={order} session={session} filter={filter} onOpen={onReviewing} onDismiss={() => { if (!inCurrentList) close(); }}
                  available={!locked && !readError && inCurrentList} /> : <Typography role="status">Обновите выбор агента для проверки платежа.</Typography>}
                <AdminOrderActions order={order} session={session} changed={changed} inCurrentList={inCurrentList && !readError} lockPanel={lockPanel} />
              </WorkspaceSection>
            </Stack>
            <Stack spacing={1.5} sx={{ gridArea: "rest", minWidth: 0 }}>
              <WorkspaceSection title="Доставка" icon={<LocalShippingOutlined fontSize="small" />}>
                <OrderDeliverySnapshot order={order} showCost={payment.amounts.deliveryAmount === null} adminDetails />
                {trackingUrl && <Button href={trackingUrl} target="_blank" rel="noopener noreferrer" variant="outlined" sx={{ alignSelf: "flex-start" }}>Отследить доставку</Button>}
                {hasAgentId(order.sellerId) ? <>
                  <DeliveryTermsEditor order={order} context={{ role: "admin", agentId: order.sellerId, filter }} onEditing={onEditing} available={!locked && !readError && inCurrentList} />
                  <OrderDeliveryTermsHistory context={{ role: "admin", agentId: order.sellerId }} orderId={order.orderId} currency={order.calculation?.currency} termsVersion={order.termsVersion} />
                </> : <Typography role="status">Условия и история доставки недоступны: не определён агент заказа.</Typography>}
              </WorkspaceSection>
              {!hideProof && <WorkspaceSection title="Подтверждения оплаты" icon={<CreditCardOutlined fontSize="small" />}>
                {files.proofIds.map(id => <ProofSummary key={id} id={id} session={session} title={order.actualStatus === "AWAITING_PREPAYMENT_APPROVAL" ? "Текущее подтверждение предоплаты" : order.actualStatus === "AWAITING_PAYMENT_APPROVAL" ? "Текущее подтверждение полной оплаты" : "Подтверждение оплаты"} />)}
                {!files.proofIds.length && <Typography variant="body2" color="text.secondary">Подтверждённый файл чека недоступен.</Typography>}
                <Typography variant="caption" color="text.secondary">Полная история подтверждений оплаты обычного заказа недоступна администратору. Назначение остальных файлов и результаты их проверки могут быть неизвестны.</Typography>
              </WorkspaceSection>}
              <Paper variant="outlined" sx={{ px: 1.5, borderRadius: 2, minWidth: 0, "& > section:first-of-type": { borderTop: 0 } }}>
                <OrderDetailGroup title="История заказа" collapsible compact icon={<HistoryOutlined fontSize="small" />}>
                  {order.histories.length === 0 && <Typography variant="body2">История заказа пока пуста.</Typography>}
                  {sortOrderHistories(order.histories, true).map((history, index) => <Stack key={`${history.changedAt}-${index}`} spacing={0.25} sx={{ borderLeft: 2, borderColor: "divider", pl: 1 }}>
                    <Stack direction="row" flexWrap="wrap" justifyContent="space-between" alignItems="baseline" gap={0.5}>
                      <Typography variant="body2" fontWeight={600}>{getOrderStatusMeta(history.status)?.label ?? history.status}</Typography>
                      <Typography variant="caption" color="text.secondary">{formatDateTime(history.changedAt)}</Typography>
                    </Stack>
                    {history.comment && <Typography variant="body2" sx={{ whiteSpace: "pre-wrap" }}>{history.comment}</Typography>}
                  </Stack>)}
                </OrderDetailGroup>
                {files.orderImageIds.length > 0 && <OrderDetailGroup title="Дополнительные вложения" collapsible compact icon={<AttachFileOutlined fontSize="small" />} open={attachmentsOpen} onToggle={setAttachmentsOpen}
                  summary={attachmentIssue && <Typography variant="caption" color="error.main">Файлы недоступны</Typography>}>
                  <AdminImages ids={files.orderImageIds} session={session} compact viewerLabel="Файлы заказа" onIssueChange={onAttachmentIssue} />
                </OrderDetailGroup>}
              </Paper>
            </Stack>
          </Box>
        </Stack>
      </Box>
    </Stack>
  );
}
