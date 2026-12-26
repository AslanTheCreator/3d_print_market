"use client";

import { Alert, Box, Button, CircularProgress, Divider, Paper, Skeleton, Stack, TextField, Typography } from "@mui/material";
import { formatCheckoutMoney } from "@/entities/order";
import type { ProductBasket } from "@/entities/cart";
import type { CheckoutPreview } from "@/features/order-create";
import { calculateCheckoutTotals, deliveryMinorUnits, formatCheckoutTotals } from "../model/checkoutTotals";
import type { SelectedSellerDelivery } from "../model/types";

interface CheckoutSummaryProps {
  cartItems: ProductBasket[];
  sellerDeliveries: SelectedSellerDelivery[];
  preview: CheckoutPreview;
  hasIncompleteDelivery: boolean;
  hasUnknownDeliveryCost: boolean;
  isReadyToSubmit: boolean;
  submitBlockerMessage: string | null;
  isSubmitting: boolean;
  onSubmit: () => void;
  showStockValidationRetry: boolean;
  onRetryStockValidation: () => void;
}

export function CheckoutSummary({
  cartItems, sellerDeliveries, preview, hasIncompleteDelivery, hasUnknownDeliveryCost,
  isReadyToSubmit, submitBlockerMessage, isSubmitting, onSubmit, showStockValidationRetry, onRetryStockValidation,
}: CheckoutSummaryProps) {
  const totals = calculateCheckoutTotals(preview.quote?.items ?? [], sellerDeliveries);
  const productCurrencies = new Set(cartItems.map(item => item.product.currency));
  const totalCurrencies = new Set([...productCurrencies, ...sellerDeliveries.map(({ transfer }) => transfer.currency)]);
  const items = cartItems.reduce((sum, item) => sum + item.count, 0);
  const deliveryNeedsEstimate = sellerDeliveries.some(({ sellerId, transfer }) => {
    const selected = cartItems.filter(item => item.product.sellerId === sellerId);
    return selected.length > 1 || selected.some(item =>
      (preview.quote?.items.find(line => line.productId === item.product.id)?.currency ?? item.product.currency) !== transfer.currency);
  });
  const unknownPrice = sellerDeliveries.some(({ transfer }) => deliveryMinorUnits(transfer.price) === null);
  const unknownDelivery = hasUnknownDeliveryCost || unknownPrice || hasIncompleteDelivery;
  const delivery = unknownDelivery
    ? hasIncompleteDelivery ? "Не рассчитана" : "Стоимость доставки уточнит продавец"
    : sellerDeliveries.length && [...totals.delivery.values()].every(value => value === BigInt(0))
      ? "Бесплатно" : formatCheckoutTotals(totals.delivery);

  return (
    <Paper variant="outlined" sx={{ p: { xs: 1.5, sm: 2 }, borderRadius: 2, position: { xs: "static", lg: "sticky" },
      top: "calc(var(--shell-sticky-top) + 24px)" }}>
      <Stack spacing={1}>
        <Typography variant="h6" fontWeight={600}>Ваш заказ</Typography>
        <TextField label="Промокод" value={preview.code} onChange={event => preview.edit(event.target.value)}
          size="small" sx={{ "& .MuiInputBase-root": { minHeight: 44 } }}
          disabled={isSubmitting} fullWidth onKeyDown={event => {
            if (event.key === "Enter" && preview.code.trim() && preview.canApply && !preview.isLoading) {
              event.preventDefault();
              preview.apply();
            }
          }} />
        {(preview.code || (preview.error && !preview.isLoading && !preview.quote)) && <Stack direction="row" flexWrap="wrap" gap={1}>
          {preview.code.trim() && <Button sx={{ minHeight: 44 }}
            disabled={isSubmitting || !preview.canApply || preview.isLoading} onClick={preview.apply}>Применить</Button>}
          {preview.code && <Button sx={{ minHeight: 44 }} disabled={isSubmitting} onClick={preview.remove}>Убрать</Button>}
          {!preview.code.trim() && preview.error && !preview.isLoading && !preview.quote && (
            <Button sx={{ minHeight: 44 }} disabled={isSubmitting || !preview.canApply} onClick={preview.apply}>
              Повторить расчёт
            </Button>
          )}
        </Stack>}
        {(preview.quote?.code || preview.needsApply || preview.error) && <Stack spacing={0.5}>
          {preview.quote?.code && <Typography role="status" sx={{ overflowWrap: "anywhere" }}>Промокод {preview.quote.code} применён</Typography>}
          {preview.needsApply && <Typography color="text.secondary">Примените промокод или уберите его.</Typography>}
          {preview.error && <Alert severity={preview.needsConfirmation ? "warning" : "error"}>{preview.error}</Alert>}
        </Stack>}
        {preview.needsConfirmation && preview.quote && (
          <Alert severity="warning">
            Проверьте и подтвердите новые условия покупки.
            {preview.previous && (
              <Box>Товары раньше {formatCheckoutTotals(calculateCheckoutTotals(preview.previous.items, []).goods)},
                теперь {formatCheckoutTotals(totals.goods)}.</Box>
            )}
          </Alert>
        )}
        <SummaryRow label={"Товары (" + items + ")"} testId="checkout-summary-products-total" value={formatCheckoutTotals(totals.original)}
          loading={preview.isLoading && !preview.quote} lines={preview.quote ? totals.original.size : productCurrencies.size} />
        {totals.discounts.size > 0 && <Stack spacing={0.5}>
            <SummaryRow label="Скидка" testId="checkout-summary-discount" value={formatCheckoutTotals(totals.discounts)} />
            <SummaryRow label="Товары со скидкой" value={formatCheckoutTotals(totals.goods)} />
        </Stack>}
        <SummaryRow label="Доставка" testId="checkout-summary-delivery-total" value={delivery} />
        {sellerDeliveries.map(({ sellerId, sellerLogin, transfer }) => {
          const price = deliveryMinorUnits(transfer.price);
          return <SummaryRow key={sellerId} label={sellerLogin} testId={`checkout-summary-delivery-${sellerId}`}
            value={price === null ? "Уточняется" : price === BigInt(0) ? "Бесплатно" : formatCheckoutMoney(price, transfer.currency)} />;
        })}
        {hasIncompleteDelivery && <Typography variant="caption">Итог уточнится после выбора доставки у каждого продавца.</Typography>}
        {deliveryNeedsEstimate && !unknownDelivery && <Typography variant="caption">
          Доставка рассчитана по выбранным способам продавцов. Итоговая стоимость доставки будет указана в заказах.
        </Typography>}
        <Divider />
        <SummaryRow label={unknownDelivery ? "Итого с доставкой" : deliveryNeedsEstimate ? "Предварительный итог" : "Итого"}
          testId="checkout-summary-order-total"
          value={unknownDelivery ? "Пока неизвестно" : preview.quote ? formatCheckoutTotals(totals.total) : "—"}
          loading={!unknownDelivery && preview.isLoading && !preview.quote}
          lines={unknownDelivery ? 1 : preview.quote ? totals.total.size : totalCurrencies.size} />
        <Button fullWidth variant="contained" sx={{ minHeight: 48 }} onClick={onSubmit} disabled={isSubmitting || !isReadyToSubmit}
          startIcon={isSubmitting ? <CircularProgress size={18} /> : undefined}>
          {isSubmitting ? "Оформляем заказы…" : preview.needsConfirmation ? "Подтвердить и оформить" : "Оформить заказ"}
        </Button>
        {preview.isLoading && <Stack direction="row" spacing={1} alignItems="center" role="status">
          <CircularProgress size={18} /><Typography>Проверяем стоимость…</Typography>
        </Stack>}
        {submitBlockerMessage && !isSubmitting && (
          <Stack alignItems="center">
            <Typography data-testid="checkout-submit-blocker" variant="caption" color="text.secondary" textAlign="center">
              {submitBlockerMessage}
            </Typography>
            {showStockValidationRetry && <Button data-testid="checkout-stock-validation-retry" sx={{ minHeight: 44 }}
              onClick={onRetryStockValidation}>Повторить проверку</Button>}
          </Stack>
        )}
      </Stack>
    </Paper>
  );
}

function SummaryRow({ label, value, testId, loading = false, lines = 1 }: { label: string; value: string; testId?: string; loading?: boolean; lines?: number }) {
  return <Box sx={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)", alignItems: "start", gap: 1, minHeight: Math.max(1, lines) * 24 }}>
    <Typography color="text.secondary" sx={{ overflowWrap: "anywhere" }}>{label}</Typography>
    <Typography data-testid={testId} component="div" fontWeight={600} sx={{ overflowWrap: "anywhere", textAlign: "right", minWidth: 0, whiteSpace: "pre-line" }}>
      {loading ? <Skeleton variant="text" width="100%" aria-label="Расчёт суммы" /> : value.replaceAll(" · ", "\n")}
    </Typography>
  </Box>;
}
