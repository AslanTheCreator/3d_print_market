import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack } from "@mui/material";
import { caseMatchesParty, getOrderCaseImageGroups, OrderCaseCard, OrderCasePartyConflict, useOrderCaseEvidence, useOrderCasesQuery, useOrderTermsHistory, type ListOrdersModel, type OrderCaseDetail, type OrderUserRole } from "@/entities/order";
import { RequestFeedback } from "@/shared/ui/request-feedback";
import { OrderImagesSection } from "./OrderImagesSection";
import { useOrderCaseParty } from "../model/useOrderCaseParty";

export function OrderCaseInformation({ order, detail, role }: { order: ListOrdersModel; detail: OrderCaseDetail; role: OrderUserRole }) {
  const party = useOrderCaseParty(order, role);
  const consistent = !!party?.buyerId && caseMatchesParty(detail, party);
  const terms = useOrderTermsHistory(order.orderId, { role }, consistent && !!detail.caseImages?.length);
  if (!consistent) return <Alert severity="warning">Участники или номер заказа в обращении требуют сверки.</Alert>;
  const groups = getOrderCaseImageGroups(order, [detail], terms.data);
  return <OrderCaseCard detail={detail} participant participants={[
    { id: order.userInfo.id, login: order.userInfo.login },
    { id: order.product.sellerId, login: order.product.sellerLogin },
  ]}>
    {detail.caseImages?.length ? <RequestFeedback pending={terms.isFetching} error={terms.error} retry={() => void terms.refetch()} /> : null}
    {(!detail.caseImages?.length || !terms.isPending) && <OrderImagesSection orderId={order.orderId} imageIds={groups.cases[0].imageIds} kind="case" />}
    {groups.cases[0].proofIds.map(id => <OrderImagesSection key={id} orderId={order.orderId} imageIds={[id]} kind="payment" />)}
  </OrderCaseCard>;
}

export function OrderCaseViewDialog({ order, caseId, role, onClose }: {
  order: ListOrdersModel; caseId: number; role: OrderUserRole; onClose: () => void;
}) {
  const party = useOrderCaseParty(order, role);
  const history = useOrderCasesQuery(order.orderId, party?.buyerId != null, party);
  const evidence = useOrderCaseEvidence(order.orderId);
  const detail = [...(evidence?.resolved ?? []), ...(history.data ?? []), ...(evidence?.open ?? [])]
    .find(row => row.orderCase?.id === caseId);
  const conflict = history.error instanceof OrderCasePartyConflict || (!!detail && (!party?.buyerId || !caseMatchesParty(detail, party))) ||
    (history.data ?? []).some(row => !party || !caseMatchesParty(row, party));
  return <Dialog open onClose={onClose} fullWidth maxWidth="sm">
    <DialogTitle>Обращение по заказу №{order.orderId}</DialogTitle>
    <DialogContent>
      <Stack spacing={2}>
        <RequestFeedback pending={history.isFetching} error={history.error} retry={() => void history.refetch()} />
        {conflict ? <Alert severity="warning">Участники или номер заказа в обращении требуют сверки.</Alert> :
          detail && <OrderCaseInformation order={order} detail={detail} role={role} />}
        {!detail && !history.isFetching && <Alert severity="warning">Данные обращения недоступны. <Button onClick={() => void history.refetch()}>Повторить чтение</Button></Alert>}
        <Button onClick={() => void history.refetch()} disabled={history.isFetching}>Обновить обращение</Button>
      </Stack>
    </DialogContent>
    <DialogActions><Button onClick={onClose}>Закрыть</Button></DialogActions>
  </Dialog>;
}
