import type { ReactNode } from "react";
import { Alert, Button, Paper, Stack, Typography } from "@mui/material";
import { formatDateTime } from "@/shared/lib";
import type { OrderCaseDetail } from "../model/orderCase";
import { getSafeCaseTelegramUrl } from "../lib/getSafeCaseTelegramUrl";
export { getSafeCaseTelegramUrl } from "../lib/getSafeCaseTelegramUrl";

const kinds: Record<string, string> = { CANCELLATION_REQUEST: "Запрос отмены", DISPUTE: "Спор", PAYMENT_APPEAL: "Обращение об оплате после отмены" };
const outcomes: Record<string, string> = { BUYER: "В пользу покупателя", SELLER: "В пользу продавца", CANCELLED: "Заказ отменён", REJECTED: "Запрос отклонён", LEGACY: "Решение по историческому спору" };
const date = (value?: string | null) => value && Number.isFinite(Date.parse(value)) ? formatDateTime(value) : "Не указана";

export function OrderCaseCard({ detail, participants = [], children, compact = false, participant = false }: {
  detail: OrderCaseDetail; participants?: readonly { id: number; login: string }[]; children?: ReactNode; compact?: boolean;
  participant?: boolean;
}) {
  const item = detail.orderCase;
  const author = participants.find(participant => participant.id === item?.openedBy);
  const authorLabel = author?.login || (item?.openedBy == null ? "Не указан" : !participant ? `Участник #${item.openedBy}` :
    item.openedBy === detail.buyerId ? "Покупатель" : item.openedBy === detail.sellerId ? "Продавец" : "Участник");
  const telegram = getSafeCaseTelegramUrl(item?.telegramUrl);
  return <Paper component="article" variant="outlined" sx={{ p: compact ? 1.25 : 2, borderRadius: 2, overflowWrap: "anywhere" }} data-testid="order-case-card">
    <Stack spacing={compact ? 0.75 : 1.5}>
      <Typography component="h4" variant="subtitle1" fontWeight={700}>{(item?.kind && kinds[item.kind]) || "Обращение неизвестного типа"}{item?.id != null && ` №${item.id}`}</Typography>
      {item?.state === "OPEN" ? <Alert severity="info">Обращение открыто</Alert> : <Typography>{item?.state === "RESOLVED" ? "Обращение завершено" : "Состояние не указано"}</Typography>}
      {item?.kind === "CANCELLATION_REQUEST" && item.state === "OPEN" && <Typography>Запрос отмены ожидает решения администратора.</Typography>}
      <Typography variant="body2">Автор: {authorLabel}</Typography>
      <Typography variant={participant ? "caption" : "body2"} color={participant ? "text.secondary" : undefined}>Создано: {date(item?.createdAt)}</Typography>
      <Typography variant={participant ? "body2" : undefined} sx={{ whiteSpace: "pre-wrap" }}>Причина: {item?.openingComment?.trim() || "Не указана"}</Typography>
      {telegram ? <Button component="a" href={telegram} target="_blank" rel="noopener noreferrer" sx={{ alignSelf: "flex-start", minHeight: 44 }}>Обсуждение в Telegram</Button> : !participant && <Typography variant="body2" color="text.secondary">Ссылка на обсуждение пока не указана</Typography>}
      {(item?.state === "RESOLVED" || item?.outcome) && <Stack spacing={1}>
        <Typography variant={participant ? "body2" : undefined} fontWeight={participant ? 600 : undefined}>Решение: {(item?.outcome && outcomes[item.outcome]) || "Не указано"}</Typography>
        <Typography variant={participant ? "body2" : undefined} sx={{ whiteSpace: "pre-wrap" }}>Комментарий решения: {item?.resolutionComment?.trim() || "Не указан"}</Typography>
        <Typography variant={participant ? "caption" : "body2"} color={participant ? "text.secondary" : undefined}>Дата решения: {date(item?.resolvedAt)}</Typography>
      </Stack>}
      {children}
    </Stack>
  </Paper>;
}
