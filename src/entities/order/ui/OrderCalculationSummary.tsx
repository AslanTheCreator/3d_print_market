import { Alert, Box, Button, Stack, Typography } from "@mui/material";
import { formatLegacyPrepayment, getOrderPaymentBreakdown } from "../lib/orderPaymentBreakdown";
import type { ListOrdersDto } from "../model/types";
import { OrderPromotion } from "./OrderPromotion";

type Order = Pick<ListOrdersDto, "calculation" | "promotion" | "termsVersion" | "totalPrice" | "prepaymentAmount" | "hasConfirmedPayment"> & { product: Pick<ListOrdersDto["product"], "currency"> };

export function OrderCalculationSummary({ order, onRefresh, refreshDisabled }: {
  order: Order;
  onRefresh?: () => void;
  refreshDisabled?: boolean;
}) {
  const { message, format, legacy, showAmounts, deliveryLabel, prepaymentBlock, freeOrder } = getOrderPaymentBreakdown(order);
  return <Stack spacing={0.5} sx={{ minWidth: 0, overflowWrap: "anywhere" }}>
    {message && <Typography role="status">{message}</Typography>}
    {legacy && <>
      {Number.isFinite(order.totalPrice) && <Typography>Стоимость товаров за вычетом предоплаты по старым данным: {order.totalPrice} {order.product.currency}</Typography>}
      {Number.isFinite(order.prepaymentAmount) && <Typography>Предусмотренная предоплата по старым данным: {order.prepaymentAmount} {order.product.currency}</Typography>}
    </>}
    <OrderPromotion order={order} />
    {freeOrder && <Typography fontWeight={600}>Бесплатный заказ</Typography>}
    {showAmounts && <>
      <Typography>Товары: {format("goodsAmount") ?? "Нет данных"}</Typography>
      <Typography>Доставка: {deliveryLabel}</Typography>
      <Typography>Итого с доставкой: {format("totalAmount") ?? "Пока неизвестно"}</Typography>
      <Typography>Подтверждено оплачено: {format("confirmedPaidAmount") ?? "Нет данных"}</Typography>
      <Typography>Осталось оплатить: {format("remainingAmount") ?? "Остаток пока неизвестен"}</Typography>
    </>}
    {onRefresh && prepaymentBlock && <Button onClick={onRefresh} disabled={refreshDisabled}>Обновить заказ</Button>}
  </Stack>;
}

export function OrderDetailCalculation({ order, onRefresh, refreshDisabled, actionPanel = false, adminPanel = false }: {
  order: Order; onRefresh?: () => void; refreshDisabled?: boolean;
  actionPanel?: boolean;
  adminPanel?: boolean;
}) {
  const { message, format, legacy, showAmounts, deliveryLabel, prepaymentBlock, freeOrder, fullyCovered } = getOrderPaymentBreakdown(order);
  const compactFreeOrder = actionPanel && freeOrder && order.hasConfirmedPayment !== true;
  const adminCompactFreeOrder = adminPanel && freeOrder && order.hasConfirmedPayment === false;
  const plannedPrepayment = adminPanel ? formatLegacyPrepayment(order) : null;
  const rows = [
    { label: "Товары", value: format("goodsAmount") ?? "Нет данных" },
    { label: "Доставка", value: deliveryLabel },
    { label: "Итого с доставкой", value: format("totalAmount") ?? "Пока неизвестно", emphasis: true },
    { label: "Подтверждено оплачено", value: format("confirmedPaidAmount") ?? "Нет данных" },
    { label: "Осталось оплатить", value: format("remainingAmount") ?? "Остаток пока неизвестен", emphasis: true },
  ];
  if (adminPanel) return <Stack spacing={0.5} sx={{ minWidth: 0, overflowWrap: "anywhere" }}>
    {showAmounts && <Typography sx={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "baseline", gap: 1, p: 1, borderRadius: 1, bgcolor: "action.hover" }}>
      <Box component="span" fontSize={14}>Итого с доставкой: </Box>
      <Box component="span" fontSize={22} fontWeight={800} sx={{ fontVariantNumeric: "tabular-nums" }}>{format("totalAmount") ?? "Пока неизвестно"}</Box>
    </Typography>}
    {legacy && Number.isFinite(order.totalPrice) && <Typography variant="body2">Стоимость товаров за вычетом предоплаты по старым данным: {order.totalPrice} {order.product.currency}</Typography>}
    {showAmounts && !adminCompactFreeOrder && rows.slice(0, 2).map(({ label, value }) => <AdminAmountRow key={label} label={label} value={value} />)}
    <OrderPromotion order={order} />
    {!adminCompactFreeOrder && plannedPrepayment && (legacy || (order.prepaymentAmount ?? 0) > 0) &&
      <AdminAmountRow label="Предусмотренная предоплата" note="по старым данным, не актуальная сумма к оплате" value={plannedPrepayment} separated />}
    {showAmounts && !adminCompactFreeOrder && <>
      <AdminAmountRow label="Подтверждено оплачено" value={format("confirmedPaidAmount") ?? "Нет данных"} />
      <AdminAmountRow label="Осталось оплатить" value={format("remainingAmount") ?? "Остаток пока неизвестен"} separated emphasis />
    </>}
    {freeOrder && <Typography variant="body2" fontWeight={700} color="success.dark">{adminCompactFreeOrder ? "Оплата не требуется" : "Бесплатный заказ"}</Typography>}
    {fullyCovered && !freeOrder && <Typography variant="body2" color="success.dark" fontWeight={600}>Полностью оплачено</Typography>}
    {onRefresh && prepaymentBlock && <Button onClick={onRefresh} disabled={refreshDisabled} sx={{ alignSelf: "flex-start", minHeight: 44 }}>Обновить заказ</Button>}
  </Stack>;
  return <Stack spacing={1} sx={{ minWidth: 0, overflowWrap: "anywhere" }}>
    {message && <Alert severity="warning">{message}</Alert>}
    {legacy && Number.isFinite(order.totalPrice) && <Typography>Стоимость товаров за вычетом предоплаты по старым данным: {order.totalPrice} {order.product.currency}</Typography>}
    {Number.isFinite(order.prepaymentAmount) && (legacy || (order.prepaymentAmount ?? 0) > 0) &&
      <Typography variant="body2">Предусмотренная предоплата по старым данным: {order.prepaymentAmount} {order.product.currency}</Typography>}
    <OrderPromotion order={order} />
    {freeOrder && !actionPanel && <Typography fontWeight={700} color="success.dark">Бесплатный заказ</Typography>}
    {showAmounts && actionPanel && <Stack spacing={0.75}>
      <Typography sx={{ overflowWrap: "anywhere" }}>
        <Box component="span" display="block" color="text.secondary" fontSize="0.875rem">Итого с доставкой: </Box>
        <Box component="span" fontWeight={700} fontSize="1.5rem">{format("totalAmount") ?? "Пока неизвестно"}</Box>
      </Typography>
      {!compactFreeOrder && rows.filter(row => row.label !== "Итого с доставкой").map(({ label, value }) => <Typography key={label} variant="body2" sx={{ display: "flex", justifyContent: "space-between", gap: 1, flexWrap: "wrap", overflowWrap: "anywhere",
        ...(label === "Подтверждено оплачено" && { pt: 1, mt: 0.5, borderTop: 1, borderColor: "divider" }) }}>
        <Box component="span" color="text.secondary">{label}: </Box><Box component="span" fontWeight={600}>{value}</Box>
      </Typography>)}
      {fullyCovered && !freeOrder && <Typography variant="body2" color="success.dark" fontWeight={600}>Полностью оплачено</Typography>}
      {compactFreeOrder && <Typography variant="body2" color="success.dark" fontWeight={600}>Оплата не требуется</Typography>}
      {freeOrder && !compactFreeOrder && <Typography variant="body2" color="text.secondary">Сведения об оплате требуют сверки.</Typography>}
    </Stack>}
    {showAmounts && !actionPanel && <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" }, gap: 0.75 }}>
      {rows.map(({ label, value, emphasis }) => <Typography key={label} variant="body2" sx={{ minWidth: 0,
        ...(emphasis && { fontWeight: 700, fontSize: "1rem", bgcolor: "action.hover", borderRadius: 1, p: 0.75, gridColumn: "1 / -1" }) }}>
        {label}: <Box component="span" sx={{ fontWeight: emphasis ? 800 : 600 }}>{value}</Box>
      </Typography>)}
    </Box>}
    {onRefresh && (prepaymentBlock || actionPanel && freeOrder && !compactFreeOrder) && <Button onClick={onRefresh} disabled={refreshDisabled} sx={{ alignSelf: "flex-start", minHeight: 44 }}>Обновить заказ</Button>}
  </Stack>;
}

function AdminAmountRow({ label, value, separated, emphasis, note }: { label: string; value: string; separated?: boolean; emphasis?: boolean; note?: string }) {
  return <Typography variant="body2" sx={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 1, lineHeight: 1.35, ...(separated && { borderTop: 1, borderColor: "divider", pt: 0.75, mt: 0.25 }) }}>
    <Box component="span" color="text.secondary" sx={{ minWidth: 0, flex: "1 1 0" }}>{label}: {note && <Box component="span" display="block" fontSize={12}>{note}</Box>}</Box>
    <Box component="span" fontWeight={emphasis ? 800 : 600} fontSize={emphasis ? 18 : 14} sx={{ fontVariantNumeric: "tabular-nums", minWidth: 0, maxWidth: "55%", textAlign: "right" }}>{value}</Box>
  </Typography>;
}
