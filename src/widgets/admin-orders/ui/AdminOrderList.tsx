import { ChevronRight } from "@mui/icons-material";
import { Box, Button, Divider, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from "@mui/material";
import type { ImageMetadata } from "@/entities/image";
import { getOrderPaymentBreakdown, getOrderPromotion, getOrderReviewState, OrderDeliverySnapshot, OrderProductThumbnail, OrderPromotion, OrderStatusChip, type AdminOrderDto } from "@/entities/order";
import { formatDateTime } from "@/shared/lib";

type Row = AdminOrderDto & { image: ImageMetadata[] };

const compactStatus = {
  "& .MuiChip-root": { minWidth: 0 },
  "& .MuiChip-label": { fontSize: 12, lineHeight: 1.3, px: 0.75 },
  "& .MuiChip-icon": { ml: 0.75, mr: 0, fontSize: 15 },
};

function ProductSummary({ order }: { order: Row }) {
  return <Stack direction="row" spacing={1} alignItems="center" minWidth={0}>
    <OrderProductThumbnail image={order.image[0]} name={order.product.name} size={48} />
    <Stack minWidth={0} spacing={0.25}>
      <Typography variant="body2" fontWeight={600} lineHeight={1.35}>{order.product.name}</Typography>
      <Typography variant="caption" color="text.secondary" lineHeight={1.3}>Количество: {order.product.count} шт.</Typography>
      <OrderDeliverySnapshot order={order} compact />
      {getOrderReviewState(order, "admin") === "published" && <Typography variant="caption" color="text.secondary">Отзыв оставлен</Typography>}
    </Stack>
  </Stack>;
}

function Total({ order }: { order: Row }) {
  const payment = getOrderPaymentBreakdown(order);
  const promotion = getOrderPromotion(order);
  const warning = payment.prepaymentBlock;
  return <Stack spacing={0.25} minWidth={0}>
    <Typography variant="body2" fontWeight={700} sx={{ fontVariantNumeric: "tabular-nums" }}>{payment.totalLabel}</Typography>
    {warning && warning !== payment.totalLabel && <Typography variant="caption" color="warning.contrastText">{warning}</Typography>}
    {order.calculation?.deliveryAmount === null && order.deliveryCarrier == null && order.deliveryAddress == null && (
      <Typography variant="caption" color="text.secondary">{payment.deliveryLabel}</Typography>
    )}
    <OrderPromotion order={order} compact />
    {promotion && promotion.discountLabel === null && <Typography variant="caption" color="text.secondary">Сумма скидки недоступна</Typography>}
  </Stack>;
}

interface ListProps {
  orders: Row[];
  desktop: boolean;
  selected: AdminOrderDto | null | undefined;
  disabled: boolean;
  onSelect: (order: AdminOrderDto, trigger: HTMLButtonElement) => void;
}

export function AdminOrderList({ orders, desktop, selected, disabled, onSelect }: ListProps) {
  const isSelected = (order: Row) => order.orderId === selected?.orderId && order.sellerId === selected.sellerId;
  const date = (order: Row) => {
    const formatted = formatDateTime(order.createdAt);
    return <Typography variant="caption" title={formatted} color="text.secondary" lineHeight={1.25} sx={{ fontVariantNumeric: "tabular-nums" }}>{formatted.replace(/(\d{2}:\d{2}):\d{2}$/, "$1")}</Typography>;
  };
  const number = (order: Row) => <Button disabled={disabled} onClick={event => onSelect(order, event.currentTarget)} data-admin-order-trigger={`${order.sellerId}:${order.orderId}:number`} aria-label={`Заказ #${order.orderId}`} sx={{ p: 0.25, ml: -0.25, minWidth: 44, maxWidth: "100%", alignSelf: "start", justifyContent: "flex-start", textAlign: "left", lineHeight: 1.25 }}>
    <Stack alignItems="start" minWidth={0}>№{order.orderId}{desktop && date(order)}</Stack>
  </Button>;
  const open = (order: Row) => <Button variant={desktop ? "outlined" : "text"} disabled={disabled} onClick={event => onSelect(order, event.currentTarget)} data-admin-order-trigger={`${order.sellerId}:${order.orderId}:open`} aria-label={`Открыть заказ #${order.orderId}`} endIcon={<ChevronRight fontSize="small" />} sx={{ px: 1, whiteSpace: "nowrap", alignSelf: "end", ...(desktop && { fontSize: 12, "& .MuiButton-endIcon": { ml: 0.25, mr: 0 } }) }}>{desktop ? "Открыть" : "Открыть заказ"}</Button>;

  if (!desktop) return <Stack spacing={1.5}>
    {orders.map(order => <Paper key={`${order.sellerId}:${order.orderId}`} variant="outlined" sx={{ p: 1.25, borderRadius: 2, bgcolor: isSelected(order) ? "action.selected" : "background.paper" }}>
      <Stack spacing={0.5}>
        <Stack direction="row" justifyContent="space-between" alignItems="center" gap={1}>{number(order)}{date(order)}</Stack>
        <ProductSummary order={order} />
        <Stack spacing={0.25} sx={{ "& .MuiTypography-root": { lineHeight: 1.35 } }}>
          <Stack direction="row" justifyContent="space-between" gap={1}><Typography variant="body2" color="text.secondary">Покупатель</Typography><Typography variant="body2" textAlign="right">{order.userInfo?.login || "Нет данных"}</Typography></Stack>
          <Stack direction="row" justifyContent="space-between" gap={1}><Typography variant="body2" color="text.secondary">Бот</Typography><Typography variant="body2" textAlign="right">{order.sellerLogin}</Typography></Stack>
        </Stack>
        <Divider />
        <Box sx={{ display: "grid", gridTemplateColumns: "minmax(0, .9fr) minmax(0, 1.1fr)", alignItems: "start", gap: 1 }}>
          <Stack><Typography variant="caption" color="text.secondary">Итого с доставкой</Typography><Total order={order} /></Stack>
          <Box sx={{ justifySelf: "end", maxWidth: "100%", ...compactStatus }}><OrderStatusChip status={order.actualStatus} /></Box>
        </Box>
        {open(order)}
      </Stack>
    </Paper>)}
  </Stack>;

  return <TableContainer sx={{ borderRadius: 1.5 }}>
    <Table aria-label="Заказы ботов" size="small" sx={{ tableLayout: "fixed", minWidth: 870, "& .MuiTableCell-root": { px: 1, py: 0.75, fontSize: 14, lineHeight: 1.35, overflowWrap: "anywhere", verticalAlign: "middle", borderColor: "divider" }, "& .MuiTableCell-head": { bgcolor: "#eef0f5", fontSize: 13, fontWeight: 600, py: 1.25 }, ...compactStatus }}>
      <colgroup>{[12, 24, 11, 10, 14, 18, 11].map((width, index) => <col key={index} style={{ width: `${width}%` }} />)}</colgroup>
      <TableHead><TableRow>{["Заказ", "Товар", "Покупатель", "Бот", "Итого с доставкой", "Статус", "Действия"].map(label => <TableCell key={label} scope="col">{label}</TableCell>)}</TableRow></TableHead>
      <TableBody>{orders.map(order => <TableRow key={`${order.sellerId}:${order.orderId}`} selected={isSelected(order)} hover>
        <TableCell component="th" scope="row">{number(order)}</TableCell>
        <TableCell><ProductSummary order={order} /></TableCell>
        <TableCell>{order.userInfo?.login || "Нет данных"}</TableCell>
        <TableCell>{order.sellerLogin}</TableCell>
        <TableCell><Total order={order} /></TableCell>
        <TableCell><OrderStatusChip status={order.actualStatus} /></TableCell>
        <TableCell align="right">{open(order)}</TableCell>
      </TableRow>)}</TableBody>
    </Table>
  </TableContainer>;
}
