"use client";
import { Alert, Button, Stack, Typography } from "@mui/material";
import { AdminImages, type ImageMetadata } from "@/entities/image";
import {
  getOrderStatusMeta,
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
  return (
    <Stack spacing={1.5} sx={{ p: { xs: 1.5, md: 2.5 }, minWidth: 0, overflowWrap: "anywhere" }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center">
        <Typography component="h2" variant="h6" fontWeight={800}>
          Заказ #{order.orderId}
        </Typography>
        <Button disabled={locked} onClick={close}>
          Закрыть
        </Button>
      </Stack>
      <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap">
        <OrderStatusChip status={order.actualStatus} />
        <Typography variant="caption" color="text.secondary">Создан {formatDateTime(order.createdAt)}</Typography>
      </Stack>
      {(readError || !inCurrentList) && <Alert severity="warning">{readError ? "Не удалось обновить заказ. Проверьте актуальные данные." : "Заказ отсутствует в текущей выборке"}</Alert>}
      {reviewAgentValid ? <AdminPaymentReview order={order} session={session} filter={filter} onOpen={onReviewing} onDismiss={() => { if (!inCurrentList) close(); }}
        available={!locked && !readError && inCurrentList} /> : <Typography role="status">Обновите выбор агента для проверки платежа.</Typography>}
      <AdminOrderActions
        order={order}
        session={session}
        changed={changed}
        inCurrentList={inCurrentList}
        lockPanel={lockPanel}
      />
      <Stack direction="row" spacing={1.5} alignItems="center">
        <OrderProductThumbnail image={productImage} name={order.product.name} size={96} zoomable />
        <Stack minWidth={0} spacing={0.25}>
          <Typography variant="subtitle1" fontWeight={700}>{order.product.name}</Typography>
          <Typography variant="body2">Количество: {order.product.count}</Typography>
          <Typography variant="body2" color="text.secondary">Бот: {order.sellerLogin} (#{order.sellerId})</Typography>
          <Typography variant="body2" color="text.secondary">Покупатель: {order.userInfo.login}</Typography>
          {getOrderReviewState(order, "admin") === "published" && <Typography variant="caption">Отзыв оставлен</Typography>}
        </Stack>
      </Stack>
      <OrderDetailGroup title="Оплата">
      {inCurrentList || locatedForDelivery ? <OrderDetailCalculation order={order} onRefresh={refresh} refreshDisabled={locked} /> : <Typography>Актуальный расчёт недоступен</Typography>}
      {files.proofIds.map(id => <Stack key={id} spacing={0.5}>
        <Typography fontWeight={600} variant="body2">Подтверждение оплаты · файл #{id}</Typography>
        <AdminImages ids={[id]} session={session} compact singleKnownFile viewerLabel="Подтверждение оплаты" />
      </Stack>)}
      <Alert severity="info">Полная история подтверждений оплаты обычного заказа недоступна администратору. Назначение остальных файлов и результаты их проверки могут быть неизвестны.</Alert>
      </OrderDetailGroup>
      <OrderDetailGroup title="Доставка">
      <OrderDeliverySnapshot order={order} showCost />
      {hasAgentId(order.sellerId) ? <>
        <DeliveryTermsEditor order={order} context={{ role: "admin", agentId: order.sellerId, filter }} onEditing={onEditing}
          available={!locked && !readError && inCurrentList} />
        <OrderDeliveryTermsHistory context={{ role: "admin", agentId: order.sellerId }} orderId={order.orderId} currency={order.calculation?.currency} />
      </> : <Typography role="status">Условия и история доставки недоступны: не определён агент заказа.</Typography>}

      {trackingUrl && (
        <Button href={trackingUrl} target="_blank" rel="noopener noreferrer">
          Отследить доставку
        </Button>
      )}
      </OrderDetailGroup>
      <OrderDetailGroup title="Контакты покупателя" collapsible>
        <Typography>{order.userInfo.login}</Typography>
        <Typography>{order.userInfo.phoneNumber}</Typography>
        <Typography>{order.userInfo.mail}</Typography>
      </OrderDetailGroup>
      {files.orderImageIds.length > 0 && <OrderDetailGroup title="Дополнительные вложения">
        <AdminImages ids={files.orderImageIds} session={session} compact viewerLabel="Файлы заказа" />
      </OrderDetailGroup>}
      <OrderDetailGroup title="История заказа" collapsible>
      {order.histories.map((history, index) => (
        <Stack key={`${history.changedAt}-${index}`} spacing={0.25} sx={{ borderLeft: 2, borderColor: "divider", pl: 1 }}>
          <Typography fontWeight={600}>
            {getOrderStatusMeta(history.status)?.label ?? history.status}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {formatDateTime(history.changedAt)}
          </Typography>
          {history.comment && (
            <Typography sx={{ whiteSpace: "pre-wrap" }}>
              {history.comment}
            </Typography>
          )}
        </Stack>
      ))}
      </OrderDetailGroup>
    </Stack>
  );
}
