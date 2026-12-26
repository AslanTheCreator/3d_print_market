import { useState } from "react";
import { Alert, Button, Link, Paper, Stack, Typography } from "@mui/material";
import { caseMatchesParty, getOrderCaseImageGroups, OrderCaseCard, OrderCasePartyConflict, PaymentProofEvents, useOrderCaseEvidence, useOrderTermsHistory, type ListOrdersModel, type OrderUserRole } from "@/entities/order";
import { OrderCaseCreate } from "@/features/order-case-create";
import { PaymentDialog, PaymentReturnNotice, useDisputePayment, useLatestPaymentReturn } from "@/features/order-payment";
import { RequestFeedback } from "@/shared/ui/request-feedback";
import type { useOrderCaseHistory } from "../model/useOrderCaseHistory";
import { OrderImagesSection } from "./OrderImagesSection";
import { useOrderActionsRecovery } from "../model/orderActionsContext";
import { useOrderCaseParty } from "../model/useOrderCaseParty";

export function OrderCasesSection({ order, state, userRole }: { order: ListOrdersModel; state: ReturnType<typeof useOrderCaseHistory>; userRole: OrderUserRole }) {
  const { history } = state;
  const recovery = useOrderActionsRecovery(order.orderId);
  const evidence = useOrderCaseEvidence(order.orderId);
  const party = useOrderCaseParty(order, userRole)!;
  const partyConflict = !party.buyerId || history.error instanceof OrderCasePartyConflict ||
    (history.data ?? []).some(detail => !caseMatchesParty(detail, party)) ||
    [...(evidence?.open ?? []), ...(evidence?.resolved ?? [])].some(detail => !caseMatchesParty(detail, party));
  const replacementAvailable = !evidence?.open.length && !evidence?.incomplete && !evidence?.cancelled;
  // При ошибке чтения прежние ID остаются доступны, а новые действия требуют успешной сверки.
  const cases = history.isError || partyConflict ? [] : (history.data ?? []);
  const available = !partyConflict && history.isSuccess && !history.isFetching && !state.blocked && recovery.actionsAvailable && !recovery.retryPending;
  const payment = useDisputePayment(order, cases, userRole, available);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const terms = useOrderTermsHistory(order.orderId, { role: userRole }, true);
  const images = getOrderCaseImageGroups(order, partyConflict ? [] : history.data ?? [], terms.data);
  const incompleteTerms = terms.data?.some(event => event.incomplete) ||
    (terms.data !== undefined && images.proofEvents.length !== terms.data.filter(event => event.kind !== "DELIVERY_CHANGED").length);
  const participants = [
    { id: order.userInfo.id, login: order.userInfo.login },
    { id: order.product.sellerId, login: order.product.sellerLogin },
  ];
  const proofAnchor = (id: number) => `order-${order.orderId}-payment-proof-${id}`;
  return <Stack spacing={2}>
    <RequestFeedback pending={terms.isFetching} error={terms.error} retry={() => void terms.refetch()} />
    {incompleteTerms && <Alert severity="warning" action={<Button onClick={() => void terms.refetch()}>Повторить чтение</Button>}>История условий неполна. Назначение части файлов и результаты проверки могут быть неизвестны.</Alert>}
    {userRole === "customer" && <ReplacementActions order={order} available={available && replacementAvailable}
      caseOpen={cases.some(detail => detail.orderCase?.state === "OPEN")} />}
    {!terms.isPending && <OrderImagesSection orderId={order.orderId} imageIds={images.orderImageIds} />}
    {images.proofIds.map(id => <Stack key={id}>
      <PaymentProofEvents events={images.proofEvents} imageId={id} current={order.paymentProofImageId} status={order.actualStatus} />
      <OrderImagesSection id={proofAnchor(id)} orderId={order.orderId} imageIds={[id]} kind="payment" />
    </Stack>)}
    <Paper component="section" variant="outlined" data-testid="order-cases" sx={{ p: { xs: 2, sm: 2.5 }, borderRadius: 2 }}>
      <Stack spacing={2}>
        <Typography component="h3" variant="h6" fontWeight={700}>Обращения</Typography>
        <RequestFeedback pending={history.isFetching} error={history.error} retry={() => void history.refetch()} />
        {partyConflict && <Alert severity="warning" action={<Button onClick={() => void history.refetch()}>Повторить чтение</Button>}>Участники или номер заказа в обращении требуют сверки.</Alert>}
        {state.blocked && <Alert severity="warning" action={<Button disabled={state.syncing} onClick={state.retryOrders}>Обновить заказ</Button>}>
          {state.syncError instanceof Error ? state.syncError.message : "Статус заказа изменился. Обновляем заказ; действия временно недоступны."}
        </Alert>}
        {!partyConflict && history.isSuccess && !history.isFetching && cases.length === 0 && <Typography>Обращений пока нет.</Typography>}
        {payment.canOpen && <Button variant="outlined" sx={{ minHeight: 44 }} onClick={() => { payment.start(); setPaymentOpen(true); }}>Приложить подтверждение оплаты к спору</Button>}
        <PaymentDialog paymentType="dispute" open={paymentOpen} onClose={() => setPaymentOpen(false)} order={order} action={payment} />
        <OrderCaseCreate key={order.orderId} order={order} userRole={userRole} cases={cases}
          available={available} />
        {!history.isError && cases.map((detail, index) => <OrderCaseCard key={detail.orderCase?.id ?? index} detail={detail} participants={participants}>
          {!terms.isPending && <OrderImagesSection orderId={order.orderId} imageIds={images.cases[index].imageIds} kind="case" />}
          {images.cases[index].proofIds.map(id => <Link key={id} href={`#${proofAnchor(id)}`}>Подтверждение оплаты, файл #{id}</Link>)}
        </OrderCaseCard>)}
      </Stack>
    </Paper>
  </Stack>;
}

function ReplacementActions({ order, available, caseOpen }: { order: ListOrdersModel; available: boolean; caseOpen: boolean }) {
  const { returned } = useLatestPaymentReturn(order);
  const [replacementStage, setReplacementStage] = useState<"payment" | "prepayment" | null>(null);
  return <>
    {returned && <>
      <PaymentReturnNotice reason={returned.reason} />
      <Button variant="outlined" disabled={!available || caseOpen} onClick={() => setReplacementStage(order.actualStatus === "AWAITING_PREPAYMENT" ? "prepayment" : "payment")}>Загрузить новый чек</Button>
    </>}
    {replacementStage && <PaymentDialog paymentType={replacementStage}
      order={order} open onClose={() => setReplacementStage(null)} actionsAvailable={available} />}
  </>;
}
