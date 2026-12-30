"use client";
import { useId, useState } from "react";
import { Alert, Button, Stack, Typography } from "@mui/material";
import { ExpandMoreRounded } from "@mui/icons-material";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { usePrivateScope } from "@/shared/lib/query";
import { formatDateTime } from "@/shared/lib";
import { orderTermsApi } from "../api/orderTermsApi";
import { deliveryEvents } from "../lib/orderTermsHistory";
import { orderQueryKeys } from "../model/queryKeys";
import { adminOrderKeys } from "../model/adminQueries";
import { hasAdminOrderCaseAccess } from "../model/adminOrderCaseQueries";
import { deliveryCarrierLabels } from "../lib/orderDelivery";
import { hasAgentId, hasTermsVersion, type DeliveryHistoryContext } from "../model/orderTerms";

const amount = (value: string | null | undefined, currency?: string | null) =>
  value === undefined ? "Сумма недоступна" : value === null ? "Уточняется" :
    value === "0.00" ? "Бесплатно" : [value, currency].filter(Boolean).join(" ");
const carrier = (code?: string) => Object.entries(deliveryCarrierLabels).find(([id]) => id === code)?.[1] ?? code ?? "Нет данных";

export function OrderDeliveryTermsHistory({ orderId, context, currency, sellerId, termsVersion }: { orderId: number; context: DeliveryHistoryContext; currency?: string | null; sellerId?: number; termsVersion?: number | null }) {
  const scope = usePrivateScope();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const contentId = useId();
  const participant = context.role !== "admin";
  const query = useQuery({
    queryKey: context.role === "admin" ? adminOrderKeys.history(scope.id, context.agentId, orderId) : scope.key(orderQueryKeys.termsHistory(orderId)),
    queryFn: ({ signal }) => {
      if (!scope.isCurrent() || (context.role === "admin" && !hasAdminOrderCaseAccess(client, scope.id))) {
        throw new Error("Доступ к истории не подтверждён");
      }
      return orderTermsApi.history(context, orderId, signal);
    },
    select: deliveryEvents,
    enabled: open && scope.id !== null && (context.role !== "admin" || hasAgentId(context.agentId)), retry: false,
  });
  const content = <>
      {!participant && <Typography variant="caption" color="text.secondary">Версия условий: {hasTermsVersion(termsVersion) ? termsVersion : "не получена"}</Typography>}
      {query.isPending && <Typography role="status">Загрузка истории…</Typography>}
      {query.isError && <Alert severity="warning" action={<Button onClick={() => void query.refetch()}>Повторить</Button>}>Не удалось загрузить историю условий</Alert>}
      {query.isSuccess && !query.data.length && <Typography>Изменений доставки пока нет</Typography>}
      {query.data?.map((event, index) => <Stack key={event.id ?? index} spacing={0.5} sx={{ overflowWrap: "anywhere", borderLeft: 2, borderColor: "divider", pl: 1 }}>
        <Typography fontWeight={600}>Изменение доставки</Typography>
        {event.incomplete && <Typography color="text.secondary">Часть данных события недоступна</Typography>}
        {event.date && Number.isFinite(Date.parse(event.date)) && <Typography variant={participant ? "caption" : undefined} color={participant ? "text.secondary" : undefined}>{formatDateTime(event.date)}</Typography>}
        {event.actor !== undefined && <Typography variant={participant ? "body2" : undefined}>{!participant ? `Автор #${event.actor}` : event.actor === sellerId ? "Автор: Продавец" : "Автор: Участник"}</Typography>}
        <Typography variant={participant ? "body2" : undefined}>Служба: {carrier(event.before.carrier)} → {carrier(event.after.carrier)}</Typography>
        <Typography variant={participant ? "body2" : undefined}>Адрес: {event.before.address ?? "Нет данных"} → {event.after.address ?? "Нет данных"}</Typography>
        <Typography variant={participant ? "body2" : undefined}>Стоимость: {amount(event.before.amount, currency)} → {amount(event.after.amount, currency)}</Typography>
        {event.reason && <Typography variant={participant ? "body2" : undefined} sx={participant ? { whiteSpace: "pre-wrap" } : undefined}>Причина: {event.reason}</Typography>}
      </Stack>)}
  </>;
  return <Stack spacing={1} sx={{ borderTop: 1, borderColor: "divider" }}>
    <Button sx={{ minHeight: 44, alignSelf: "stretch", textTransform: "none", color: "text.primary", px: 0, justifyContent: "space-between" }} aria-expanded={open} aria-controls={open ? contentId : undefined} onClick={() => setOpen(!open)}
      endIcon={<ExpandMoreRounded sx={{ transform: open ? "rotate(180deg)" : "none" }} />}>История условий доставки</Button>
    {open && <Stack id={contentId} spacing={1}>{content}</Stack>}
  </Stack>;
}
