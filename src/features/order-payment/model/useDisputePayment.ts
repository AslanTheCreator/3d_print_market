import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { onlineManager, useQueryClient } from "@tanstack/react-query";
import {
  adminOrderCaseKeys, adminOrderKeys, readParticipantOrders, shareOrderRows, cancellationReserved, cancellationReservationKeys, caseRejectionCode, competingOrderWrite, competingOrderWriteDependencies, deliveryVersionKeys,
  getDisputePaymentCase, getOrderPaymentBreakdown, hasAdminOrderCaseAccess, hasCurrentDeliveryVersion, hasTermsVersion, orderCaseEvidence, orderPaymentApi, orderQueryKeys,
  orderTermsApi, readParticipantCases, shareParticipantCases, rememberReviewedCalculation, type ListOrdersDto, type OrderCaseDetail, type OrderUserRole,
} from "@/entities/order";
import { imageApi } from "@/entities/image";
import { useProfileUser, userKeys } from "@/entities/user";
import { subscribeToCache, usePrivateScope } from "@/shared/lib/query";
import { paymentAttemptStore } from "./paymentAttemptStore";
import { confirmedDisputeEvidence, evidenceCandidates, type EvidenceIntent } from "./disputeEvidenceResult";

interface DisputePaymentState {
  token: symbol;
  caseId: number | null;
  version?: number;
  previousStatus?: string;
  previousProof?: number | null;
  observedEventId?: number;
  file: File | null;
  imageId: number | null;
  comment: string;
  busy: boolean;
  outcome: "draft" | "accepted" | "unknown" | "rejected";
  checked: boolean;
  intent?: EvidenceIntent;
  ambiguous?: boolean;
  rejection?: string;
  message: string;
}
const initial: DisputePaymentState = { token: Symbol(), caseId: null, file: null, imageId: null, comment: "", busy: false,
  outcome: "draft", checked: false, message: "" };
const protectedAttempt = (draft?: DisputePaymentState) => !!draft && (draft.busy || draft.outcome === "unknown" ||
  draft.outcome === "rejected" || (draft.outcome === "accepted" && !draft.checked));

export function useDisputePayment(order: ListOrdersDto, cases: readonly OrderCaseDetail[], role: OrderUserRole, available: boolean) {
  const client = useQueryClient();
  const scope = usePrivateScope();
  const profile = useProfileUser();
  const userId = profile.data?.id ?? null;
  const orderId = order.orderId;
  const seller = order.product.sellerId;
  const mounted = useRef(true);
  const latest = useRef({ available, userId, orderId, role, profileReady: profile.isSuccess });
  latest.current = { available, userId, orderId, role, profileReady: profile.isSuccess };
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const key = scope.key(["disputePayment", orderId]);
  const subscribe = useMemo(() => (notify: () => void) =>
    subscribeToCache(client, { queries: [scope.key(["disputePayment", orderId])] }, notify), [client, scope, orderId]);
  const get = () => client.getQueryData<DisputePaymentState>(key) ?? initial;
  const state = useSyncExternalStore(subscribe, get, get);
  const current = () => scope.isCurrent() && latest.current.userId === userId &&
    client.getQueryData<{ id: number }>(scope.key(userKeys.profile()))?.id === userId;
  const sameView = () => current() && mounted.current && latest.current.orderId === orderId &&
    latest.current.role === "customer" && latest.current.profileReady;
  const access = { userId, role, inOwnList: true };
  const candidate = getDisputePaymentCase(order, cases, access);
  function blocked(caseId: number, token?: symbol) {
    const evidenceOwner = { caseId, token };
    const displayed = client.getQueryData<OrderCaseDetail[]>(scope.key(orderQueryKeys.cases(orderId)));
    if (displayed?.some(row => row.orderCase?.id === caseId && row.orderCase.state === "RESOLVED")) return true;
    return cancellationReserved(client, scope, orderId, { evidenceOwner, sellerId: seller, buyerId: userId ?? undefined }) ||
      competingOrderWrite(client, scope, orderId, seller, userId ?? undefined, { evidenceOwner });
  }
  const unavailable = () => !candidate?.orderCase?.id || !!blocked(candidate.orderCase.id);
  const subscribeBlocked = useMemo(() => (notify: () => void) => {
    const competing = competingOrderWriteDependencies(scope, orderId, seller, userId ?? undefined);
    return subscribeToCache(client, {
      queries: [...cancellationReservationKeys(scope, orderId), ...(competing.queries ?? []), scope.key(orderQueryKeys.cases(orderId))],
      mutations: competing.mutations,
    }, notify);
  }, [client, scope, orderId, seller, userId]);
  const incompatible = useSyncExternalStore(subscribeBlocked, unavailable, unavailable);
  const store = paymentAttemptStore(client, scope, orderId, seller, key, [], protectedAttempt, unavailable, Infinity);
  const currentVersion = (row: ListOrdersDto) => hasTermsVersion(row.termsVersion) &&
    row.termsVersion >= (store.minimumVersion() ?? 0) && hasCurrentDeliveryVersion(client, scope, row);
  const subscribeVersion = useMemo(() => (notify: () => void) =>
    subscribeToCache(client, { queries: deliveryVersionKeys(scope, orderId, seller) }, notify), [client, scope, orderId, seller]);
  const versionCurrent = useSyncExternalStore(subscribeVersion, () => currentVersion(order), () => currentVersion(order));
  const target = available && profile.isSuccess && !incompatible && versionCurrent ? candidate : null;
  const patch = (changes: Partial<DisputePaymentState>, token = get().token) => {
    if (current()) store.update({ ...get(), ...changes, token });
  };

  const listKey = scope.key(orderQueryKeys.customerOrders());
  function listStillAgrees(row: ListOrdersDto) {
    const cached = client.getQueryData<ListOrdersDto[]>(listKey)?.filter(item => item.orderId === orderId);
    return cached?.length === 1 && cached[0].product.sellerId === seller && cached[0].termsVersion === row.termsVersion &&
      cached[0].actualStatus === row.actualStatus && cached[0].paymentProofImageId === row.paymentProofImageId &&
      cached[0].deliveryCarrier === row.deliveryCarrier && cached[0].deliveryAddress === row.deliveryAddress &&
      getOrderPaymentBreakdown(cached[0]).fingerprint === getOrderPaymentBreakdown(row).fingerprint;
  }
  const casesKey = scope.key(orderQueryKeys.cases(orderId));
  const read = async (attempt: AbortSignal, withHistory: boolean) => {
    attempt.throwIfAborted();
    if (!current()) throw new Error("Сессия завершена");
    // Собственный GET каждой попытки: общий refetch/отмена соседнего заказа не определяет сырой результат.
    const ordersRead = readParticipantOrders(client, scope, "customer", attempt, orderId).then(rows => {
      attempt.throwIfAborted();
      if (!current()) throw new Error("Сессия завершена");
      client.setQueryData(listKey, previous => shareOrderRows(client, scope, true)(previous, rows));
      return rows;
    });
    const [orders, history, terms] = await Promise.allSettled([
      ordersRead,
      readParticipantCases(client, scope, orderId, attempt, "evidence", rows => {
        if (rows.some(row => row.orderCase?.orderId !== orderId || row.buyerId !== userId || row.sellerId !== seller)) {
          throw new Error("Участники заказа и обращений расходятся");
        }
      }, async () => {
        const row = (await ordersRead).find(row => row.orderId === orderId && row.product.sellerId === seller);
        if (row && listStillAgrees(row) && currentVersion(row)) return row;
      }).then(rows => {
        attempt.throwIfAborted();
        if (!current()) throw new Error("Сессия завершена");
        client.setQueryData(casesKey, previous => shareParticipantCases(client, scope, orderId)(previous, rows));
        return rows;
      }),
      withHistory ? orderTermsApi.disputeHistory(orderId, attempt) : Promise.resolve([]),
    ]);
    attempt.throwIfAborted();
    if (!current()) throw new Error("Сессия завершена");
    if (terms.status === "rejected") throw terms.reason;
    const draft = get();
    if (draft.intent) {
      const matches = evidenceCandidates(terms.value, draft.intent);
      if (matches.length > 1 || (matches.length && draft.observedEventId != null && matches[0].id !== draft.observedEventId)) {
        patch({ ambiguous: true, outcome: draft.outcome === "accepted" ? "accepted" : "unknown" });
      } else if (matches.length && draft.observedEventId == null) patch({ observedEventId: matches[0].id });
    }
    if (orders.status === "rejected") throw orders.reason;
    if (history.status === "rejected") throw history.reason;
    const rows = orders.value.filter(row => row.orderId === orderId && row.product.sellerId === seller);
    const evidence = orderCaseEvidence(client, scope, orderId);
    const resolved = evidence?.resolved;
    if (rows.length !== 1 || !listStillAgrees(rows[0]) || !currentVersion(rows[0]) || history.value.some(detail =>
      (detail.orderCase?.state === "OPEN" && resolved?.some(row => row.orderCase?.id === detail.orderCase?.id)) ||
      detail.orderCase?.orderId !== orderId || detail.buyerId !== userId || detail.sellerId !== seller ||
      detail.orderStatus !== rows[0].actualStatus)) throw new Error("Данные заказа и обращений расходятся");
    store.confirmVersion(rows[0].termsVersion!);
    if (evidence?.incomplete || evidence?.participantIncomplete) throw new Error("История обращений требует сверки");
    return { order: rows[0], cases: history.value, history: terms.value, imageOwners: evidence?.imageOwners };
  };
  const check = async () => {
    try {
      const snapshot = await read(scope.signal, true);
      const draft = get();
      if (draft.outcome === "rejected") {
        const active = getDisputePaymentCase(snapshot.order, snapshot.cases, access);
        if (draft.rejection === "ORDER_TERMS_STALE" && snapshot.order.termsVersion! <= draft.version!) {
          patch({ message: "Сервер отклонил устаревшую версию. Проверьте условия ещё раз." });
        } else {
          const unchanged = active?.orderCase?.id === draft.caseId && snapshot.order.termsVersion === draft.version &&
            active?.orderCase?.previousOrderStatus === draft.previousStatus && snapshot.order.paymentProofImageId === draft.previousProof;
          patch({ outcome: "draft", intent: undefined, imageId: unchanged && draft.rejection !== "IMAGE_NOT_FOUND" ? draft.imageId : null,
            version: snapshot.order.termsVersion!, previousProof: snapshot.order.paymentProofImageId, message: unchanged ? "Отправка отклонена. Данные обновлены. Проверьте чек перед повторной отправкой." :
              "Состояние спора изменилось. Проверьте обновлённые условия перед новой отправкой." });
        }
      } else if (!draft.ambiguous && draft.intent?.buyer === userId && draft.intent &&
          confirmedDisputeEvidence(snapshot.order, snapshot.cases, snapshot.history, draft.intent, snapshot.imageOwners)) {
        rememberReviewedCalculation(client, scope, snapshot.order, { caseId: draft.intent.caseId, imageId: draft.intent.imageId });
        patch({ outcome: "accepted", checked: true, message: "Доказательство оплаты добавлено к спору." });
      } else patch({ message: draft.outcome === "accepted" ? "Подтверждение принято сервером. Ожидается сверка с историей." :
        "Результат отправки неизвестен. Проверьте историю ещё раз." });
    } catch {
      patch({ message: get().outcome === "accepted" ? "Подтверждение принято. Не удалось обновить заказ или историю. Повторите проверку." :
        "Не удалось проверить результат. Файл и комментарий сохранены. Повторите проверку." });
    }
  };
  async function refresh(caseId: number) {
    const keys = [scope.key(orderQueryKeys.sellerOrders()), scope.key(orderQueryKeys.termsHistory(orderId)),
      scope.key(["orderImages", orderId]), scope.key(["orderImages", "admin", seller, orderId]), adminOrderKeys.all(scope.id), adminOrderKeys.history(scope.id, seller, orderId),
      adminOrderCaseKeys.detail(scope.id, caseId)];
    await Promise.all(keys.map(async queryKey => {
      await client.cancelQueries({ queryKey });
      if (current()) await client.invalidateQueries({ queryKey,
        refetchType: queryKey[0] !== "admin" || hasAdminOrderCaseAccess(client, scope.id) ? "active" : "none" });
    }));
  }
  const submit = async () => {
    const draft = get();
    if (!sameView() || !latest.current.available || draft.outcome !== "draft" || !userId || !draft.file ||
        !draft.caseId || candidate?.orderCase?.id !== draft.caseId || !hasTermsVersion(draft.version) || !draft.previousStatus) return;
    const { caseId, version, previousStatus } = draft;
    const token = Symbol();
    // Общий синхронный guard переживает remount и блокирует второй экземпляр формы.
    if (!store.begin({ ...draft, token, busy: true, message: "", intent: undefined, ambiguous: false, observedEventId: undefined })) return;
    const connection = new AbortController();
    const signal = AbortSignal.any([connection.signal, scope.signal]);
    const unsubscribe = onlineManager.subscribe(online => { if (!online) connection.abort(); });
    if (!onlineManager.isOnline() || globalThis.navigator?.onLine === false) connection.abort();
    let posting = false;
    try {
      const valid = (snapshot: Awaited<ReturnType<typeof read>>) => {
        signal.throwIfAborted();
        const active = getDisputePaymentCase(snapshot.order, snapshot.cases, access);
        if (active?.orderCase?.id !== caseId || active.orderCase.previousOrderStatus !== previousStatus ||
            snapshot.order.paymentProofImageId !== draft.previousProof || snapshot.order.termsVersion !== version || blocked(caseId, token)) {
          patch({ ...(active?.orderCase?.id === caseId && version !== snapshot.order.termsVersion && {
            version: snapshot.order.termsVersion!, previousProof: snapshot.order.paymentProofImageId, imageId: null }),
            message: "Состояние спора изменилось. Проверьте обновлённые условия перед отправкой." }, token);
          return false;
        }
        if (!sameView() || !listStillAgrees(snapshot.order) || !currentVersion(snapshot.order)) return false;
        rememberReviewedCalculation(client, scope, snapshot.order, { caseId });
        return true;
      };
      if (!valid(await read(signal, false))) return;
      if (!draft.imageId) {
        const [imageId] = await imageApi.saveOrderImage(draft.file, orderId, signal, true);
        if (!current()) return;
        patch({ imageId }, token);
      }
      signal.throwIfAborted();
      if (!sameView() || blocked(caseId, token)) return;
      // Во время upload администратор мог завершить исходный спор.
      const snapshot = await read(signal, true);
      if (!valid(snapshot)) return;
      const imageId = get().imageId!;
      if (snapshot.cases.some(row => row.caseImages?.includes(imageId))) {
        patch({ imageId: null, message: "Файл уже связан с обращением. Выберите другой чек." }, token);
        return;
      }
      const floor = snapshot.history.reduce((max, event) => Math.max(max, event.id), 0);
      if (new Set(snapshot.history.map(event => event.id)).size !== snapshot.history.length) throw new Error("История содержит повторяющиеся события");
      const reason = draft.comment.trim() || undefined;
      patch({ intent: { orderId, caseId, buyer: userId, seller, imageId, expectedVersion: version, reason, floor,
        previousStatus } }, token);
      posting = true;
      await orderPaymentApi.disputeEvidence(orderId, { expectedVersion: version, imageId, reason }, signal);
      patch({ outcome: "accepted" }, token);
    } catch (error) {
      if (!current()) return;
      if (posting) {
        const rejection = caseRejectionCode(error, "disputeEvidence");
        patch({ outcome: rejection ? "rejected" : "unknown", rejection }, token);
      } else patch({ message: "Не удалось прочитать данные или загрузить файл. Проверьте соединение и повторите отправку вручную." }, token);
    } finally {
      unsubscribe();
      try {
        if (posting && current()) {
          await check();
          if (current()) await refresh(caseId);
        }
      } finally { patch({ busy: false }, token); }
    }
  };
  const editable = () => current() && !get().busy && get().outcome === "draft";
  function startNew() {
    if (!target?.orderCase?.id || !hasTermsVersion(order.termsVersion)) return;
    if (store.begin({ ...initial, caseId: target.orderCase.id, previousStatus: target.orderCase.previousOrderStatus!,
      version: order.termsVersion, previousProof: order.paymentProofImageId, token: Symbol() })) store.confirmVersion(order.termsVersion);
  }
  return { state, profile, submit, canOpen: role === "customer" && (!!target || !!state.caseId && (state.busy || state.outcome !== "draft")),
    canSubmit: !!target && state.caseId === target.orderCase?.id && !state.busy && state.outcome === "draft",
    canStartNew: !!target && state.checked, startNew,
    start: () => { if (target && get().caseId !== target.orderCase?.id) startNew(); },
    setComment: (comment: string) => { if (editable()) patch({ comment }); },
    setFile: (file: File | null) => { if (editable()) patch({ file, imageId: null }); },
    checkResult: async () => {
      if (!current() || role !== "customer" || get().busy || get().checked || get().outcome === "draft") return;
      patch({ busy: true });
      try {
        await check();
        const verified = get();
        if (verified.checked && verified.caseId && current()) await refresh(verified.caseId);
      } finally { patch({ busy: false }); }
    },
  };
}
