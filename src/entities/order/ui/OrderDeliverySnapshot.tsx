import { Stack, Typography } from "@mui/material";
import { deliveryCarrierLabels, getOrderDeliveryAddress } from "../lib/orderDelivery";
import { getOrderPaymentBreakdown } from "../lib/orderPaymentBreakdown";
import type { ListOrdersModel } from "../model/types";

export function OrderDeliverySnapshot({ order, compact = false, showCost = false, participantDetails = false, adminDetails = false }: {
  order: Pick<ListOrdersModel, "deliveryCarrier" | "deliveryAddress" | "transfer" | "calculation" | "termsVersion">;
  compact?: boolean;
  showCost?: boolean;
  participantDetails?: boolean;
  adminDetails?: boolean;
}) {
  if (compact && order.deliveryCarrier == null && order.deliveryAddress == null) return null;
  const carrier = order.deliveryCarrier && deliveryCarrierLabels[order.deliveryCarrier];
  const delivery = getOrderPaymentBreakdown(order);
  if (participantDetails) return <Stack spacing={1} sx={{ minWidth: 0, overflowWrap: "anywhere" }}>
    <Stack spacing={0.25}>
      <Typography variant="caption" color="text.secondary">Служба доставки</Typography>
      <Typography variant="body2" fontWeight={600}>{carrier || "Не указана"}</Typography>
    </Stack>
    <Stack spacing={0.25}>
      <Typography variant="caption" color="text.secondary">Адрес или ПВЗ</Typography>
      <Typography variant="body2">{getOrderDeliveryAddress(order)}</Typography>
    </Stack>
    {(delivery.amounts.deliveryAmount === null || delivery.message) &&
      <Typography variant="body2">Стоимость доставки: {delivery.deliveryLabel}</Typography>}
  </Stack>;
  return (
    <Stack spacing={0.25} sx={{ minWidth: 0, overflowWrap: "anywhere" }}>
      {(carrier || adminDetails) && <Typography variant="body2">Служба доставки: {carrier || "Не указана"}</Typography>}
      {!compact && <Typography variant="caption" color="text.secondary">{adminDetails ? "Адрес или ПВЗ" : "Адрес"}</Typography>}
      <Typography variant="body2">{getOrderDeliveryAddress(order)}</Typography>
      {showCost && <Typography variant="body2">Стоимость доставки: {delivery.deliveryLabel}</Typography>}
      {!showCost && compact && delivery.amounts.deliveryAmount === null && (
        <Typography variant="caption" color="text.secondary">{delivery.deliveryLabel}</Typography>
      )}
    </Stack>
  );
}
