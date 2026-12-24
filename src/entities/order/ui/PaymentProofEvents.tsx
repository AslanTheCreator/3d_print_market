import { Stack, Typography } from "@mui/material";
import type { OrderTermsEvent } from "../lib/orderTermsHistory";
import type { OrderStatus } from "../model/types";

const labels = {
  PAYMENT_SUBMITTED: "Чек предъявлен",
  PAYMENT_APPROVED: "Чек принят",
  PAYMENT_RETURNED: "Чек возвращён",
};

export function PaymentProofEvents({ events, imageId, current, status }: {
  events: readonly OrderTermsEvent[]; imageId: number; current?: number | null; status?: OrderStatus | null;
}) {
  const history = events.filter(event => event.kind !== "DELIVERY_CHANGED" && event.imageId === imageId);
  return <Stack spacing={0.5} sx={{ overflowWrap: "anywhere" }}>
    <Typography variant="caption">Файл #{imageId}</Typography>
    {history.map(event => event.kind !== "DELIVERY_CHANGED" && <Typography key={event.id} variant="body2">
      {labels[event.kind]} · версия {event.expectedVersion}
      {event.kind === "PAYMENT_RETURNED" && event.reason && ` · Причина: ${event.reason}`}
    </Typography>)}
    {current === imageId && (status === "AWAITING_PAYMENT_APPROVAL" || status === "AWAITING_PREPAYMENT_APPROVAL") &&
      <Typography fontWeight={600}>На проверке ({status === "AWAITING_PREPAYMENT_APPROVAL" ? "предоплата" : "окончательная оплата"})</Typography>}
  </Stack>;
}
