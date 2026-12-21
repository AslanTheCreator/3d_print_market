import { Stack, Typography } from "@mui/material";
import { getOrderPromotion } from "../lib/orderPaymentBreakdown";
import type { ListOrdersDto } from "../model/types";

export function OrderPromotion({ order, compact = false }: {
  order: Pick<ListOrdersDto, "promotion" | "calculation">;
  compact?: boolean;
}) {
  const promotion = getOrderPromotion(order);
  if (!promotion) return null;

  return (
    <Stack data-testid="order-promotion" spacing={0.25} sx={{ minWidth: 0, overflowWrap: "anywhere" }}>
      <Typography variant={compact ? "caption" : "body2"} fontWeight={600}>
        Промокод: {promotion.code}
      </Typography>
      {!compact && promotion.originalLabel !== null && (
        <Typography>Товары до скидки: {promotion.originalLabel}</Typography>
      )}
      {promotion.discountLabel !== null ? (
        <Typography variant={compact ? "caption" : "body1"} color="success.main">
          Скидка: {promotion.discountLabel}
        </Typography>
      ) : !compact && (
        <Typography color="text.secondary">Сумма скидки недоступна</Typography>
      )}
    </Stack>
  );
}
