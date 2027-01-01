import { Stack, Typography } from "@mui/material";
import { formatDateTime } from "@/shared/lib";
import type { OrderTermsEvent } from "../lib/orderTermsHistory";
import { parseOrderDateTimestamp } from "../lib/orderDate";
import type { OrderStatus } from "../model/types";

const labels = {
  PAYMENT_SUBMITTED: "Чек предъявлен",
  PAYMENT_APPROVED: "Чек принят",
  PAYMENT_RETURNED: "Чек возвращён",
};

export function PaymentProofEvents({ events, imageId, current, status, participant = false, position }: {
  events: readonly OrderTermsEvent[]; imageId: number; current?: number | null; status?: OrderStatus | null;
  participant?: boolean;
  position?: number;
}) {
  const history = events.filter(event => event.kind !== "DELIVERY_CHANGED" && event.imageId === imageId);
  const reviewing = current === imageId && (status === "AWAITING_PAYMENT_APPROVAL" || status === "AWAITING_PREPAYMENT_APPROVAL");
  if (participant) return <Stack spacing={0.75} sx={{ overflowWrap: "anywhere" }}>
    <Typography variant="body2" fontWeight={600}>Подтверждение оплаты{position != null ? ` (${position})` : ""}</Typography>
    {history.map(event => event.kind !== "DELIVERY_CHANGED" && <Stack key={event.id} spacing={0.25}>
      <Typography variant="body2" fontWeight={600}>{event.kind === "PAYMENT_SUBMITTED" ? "Чек отправлен" : labels[event.kind]}</Typography>
      {event.date && Number.isFinite(Date.parse(event.date)) && <Typography variant="caption" color="text.secondary">{formatDateTime(event.date)}</Typography>}
      {event.kind === "PAYMENT_RETURNED" && event.reason && <Typography variant="body2" sx={{ whiteSpace: "pre-wrap" }}>Причина возврата: {event.reason}</Typography>}
    </Stack>)}
    {!history.length && !reviewing && <Typography variant="body2" color="text.secondary">Результат проверки чека не подтверждён доступной историей.</Typography>}
    {reviewing && <Typography variant="body2" fontWeight={600}>На проверке ({status === "AWAITING_PREPAYMENT_APPROVAL" ? "предоплата" : "окончательная оплата"})</Typography>}
  </Stack>;
  return <Stack spacing={0.5} sx={{ overflowWrap: "anywhere" }}>
    <Typography variant="caption">Файл #{imageId}</Typography>
    {history.map(event => event.kind !== "DELIVERY_CHANGED" && <Stack key={event.id} spacing={0.25}>
      <Typography variant="body2" sx={{ whiteSpace: "pre-wrap" }}>
        {labels[event.kind]} · версия {event.expectedVersion}
        {event.kind === "PAYMENT_RETURNED" && event.reason && ` · Причина: ${event.reason}`}
      </Typography>
      {event.date && parseOrderDateTimestamp(event.date) !== null && <Typography variant="caption" color="text.secondary">{formatDateTime(event.date)}</Typography>}
    </Stack>)}
    {(!history.length || history.at(-1)?.kind === "PAYMENT_SUBMITTED") && !reviewing && <Typography variant="caption" color="text.secondary">Результат проверки файла не подтверждён доступной историей.</Typography>}
    {reviewing &&
      <Typography fontWeight={600}>На проверке ({status === "AWAITING_PREPAYMENT_APPROVAL" ? "предоплата" : "окончательная оплата"})</Typography>}
  </Stack>;
}
