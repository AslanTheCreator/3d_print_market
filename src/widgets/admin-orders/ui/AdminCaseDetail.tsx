"use client";
import { useCallback, useState, type ReactNode } from "react";
import { Alert, Box, Button, Chip, Divider, IconButton, Link, Paper, Stack, Typography } from "@mui/material";
import { AccountBalanceWalletOutlined, AttachFileOutlined, Balance, BoltOutlined, CancelOutlined, Close, CreditCardOutlined, ImageOutlined, Inventory2Outlined, MessageOutlined, SendOutlined } from "@mui/icons-material";
import { AdminImages } from "@/entities/image";
import { adminOrderStatuses, getOrderCaseImageGroups, hasAgentId, OrderDetailGroup, OrderStatusChip, parseOrderDateTimestamp, PaymentProofEvents, useOrderTermsHistory, type OrderCase, type OrderCaseDetail, type OrderStatus } from "@/entities/order";
import { AdminOrderCaseForms, useAdminCaseManagement } from "@/features/admin-order-case-management";
import { confirmDiscardChanges, formatDateTime, parsePositiveSafeInteger } from "@/shared/lib";
import { RequestFeedback } from "@/shared/ui/request-feedback";
import { formatCaseAmount } from "../model/formatCaseAmount";
import { useCaseParticipants } from "../model/useCaseParticipants";

function Section({ title, icon, children, testId, sx }: { title: string; icon: ReactNode; children: ReactNode; testId?: string; sx?: object }) {
  return <Paper variant="outlined" component="section" data-testid={testId} sx={{ borderRadius: 1.5, minWidth: 0, overflowWrap: "anywhere", ...sx }}>
    <Stack direction="row" alignItems="center" gap={1} sx={{ px: 1.5, py: 0.75, bgcolor: "#f7f7fa", borderBottom: 1, borderColor: "divider", borderTopLeftRadius: 12, borderTopRightRadius: 12 }}>
      {icon}<Typography component="h3" fontSize={{ xs: 16, sm: 17 }} fontWeight={700}>{title}</Typography>
    </Stack>
    <Stack spacing={0.75} sx={{ p: { xs: 1, sm: 1.5 }, minWidth: 0 }}>{children}</Stack>
  </Paper>;
}

function CaseKindChip({ kind }: { kind: OrderCase["kind"] }) {
  if (kind === "CANCELLATION_REQUEST") return <Chip size="small" icon={<CancelOutlined />} label="Запрос отмены" sx={{ bgcolor: "#fff1dc", color: "#8a4400" }} />;
  if (kind === "DISPUTE") return <Chip size="small" icon={<Balance />} label="Спор" sx={{ bgcolor: "#fbe4e9", color: "#a30c37" }} />;
  if (kind === "PAYMENT_APPEAL") return <Chip size="small" icon={<CreditCardOutlined />} label="Апелляция по оплате" title="Обращение об оплате после отмены заказа" sx={{ bgcolor: "#e4f2f8", color: "#07556b" }} />;
  return <Chip size="small" label="Неизвестный тип обращения" />;
}

function CaseStateChip({ state }: { state: OrderCase["state"] }) {
  return <Chip size="small" color={state === "OPEN" ? "info" : state === "RESOLVED" ? "success" : "default"} label={state === "OPEN" ? "Открыто" : state === "RESOLVED" ? "Завершено" : "Состояние не подтверждено"} />;
}

function CaseDate({ value }: { value?: string | null }) {
  if (typeof value !== "string") return <>Дата не указана</>;
  const raw = value.trim();
  const isoDay = /^(\d{4}-\d{2}-\d{2})[T ]\d{2}:\d{2}/.exec(raw)?.[1];
  const legacy = /^\d{2}\.\d{2}\.\d{4}[ T]\d{2}:\d{2}(?::\d{2})?$/.test(raw);
  const day = isoDay ? new Date(`${isoDay}T00:00:00Z`) : null;
  if ((!legacy && (!day || !Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== isoDay)) || parseOrderDateTimestamp(raw) === null) return <>Дата не указана</>;
  return <>{formatDateTime(raw).replace(/(\d{2}:\d{2}):\d{2}$/, "$1")}</>;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <Box sx={{ display: "grid", gridTemplateColumns: "minmax(96px, .75fr) minmax(0, 1.75fr)", alignItems: "start", gap: 1, minWidth: 0 }}>
    <Typography variant="body2" color="text.secondary">{label}</Typography><Box sx={{ minWidth: 0, fontSize: 14, fontWeight: 600, overflowWrap: "anywhere" }}>{children}</Box>
  </Box>;
}

function Status({ status }: { status?: OrderStatus | null }) {
  return status && adminOrderStatuses.includes(status) ? <Box sx={{ minWidth: 0, "& .MuiChip-root": { minWidth: 0 }, "& .MuiChip-label": { fontSize: 12, overflowWrap: "anywhere" } }}><OrderStatusChip status={status} /></Box>
    : <Typography variant="body2" color="text.secondary">Статус не подтверждён</Typography>;
}

function Participant({ id, lookup, link = false }: { id?: number | null; lookup: ReturnType<typeof useCaseParticipants>; link?: boolean }) {
  const validId = parsePositiveSafeInteger(id);
  if (validId === null) return <>Не указан</>;
  const identity = lookup(validId);
  if (!identity) return <>#{validId}</>;
  return <Stack direction="row" alignItems="center" gap={0.5} flexWrap="wrap" minWidth={0}>
    {link && identity.profileAvailable ? <Link href={`/sellers/${validId}`} target="_blank" rel="noopener noreferrer" underline="hover" sx={{ overflowWrap: "anywhere" }}>{identity.login}</Link> : <Box component="span">{identity.login}</Box>}
    <Typography variant="caption" color="text.secondary">#{validId}</Typography>
  </Stack>;
}

function Incident({ data, lookup }: { data: OrderCaseDetail; lookup: ReturnType<typeof useCaseParticipants> }) {
  const item = data.orderCase;
  const role = item?.openedBy != null && item.openedBy === data.buyerId && item.openedBy !== data.sellerId ? "Покупатель" : item?.openedBy != null && item.openedBy === data.sellerId && item.openedBy !== data.buyerId ? "Продавец" : "Участник";
  const authorIdentity = lookup(item?.openedBy);
  return <Section title="Обстоятельства обращения" icon={<MessageOutlined fontSize="small" />} testId="order-case-card">
    <Field label="Автор:">{item?.openedBy != null ? <>{role} {authorIdentity?.login ? `${authorIdentity.login} · ` : ""}#{item.openedBy}</> : "Не указан"}</Field>
    <Typography variant="body2" sx={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>Причина: {typeof item?.openingComment === "string" && item.openingComment.trim() ? item.openingComment : "Не указана"}</Typography>
    {item?.kind === "PAYMENT_APPEAL" && <Typography variant="caption" color="text.secondary">Обращение об оплате после отмены заказа.</Typography>}
  </Section>;
}

function LinkedOrder({ data, lookup }: { data: OrderCaseDetail; lookup: ReturnType<typeof useCaseParticipants> }) {
  return <Section title="Связанный заказ" icon={<Inventory2Outlined fontSize="small" />} testId="admin-case-linked-order">
    <Field label="Заказ:">#{data.orderCase?.orderId ?? "не указан"}</Field>
    <Field label="Покупатель:"><Participant id={data.buyerId} lookup={lookup} /></Field>
    <Field label="Продавец:"><Participant id={data.sellerId} lookup={lookup} link /></Field>
    <Field label="Количество:">{typeof data.count === "number" && Number.isFinite(data.count) ? `${data.count} шт.` : "Не указано"}</Field>
    <Divider />
    <Field label="Предыдущий статус:"><Status status={data.orderCase?.previousOrderStatus} /></Field>
    <Field label="Текущий статус:"><Status status={data.orderStatus} /></Field>
  </Section>;
}

function Finance({ data }: { data: OrderCaseDetail }) {
  return <Section title="Финансовые сведения" icon={<AccountBalanceWalletOutlined fontSize="small" />} sx={{ order: 3 }}>
    <Stack direction="row" alignItems="baseline" gap={1}>
      <Typography variant="body2" sx={{ flex: "1 1 0", minWidth: 0 }}>Стоимость товаров за вычетом предусмотренной предоплаты</Typography>
      <Typography fontWeight={800} textAlign="right" sx={{ fontVariantNumeric: "tabular-nums", flexShrink: 0, maxWidth: "45%", minWidth: 0, overflowWrap: "anywhere" }}>{formatCaseAmount(data.totalPrice, data.currency)}</Typography>
    </Stack>
    <Divider />
    <Stack direction="row" alignItems="baseline" gap={1}>
      <Typography variant="body2" sx={{ flex: "1 1 0", minWidth: 0 }}>Предусмотренная предоплата</Typography>
      <Typography fontWeight={800} textAlign="right" sx={{ fontVariantNumeric: "tabular-nums", flexShrink: 0, maxWidth: "45%", minWidth: 0, overflowWrap: "anywhere" }}>{formatCaseAmount(data.prepaymentAmount, data.currency)}</Typography>
    </Stack>
    <Divider />
    <Typography variant="caption" color="text.secondary">По данным обращения. Полный расчёт заказа и фактически полученная сумма недоступны.</Typography>
  </Section>;
}

const outcomeLabel = (outcome: OrderCase["outcome"]) => {
  switch (outcome) {
    case "BUYER": return "В пользу покупателя";
    case "SELLER": return "В пользу продавца";
    case "CANCELLED": return "Заказ отменён";
    case "REJECTED": return "Запрос отмены отклонён";
    case "LEGACY": return "Решение по историческому спору";
    default: return "Исход не подтверждён";
  }
};

function Result({ item }: { item: OrderCase }) {
  return <Stack spacing={0.75} data-testid="admin-case-result">
    <Typography fontWeight={700}>{outcomeLabel(item.outcome)}</Typography>
    <Typography variant="body2" sx={{ whiteSpace: "pre-wrap" }}>Обоснование решения: {typeof item.resolutionComment === "string" && item.resolutionComment.trim() ? item.resolutionComment : "Не указано"}</Typography>
    <Typography variant="caption" color="text.secondary">Дата решения: <CaseDate value={item.resolvedAt} /></Typography>
    <Typography variant="body2">Решение принял: {parsePositiveSafeInteger(item.resolvedBy) !== null ? `участник #${item.resolvedBy}` : "Не указан"}</Typography>
  </Stack>;
}

function Proof({ id, groups, data, session }: { id: number; groups: ReturnType<typeof getOrderCaseImageGroups>; data: OrderCaseDetail; session: number | null }) {
  const [issue, setIssue] = useState(false);
  return <Box sx={{ display: "grid", gridTemplateColumns: issue ? "minmax(0, 1fr)" : "96px minmax(0, 1fr)", alignItems: "start", gap: 1.25, minWidth: 0 }}>
    <AdminImages ids={[id]} session={session} compactEvidence singleKnownFile viewerLabel="Подтверждение оплаты" onIssueChange={setIssue} />
    <Stack minWidth={0} spacing={0.25}>
      <Typography variant="body2" fontWeight={700}>{data.paymentProofImageId === id ? "Текущий чек об оплате" : "Подтверждение оплаты"}</Typography>
      <PaymentProofEvents imageId={id} events={groups.proofEvents} current={data.paymentProofImageId} status={data.orderStatus} />
    </Stack>
  </Box>;
}

export function AdminCaseDetail({ caseId, session, close }: { caseId: number; session: number | null; close: () => void }) {
  const action = useAdminCaseManagement(caseId, session);
  const { detail } = action;
  const data = detail.data;
  const item = data?.orderCase;
  const canReadHistory = hasAgentId(data?.sellerId) && hasAgentId(item?.orderId);
  const history = useOrderTermsHistory(item?.orderId ?? 0, { role: "admin", agentId: data?.sellerId ?? 0 }, action.canViewImages);
  const groups = data ? getOrderCaseImageGroups({ images: data.orderImages ?? [], paymentProofImageId: data.paymentProofImageId }, [data], history.data) : null;
  const lookup = useCaseParticipants(data, session, action.canViewImages);
  const terminal = item?.state === "RESOLVED" || item?.outcome === "LEGACY";
  const [attachmentsOpen, setAttachmentsOpen] = useState(false);
  const [attachmentIssue, setAttachmentIssue] = useState(false);
  const onAttachmentIssue = useCallback((issue: boolean) => { setAttachmentIssue(issue); if (issue) setAttachmentsOpen(true); }, []);
  const showFileGroups = action.canViewImages && groups && (!history.isPending || !canReadHistory);
  const historyIncomplete = groups && (history.data?.some(event => event.incomplete) || (history.data !== undefined && groups.proofEvents.length !== history.data.filter(event => event.kind !== "DELIVERY_CHANGED").length));
  return <Stack sx={{ height: "100%", minHeight: 0, minWidth: 0, overflowWrap: "anywhere" }}>
    <Box component="header" sx={{ flexShrink: 0, px: { xs: 1.5, sm: 2.5 }, py: { xs: 0.75, sm: 1.5 }, borderBottom: 1, borderColor: "divider", bgcolor: "background.paper" }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" gap={1}>
        <Typography component="h2" fontSize={{ xs: 22, sm: 26 }} fontWeight={800} lineHeight={1.2}>Обращение №{caseId}</Typography>
        <IconButton aria-label="Закрыть обращение" disabled={action.state.busy} onClick={() => { if (confirmDiscardChanges()) close(); }}><Close /></IconButton>
      </Stack>
      {item && <Stack direction="row" alignItems="center" flexWrap="wrap" gap={0.75}>
        <Typography variant="body2" color="text.secondary"><CaseDate value={item.createdAt} /></Typography>
        <CaseKindChip kind={item.kind} /><CaseStateChip state={item.state} />
      </Stack>}
    </Box>
    <Box data-testid="admin-case-scroll" sx={{ flex: 1, minHeight: 0, overflowY: "auto", overflowX: "hidden", containerType: "inline-size", p: { xs: 1.25, sm: 2 }, bgcolor: "background.paper" }}>
      <Stack spacing={1.25} minWidth={0}>
        <RequestFeedback pending={detail.isFetching} error={detail.error} retry={() => void detail.refetch()} />
        <AdminOrderCaseForms action={action}>{({ feedback, resolution, telegram, showResolution }) => <Stack spacing={1.25} minWidth={0}>
          <Box sx={{ position: "sticky", top: 0, zIndex: 1, bgcolor: "background.paper", "&:not(:has([role=status], [role=alert], button))": { display: "none" } }}>{feedback}</Box>
          {action.canViewImages && groups && <>
            {history.isError && <Alert severity="warning">История платёжных доказательств недоступна для этого заказа. Назначение части файлов может быть неизвестно.</Alert>}
            <RequestFeedback pending={history.isFetching} error={history.error} retry={() => void history.refetch()} />
            {historyIncomplete && <Alert severity="warning" action={<Button color="inherit" onClick={() => void history.refetch()}>Повторить чтение</Button>}>История условий неполна.</Alert>}
          </>}
          {data ? <Box data-testid="admin-case-detail-grid" sx={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 1.25, alignItems: "start",
            "@container (min-width: 930px)": { gridTemplateColumns: "minmax(0, 57fr) minmax(0, 43fr)", gridTemplateAreas: '"left right" "attachments right"', gridTemplateRows: "auto 1fr" } }}>
            <Stack sx={{ display: "contents", "@container (min-width: 930px)": { display: "flex", gridArea: "left", gap: 1.25 }, "& > section:nth-of-type(1)": { order: 1 }, "& > section:nth-of-type(2)": { order: 2 }, "& > section:nth-of-type(3)": { order: 4 }, "& > section:nth-of-type(4)": { order: 5 } }}>
              <Incident data={data} lookup={lookup} />
              <LinkedOrder data={data} lookup={lookup} />
              {action.canViewImages && groups && <>
                <Section title="Доказательства обращения" icon={<ImageOutlined fontSize="small" />}>
                  {showFileGroups && (groups.cases[0].imageIds.length ? <AdminImages session={session} ids={groups.cases[0].imageIds} compactEvidence viewerLabel="Доказательства обращения" /> : <Typography variant="body2" color="text.secondary">Доказательства не представлены в доступных данных.</Typography>)}
                </Section>
                <Section title="Подтверждения оплаты" icon={<CreditCardOutlined fontSize="small" />}>
                  {groups.proofIds.length ? groups.proofIds.map(id => <Proof key={id} id={id} groups={groups} data={data} session={session} />) : <Typography variant="body2" color="text.secondary">Подтверждение оплаты не указано в доступных данных.</Typography>}
                  <Typography variant="caption" color="text.secondary">Полнота истории платежей обычного заказа ADMIN не гарантирована.</Typography>
                </Section>
              </>}
            </Stack>
            <Stack sx={{ display: "contents", "@container (min-width: 930px)": { display: "flex", gridArea: "right", gap: 1.25 } }}>
              <Finance data={data} />
              {(showResolution || terminal) && <Section title={terminal ? "Результат рассмотрения" : "Решение по обращению"} icon={<BoltOutlined fontSize="small" />} sx={{ order: 6 }}>
                {terminal && item && <Result item={item} />}
                {terminal && showResolution && <><Divider /><Typography variant="body2" color="text.secondary">Сохранённый ввод операции</Typography></>}
                {resolution}
              </Section>}
              <Section title="Обсуждение в Telegram" icon={<SendOutlined fontSize="small" />} sx={{ order: 7 }}>{telegram}</Section>
            </Stack>
            {showFileGroups && groups.orderImageIds.length > 0 && <Paper variant="outlined" sx={{ order: 8, px: 1.5, minWidth: 0, borderRadius: 2, "@container (min-width: 930px)": { gridArea: "attachments" }, "& > section": { borderTop: 0 } }}>
              <OrderDetailGroup title="Дополнительные вложения" collapsible compact icon={<AttachFileOutlined fontSize="small" />} open={attachmentsOpen} onToggle={setAttachmentsOpen} summary={attachmentIssue && "Файлы недоступны"}>
                <Typography variant="caption" color="text.secondary">Файлы заказа, назначение которых может быть неизвестно.</Typography>
                <AdminImages session={session} ids={groups.orderImageIds} compactEvidence viewerLabel="Файлы заказа" onIssueChange={onAttachmentIssue} />
              </OrderDetailGroup>
            </Paper>}
          </Box> : <>{resolution}{telegram}</>}
        </Stack>}</AdminOrderCaseForms>
      </Stack>
    </Box>
  </Stack>;
}
