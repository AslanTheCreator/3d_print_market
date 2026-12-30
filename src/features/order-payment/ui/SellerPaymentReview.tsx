"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Typography } from "@mui/material";
import { Payment } from "@mui/icons-material";
import { toOrderImageDataUrl, useOrderImagesQuery } from "@/entities/image";
import { adminOrderPageOptions, readParticipantOrders, shareOrderRows, orderQueryKeys, type AdminOrderDto, type AdminOrderFilter, type AdminOrderPage, type ListOrdersDto, type ListOrdersModel } from "@/entities/order";
import { subscribeToCache, usePrivateScope } from "@/shared/lib/query";
import { useRetainedMount } from "@/shared/hooks";
import { usePaymentReview, type ReviewContext } from "../model/usePaymentReview";
import { useProfileUser, type UserProfileModel } from "@/entities/user";
import { reviewHistory } from "../model/paymentEvidence";
import { PaymentReviewDialog } from "./PaymentReviewDialog";

type Props = { order: ListOrdersModel | AdminOrderDto; available: boolean };
type Review = ReturnType<typeof usePaymentReview>;

type SellerReviewProps = { order: ListOrdersModel; available: boolean; blockedByCase?: boolean; onOpen?: (open: boolean) => void; offPage?: boolean;
  actionTarget?: HTMLElement | null; detailAvailable?: boolean };

export function SellerPaymentReview(props: SellerReviewProps) {
  const client = useQueryClient();
  const scope = usePrivateScope();
  const id = props.order.orderId;
  const subscribe = useMemo(() => (notify: () => void) =>
    subscribeToCache(client, { queries: [scope.key(orderQueryKeys.reviewAttempt(id))] }, notify), [client, scope, id]);
  const read = () => !!client.getQueryData(scope.key(orderQueryKeys.reviewAttempt(id)));
  const hasAttempt = useSyncExternalStore(subscribe, read, read);
  const reviewing = props.order.actualStatus === "AWAITING_PREPAYMENT_APPROVAL" || props.order.actualStatus === "AWAITING_PAYMENT_APPROVAL";
  const mounted = useRetainedMount(reviewing || hasAttempt);
  return mounted ? <MountedSellerPaymentReview {...props} /> : null;
}

function MountedSellerPaymentReview(props: SellerReviewProps) {
  const actor = useProfileUser().data?.id;
  const context = { role: "seller" } as const;
  const review = usePaymentReview(props.order, props.available, context, actor);
  return <ReviewAction key={JSON.stringify([review.scopeId, actor, props.order.orderId])} {...props} context={context} review={review} />;
}

export function AdminPaymentReview({ order, available, session, filter, onOpen, onDismiss }: Props & {
  order: AdminOrderDto; session: number | null; filter: AdminOrderFilter; onOpen: (open: boolean) => void; onDismiss: () => void;
}) {
  const client = useQueryClient();
  const profile = () => client.getQueryData<UserProfileModel>(["admin", session, "access"]);
  const subscribe = useMemo(() => (notify: () => void) =>
    subscribeToCache(client, { queries: [["admin", session, "access"]] }, notify), [client, session]);
  const actor = useSyncExternalStore(subscribe, profile, profile)?.id;
  const context = { role: "admin", agentId: order.sellerId, session, filter } as const;
  const review = usePaymentReview(order, available, context, actor);
  return <ReviewAction key={JSON.stringify([session, actor, filter.agentId, order.sellerId, order.orderId])}
    order={order} available={available} context={context} review={review} onOpen={onOpen} onDismiss={onDismiss} />;
}

function ReviewAction({ order, available, review, context, onOpen, onDismiss, blockedByCase, offPage, actionTarget, detailAvailable }: Props & {
  review: Review; context: ReviewContext; onOpen?: (open: boolean) => void; onDismiss?: () => void; blockedByCase?: boolean; offPage?: boolean;
  actionTarget?: HTMLElement | null; detailAvailable?: boolean;
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (open) onOpen?.(true);
    return () => { if (open) onOpen?.(false); };
  }, [open, onOpen]);
  const prepayment = order.actualStatus === "AWAITING_PREPAYMENT_APPROVAL";
  const reviewing = prepayment || order.actualStatus === "AWAITING_PAYMENT_APPROVAL";
  const state = review.attempt;
  if (blockedByCase && !state?.blocked && !open) return null;
  if (!review.current() || (context.role === "admin" && state?.blocked && state.actor !== review.actor)) {
    if (reviewing && context.role === "admin") return <Typography role="status">Обновите данные заказа и полномочия администратора.</Typography>;
    if (reviewing) {
      const disabled = <Button disabled>{prepayment ? "Подтвердить предоплату" : "Проверить оплату"}</Button>;
      return <>{!offPage && disabled}{actionTarget && createPortal(disabled, actionTarget)}</>;
    }
    return null;
  }
  if (!reviewing && !state?.blocked && !open) return null;
  const label = state?.blocked ? "Проверить результат" : prepayment ? (context.role === "admin" ? "Проверить предоплату" : "Подтвердить предоплату") : "Проверить оплату";
  const trigger = (detail = false) => <Button variant="contained" fullWidth={detail || context.role === "admin"} startIcon={context.role === "admin" && !state?.blocked ? <Payment /> : undefined}
    disabled={!state?.blocked && (!available || detail && !detailAvailable || review.otherBusy || !order.calculation?.known)}
    onClick={() => { if (context.role === "seller") onOpen?.(true); setOpen(true); }}>{label}</Button>;
  return <>
    {context.role === "admin" && state?.blocked && !open && <Alert severity="warning">{state.message || "Проверка платежа ещё не завершена. Проверьте результат."}</Alert>}
    {context.role === "admin" && reviewing && !state?.blocked && review.otherBusy && <Typography variant="body2" role="status">Другая операция по заказу ещё не завершена.</Typography>}
    {(!blockedByCase || state?.blocked) && (!offPage || state?.blocked) && trigger()}
    {actionTarget && (!blockedByCase || state?.blocked) && createPortal(trigger(true), actionTarget)}
    {open && review.current() && <OpenReview context={context} order={order} review={review} close={() => { setOpen(false); onDismiss?.(); }} />}
  </>;
}

function OpenReview({ order, review, close, context }: { order: Props["order"]; review: Review; context: ReviewContext; close: () => void }) {
  const scope = usePrivateScope();
  const client = useQueryClient();
  const options = context.role === "admin" ? adminOrderPageOptions(client, scope, scope.id, context.filter, undefined, review.current) : {
    queryKey: scope.key(orderQueryKeys.sellerOrders()),
    structuralSharing: shareOrderRows(client, scope, "seller"),
    queryFn: ({ signal }: { signal: AbortSignal }) => {
      if (!review.current()) throw new Error("Обновите данные заказа");
      return readParticipantOrders(client, scope, "seller", signal);
    },
  };
  useQuery<AdminOrderPage | ListOrdersDto[]>({ ...options, staleTime: 0, refetchOnMount: "always", retry: false });
  const showOrder = context.role === "seller" || review.currentRow;
  const proofId = showOrder && (order.actualStatus === "AWAITING_PREPAYMENT_APPROVAL" ||
    order.actualStatus === "AWAITING_PAYMENT_APPROVAL") ? order.paymentProofImageId : null;
  const image = useOrderImagesQuery(order.orderId, proofId ? [proofId] : [],
    context.role === "admin" ? { agentId: context.agentId, current: review.current } : undefined);
  const src = image.isSuccess && image.data.length === 1 ? toOrderImageDataUrl(image.data[0]) : null;
  const history = useQuery(review.historyOptions);
  const evidence = reviewHistory(order, history.isSuccess ? history.data : undefined, order.userInfo.id);
  const aligned = evidence.state === "current" || evidence.state === "legacy";
  const job = review.attempt;
  return <PaymentReviewDialog unavailable={!showOrder} agentId={context.role === "admin" ? context.agentId : undefined} order={order} actions={aligned ? review.actions.actions : []}
    historyState={evidence.state} submission={evidence.submission}
    proof={{ id: proofId, src: src ?? undefined, fetching: image.isFetching, retry: () => { void image.refetch(); } }} blocked={!!job?.blocked}
    busy={!!job?.busy} message={job?.message} previousReturn={evidence.previous} onClose={close} onCheck={review.recheck}
    onRefresh={review.refresh} onSubmit={review.submit} key={job?.settledVersion ?? "draft"} />;
}
