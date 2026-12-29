import { useState, type ReactNode, type RefCallback } from "react";
import { Alert, Box, Button, Link, Paper, Stack, Typography } from "@mui/material";
import { HelpOutline, ReceiptLongOutlined, ChatBubbleOutline, AttachFileOutlined } from "@mui/icons-material";
import { caseMatchesParty, promoCancellationMode, getOrderCaseImageGroups, OrderCaseCard, OrderCasePartyConflict, OrderDetailGroup, PaymentProofEvents, useOrderCaseEvidence, useOrderTermsHistory, type ListOrdersModel, type OrderUserRole } from "@/entities/order";
import { OrderCaseCreate } from "@/features/order-case-create";
import { PaymentDialog, useDisputePayment } from "@/features/order-payment";
import { RequestFeedback } from "@/shared/ui/request-feedback";
import type { useOrderCaseHistory } from "../model/useOrderCaseHistory";
import { OrderImagesSection } from "./OrderImagesSection";
import { useOrderActionsRecovery } from "../model/orderActionsContext";
import { useOrderCaseParty } from "../model/useOrderCaseParty";
import { getOrderActionHint, type OrderListSignal } from "../model/dashboardOrders";

const panelSx = { p: { xs: 1.25, sm: 1.5 }, borderRadius: 2, minWidth: 0, boxShadow: "none" } as const;
const gridPaperSx = { ...panelSx, borderColor: "divider" } as const;

function quantity(count: number, labels: [string, string, string]) {
  const form = new Intl.PluralRules("ru").select(count);
  return `${count} ${labels[form === "one" ? 0 : form === "few" ? 1 : 2]}`;
}

export function OrderCasesSection({ order, state, userRole, signal, product, calculation, delivery, contacts, orderHistory,
  primaryRef, problemRef, warningRef }: {
  order: ListOrdersModel; state: ReturnType<typeof useOrderCaseHistory>; userRole: OrderUserRole; signal?: OrderListSignal;
  product: ReactNode; calculation: ReactNode; delivery: ReactNode; contacts: ReactNode; orderHistory: ReactNode;
  primaryRef: RefCallback<HTMLDivElement>; problemRef: RefCallback<HTMLDivElement>; warningRef: RefCallback<HTMLDivElement>;
}) {
  const { history } = state;
  const recovery = useOrderActionsRecovery(order.orderId);
  const evidence = useOrderCaseEvidence(order.orderId);
  const party = useOrderCaseParty(order, userRole)!;
  const partyConflict = !party.buyerId || history.error instanceof OrderCasePartyConflict ||
    (history.data ?? []).some(detail => !caseMatchesParty(detail, party)) ||
    [...(evidence?.open ?? []), ...(evidence?.resolved ?? [])].some(detail => !caseMatchesParty(detail, party));
  // При ошибке чтения прежние ID остаются доступны, а новые действия требуют успешной сверки.
  const cases = history.isError || partyConflict ? [] : (history.data ?? []);
  const cancellation = promoCancellationMode(order, userRole, cases);
  const available = !partyConflict && history.isSuccess && !history.isFetching && !state.blocked && recovery.actionsAvailable && !recovery.retryPending;
  const payment = useDisputePayment(order, cases, userRole, available);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [proofsOpen, setProofsOpen] = useState(false);
  const [proofHistoryOpen, setProofHistoryOpen] = useState(false);
  const [casesOpen, setCasesOpen] = useState(false);
  const [attachmentsOpen, setAttachmentsOpen] = useState(false);
  const [attachmentsIssue, setAttachmentsIssue] = useState(false);
  const [proofIssues, setProofIssues] = useState<Set<number>>(() => new Set());
  const [caseImageIssues, setCaseImageIssues] = useState<Set<number>>(() => new Set());
  const [closedCasesOpen, setClosedCasesOpen] = useState(false);
  const terms = useOrderTermsHistory(order.orderId, { role: userRole }, true);
  const images = getOrderCaseImageGroups(order, partyConflict ? [] : history.data ?? [], terms.data);
  const incompleteTerms = terms.data?.some(event => event.incomplete) ||
    (terms.data !== undefined && images.proofEvents.length !== terms.data.filter(event => event.kind !== "DELIVERY_CHANGED").length);
  const participants = [
    { id: order.userInfo.id, login: order.userInfo.login },
    { id: order.product.sellerId, login: order.product.sellerLogin },
  ];
  const proofAnchor = (id: number) => `order-${order.orderId}-payment-proof-${id}`;
  const proofPosition = (id: number) => images.proofIds.length > 1 ? images.proofIds.indexOf(id) + 1 : undefined;
  const latestEvent = images.proofEvents.at(-1);
  const primaryProofIds = images.proofIds.filter(id => id === order.paymentProofImageId ||
    (order.paymentProofImageId == null && latestEvent?.kind === "PAYMENT_RETURNED" && latestEvent.imageId === id));
  const historicalProofIds = images.proofIds.filter(id => !primaryProofIds.includes(id));
  const proofIssue = images.proofIds.some(id => proofIssues.has(id));
  const historyIssue = historicalProofIds.some(id => proofIssues.has(id));
  const reviewing = order.actualStatus === "AWAITING_PREPAYMENT_APPROVAL" || order.actualStatus === "AWAITING_PAYMENT_APPROVAL";
  const primaryProofVisible = primaryProofIds.length > 0 && (reviewing || order.paymentProofImageId == null && latestEvent?.kind === "PAYMENT_RETURNED");
  const proof = (id: number) => <Stack key={id} direction={{ xs: "column", sm: proofIssues.has(id) ? "column" : "row" }} gap={1.5} alignItems="flex-start" sx={{ borderBottom: 1, borderColor: "divider", pb: 1, minWidth: 0 }}>
    <OrderImagesSection id={proofAnchor(id)} orderId={order.orderId} imageIds={[id]} kind="payment" hideTitle onIssueChange={issue => {
      if (issue) {
        setProofsOpen(true);
        if (historicalProofIds.includes(id)) setProofHistoryOpen(true);
      }
      setProofIssues(previous => {
        if (previous.has(id) === issue) return previous;
        const next = new Set(previous);
        if (issue) next.add(id); else next.delete(id);
        return next;
      });
    }} />
    <Box sx={{ flex: 1, minWidth: 0 }}><PaymentProofEvents events={images.proofEvents} imageId={id} current={order.paymentProofImageId} status={order.actualStatus} participant position={proofPosition(id)} /></Box>
  </Stack>;
  const caseCards = cases.map((detail, index) => ({ detail, card: <OrderCaseCard key={detail.orderCase?.id ?? index} detail={detail} participants={participants} compact participant>
    {!terms.isPending && <OrderImagesSection orderId={order.orderId} imageIds={images.cases[index].imageIds} kind="case" onIssueChange={issue => {
      if (issue) {
        setCasesOpen(true);
        if (detail.orderCase?.state === "RESOLVED") setClosedCasesOpen(true);
      }
      const key = detail.orderCase?.id ?? -(index + 1);
      setCaseImageIssues(previous => {
        if (previous.has(key) === issue) return previous;
        const next = new Set(previous);
        if (issue) next.add(key); else next.delete(key);
        return next;
      });
    }} />}
    {images.cases[index].proofIds.map(id => <Link key={id} href={`#${proofAnchor(id)}`} sx={{ display: "inline-flex", alignItems: "center", alignSelf: "flex-start", minHeight: 44, overflowWrap: "anywhere" }} onClick={event => {
      event.preventDefault();
      setProofsOpen(true);
      setProofHistoryOpen(true);
      requestAnimationFrame(() => {
        const target = document.getElementById(proofAnchor(id));
        target?.scrollIntoView({ block: "nearest" });
        target?.focus({ preventScroll: true });
      });
    }}>Посмотреть подтверждение оплаты{proofPosition(id) != null ? ` (${proofPosition(id)})` : ""}</Link>)}
  </OrderCaseCard> }));
  const activeCases = caseCards.filter(({ detail }) => detail.orderCase?.state !== "RESOLVED");
  const closedCases = caseCards.filter(({ detail }) => detail.orderCase?.state === "RESOLVED");
  const caseImagesIssue = cases.some((detail, index) => caseImageIssues.has(detail.orderCase?.id ?? -(index + 1)));
  const forceCasesOpen = !!activeCases.length || !!evidence?.open.length || payment.canOpen || caseImagesIssue || history.isPending || history.isError || partyConflict || state.blocked;
  const openCount = cases.filter(detail => detail.orderCase?.state === "OPEN").length;
  const caseSummary = !history.isSuccess || partyConflict || state.blocked ? "Нужна сверка" : openCount ? quantity(openCount, ["открытое обращение", "открытых обращения", "открытых обращений"]) : "Нет открытых";
  const hint = signal?.pending ? "Действие выполняется. Дождитесь результата." : signal?.recovery || state.blocked ? "Проверьте актуальные данные заказа." :
    signal?.openCase || activeCases.length ? "По заказу открыто обращение. Ожидайте решения." : signal?.blocked ? "Действие ожидает завершения проверки." : getOrderActionHint(order, userRole);

  return <Stack spacing={1.25} minWidth={0}>
    {partyConflict && <Alert severity="warning" action={<Button onClick={() => void history.refetch()}>Повторить чтение</Button>}>Участники или номер заказа в обращении требуют сверки.</Alert>}
    {state.blocked && <Alert severity="warning" action={<Button disabled={state.syncing} onClick={state.retryOrders}>Обновить заказ</Button>}>
      {state.syncError instanceof Error ? state.syncError.message : "Статус заказа изменился. Обновляем заказ; действия временно недоступны."}
    </Alert>}
    {history.isError && <RequestFeedback error={history.error} retry={() => void history.refetch()} />}
    <Box ref={warningRef} data-order-action-for={order.orderId} sx={{ "&:empty": { display: "none" } }} />
    <Box sx={{ display: "grid", gap: 1.25, alignItems: "start", gridTemplateColumns: { xs: "minmax(0, 1fr)", md: "minmax(0, 3fr) minmax(0, 2fr)" },
      gridTemplateAreas: { xs: '"product" "payment" "delivery"', md: '"product payment" "delivery payment"' }, gridTemplateRows: { md: "min-content 1fr" } }}>
      <Paper variant="outlined" sx={{ ...gridPaperSx, gridArea: "product" }}>{product}</Paper>
      <Paper variant="outlined" sx={{ ...panelSx, gridArea: "payment", bgcolor: { xs: "background.paper", md: "grey.50" } }}>
        <Stack spacing={1} minWidth={0}>
          <Typography component="h3" variant="subtitle1" fontWeight={700}>Оплата</Typography>
          {calculation}
          {(terms.isPending || terms.isFetching || terms.isError) && <Box data-testid="order-terms-feedback"><RequestFeedback pending={terms.isPending || terms.isFetching} error={terms.error} retry={() => void terms.refetch()} /></Box>}
          {incompleteTerms && <Alert severity="warning" action={<Button onClick={() => void terms.refetch()}>Повторить чтение</Button>}>История условий неполна. Назначение части файлов и результаты проверки могут быть неизвестны.</Alert>}
          <Stack spacing={0.75} sx={{ borderTop: 1, borderColor: "divider", pt: 1 }}>
            {hint && <Typography variant="body2" color="text.secondary">{hint}</Typography>}
            <Stack ref={primaryRef} data-order-action-for={order.orderId} spacing={0.75} sx={{ "&:empty": { display: "none" } }} />
          </Stack>
        </Stack>
      </Paper>
      <Paper variant="outlined" sx={{ ...gridPaperSx, gridArea: "delivery", "& > section": { borderTop: 0, pt: 0 } }}>{delivery}</Paper>
    </Box>
    <Paper variant="outlined" sx={{ ...gridPaperSx, "&:not(:has([data-order-problem-content]))": { display: "none" } }} data-testid="order-problem">
      <Stack spacing={1}>
        <Stack direction="row" gap={0.75} alignItems="center"><HelpOutline fontSize="small" color="action" /><Typography component="h3" fontWeight={700} variant="subtitle1">Проблема с заказом?</Typography></Stack>
        <Stack direction={{ xs: "column", md: "row" }} gap={1} alignItems={{ md: "flex-start" }} flexWrap="wrap"
          sx={{ "& .MuiButton-outlined": { borderColor: "divider" }, "& > [data-testid='order-case-create']:has(form, [role='alert'], [role='status'])": { flexBasis: "100%" } }}>
          <Stack ref={problemRef} data-order-action-for={order.orderId} spacing={0.75} sx={{ "&:empty": { display: "none" } }} />
          <OrderCaseCreate key={order.orderId} order={order} userRole={userRole} cases={cases} available={available}
            cancellationLaunchedElsewhere={cancellation === "direct" || cancellation === "request"} />
        </Stack>
      </Stack>
    </Paper>
    <Paper variant="outlined" sx={{ ...gridPaperSx, py: 0, "& > section:first-of-type": { borderTop: 0 } }}>
      {images.proofIds.length > 0 && <OrderDetailGroup title="Подтверждения оплаты" icon={<ReceiptLongOutlined fontSize="small" />} compact
        summary={quantity(images.proofIds.length, ["чек", "чека", "чеков"])} collapsible={!primaryProofVisible && !proofIssue}
        open={proofsOpen || primaryProofVisible || proofIssue} onToggle={setProofsOpen}>
        {primaryProofIds.map(proof)}
        {historicalProofIds.length > 0 && <OrderDetailGroup title={`История чеков (${historicalProofIds.length})`} collapsible={!historyIssue} open={proofHistoryOpen || historyIssue} onToggle={setProofHistoryOpen}>
          <Stack spacing={1.25}>{historicalProofIds.map(proof)}</Stack>
        </OrderDetailGroup>}
      </OrderDetailGroup>}
      <OrderDetailGroup title="Обращения" icon={<ChatBubbleOutline fontSize="small" />} compact testId="order-cases" summary={caseSummary}
        collapsible={!forceCasesOpen} open={casesOpen || forceCasesOpen} onToggle={setCasesOpen}>
        <RequestFeedback pending={history.isPending || history.isFetching} />
        {!partyConflict && history.isSuccess && !history.isFetching && cases.length === 0 && <Typography>Обращений пока нет.</Typography>}
        {payment.canOpen && <Button variant="outlined" sx={{ minHeight: 44 }} onClick={() => { payment.start(); setPaymentOpen(true); }}>Приложить подтверждение оплаты к спору</Button>}
        <PaymentDialog paymentType="dispute" open={paymentOpen} onClose={() => setPaymentOpen(false)} order={order} action={payment} />
        {activeCases.map(({ card }) => card)}
        {closedCases.length > 0 && (activeCases.length > 0 ? <OrderDetailGroup title={`Закрытые обращения (${closedCases.length})`} collapsible={!caseImagesIssue} open={closedCasesOpen || caseImagesIssue} onToggle={setClosedCasesOpen}>
          {closedCases.map(({ card }) => card)}
        </OrderDetailGroup> : closedCases.map(({ card }) => card))}
      </OrderDetailGroup>
      {contacts}
      {!terms.isPending && images.orderImageIds.length > 0 && <OrderDetailGroup title="Дополнительные вложения" compact icon={<AttachFileOutlined fontSize="small" />}
        summary={quantity(images.orderImageIds.length, ["файл", "файла", "файлов"])} collapsible={!attachmentsIssue} open={attachmentsOpen || attachmentsIssue} onToggle={setAttachmentsOpen}>
        <OrderImagesSection orderId={order.orderId} imageIds={images.orderImageIds} hideTitle onIssueChange={issue => {
          setAttachmentsIssue(issue);
          if (issue) setAttachmentsOpen(true);
        }} />
      </OrderDetailGroup>}
      {orderHistory}
    </Paper>
  </Stack>;
}
