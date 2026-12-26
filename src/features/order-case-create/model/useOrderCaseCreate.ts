import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { onlineManager, useQueryClient } from "@tanstack/react-query";
import { imageApi } from "@/entities/image";
import { useProfileUser } from "@/entities/user";
import {
  InvalidCaseReceipt, cancellationReserved, cancellationReservationKeys, competingOrderWrite, competingOrderWriteDependencies, orderCaseEvidence, cancellationHistoryAgrees, getAvailableOrderCaseKinds, readParticipantOrders, shareOrderRows, readParticipantCases, shareParticipantCases, orderQueryKeys, useCreateOrderCase,
  getOrderPaymentBreakdown, cancellationSnapshot, hasCurrentDeliveryVersion,
  type ListOrdersDto, type OrderCaseKind, type OrderUserRole,
} from "@/entities/order";
import { subscribeToCache, usePrivateScope } from "@/shared/lib/query";
import { creationCandidates, matchCreatedCase, getOrderCaseFailure, type CreationIntent } from "./result";

interface Evidence { file: File; imageIds?: number[] }
interface CaseDraft {
  kind: OrderCaseKind | null;
  comment: string;
  files: Evidence[];
  busy: boolean;
  outcome: "draft" | "accepted" | "unknown" | "rejected";
  checked: boolean;
  returnedCaseId?: number;
  invalidReceipt?: boolean;
  intent?: CreationIntent;
  ambiguous?: boolean;
  rejection?: string;
  appealExists?: boolean;
  message: string;
}
const initial: CaseDraft = { returnedCaseId: undefined, invalidReceipt: false, kind: null, comment: "", files: [], busy: false, outcome: "draft", checked: false, intent: undefined, ambiguous: false, rejection: undefined, message: "" };

export function useOrderCaseCreate(orderId: number, role: OrderUserRole, available: boolean, sellerId?: number, buyerId?: number, displayedFreeTerms?: string) {
  const client = useQueryClient();
  const scope = usePrivateScope();
  const profile = useProfileUser();
  const userId = profile.data?.id ?? null;
  const mutation = useCreateOrderCase();
  const mounted = useRef(true);
  const latest = useRef({ orderId, role, available, userId, profileReady: profile.isSuccess });
  latest.current = { orderId, role, available, userId, profileReady: profile.isSuccess };
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const key = scope.key(["orderCaseCreate", orderId]);
  const get = () => client.getQueryData<CaseDraft>(key) ?? initial;
  const cache = client.getQueryCache();
  const subscribeState = useMemo(() => (notify: () => void) =>
    subscribeToCache(client, { queries: [scope.key(["orderCaseCreate", orderId])] }, notify), [client, scope, orderId]);
  const state = useSyncExternalStore(subscribeState, get, get);
  const update = (patch: Partial<CaseDraft>) => {
    if (!scope.isCurrent()) return;
    cache.build(client, { queryKey: key, gcTime: Infinity });
    client.setQueryData<CaseDraft>(key, previous => ({ ...(previous ?? initial), ...patch }));
  };
  const listKey = scope.key(role === "customer" ? orderQueryKeys.customerOrders() : orderQueryKeys.sellerOrders());
  const casesKey = scope.key(orderQueryKeys.cases(orderId));
  const access = { userId, role, inOwnList: true };
  const current = () => scope.isCurrent() && latest.current.userId === userId;
  const sameView = () => mounted.current && latest.current.orderId === orderId && latest.current.role === role && latest.current.profileReady;
  const writeBlocked = (row?: ListOrdersDto) =>
    cancellationReserved(client, scope, orderId, { ownCreate: true, allowAfterCancellation: get().kind === "PAYMENT_APPEAL" }) ||
    competingOrderWrite(client, scope, orderId, row?.product.sellerId ?? sellerId,
      role === "seller" ? row?.userInfo.id ?? buyerId : userId ?? undefined, { create: get().kind });
  const buyer = role === "seller" ? buyerId : userId ?? undefined;
  const subscribeBlocked = useMemo(() => (notify: () => void) => {
    const competing = competingOrderWriteDependencies(scope, orderId, sellerId, buyer);
    return subscribeToCache(client, {
      queries: [...cancellationReservationKeys(scope, orderId), ...(competing.queries ?? [])],
      mutations: competing.mutations,
    }, notify);
  }, [client, scope, orderId, sellerId, buyer]);
  const blocked = useSyncExternalStore(subscribeBlocked, writeBlocked, () => false);
  const read = async (attempt?: AbortSignal) => {
    // Прежний GET и staleTime не подтверждают возможность записи или её результат.
    await Promise.all([client.cancelQueries({ queryKey: listKey, exact: true }), client.cancelQueries({ queryKey: casesKey, exact: true })]);
    if (!current()) throw new Error("Сессия завершена");
    attempt?.throwIfAborted();
    const readSignal = (signal: AbortSignal) => attempt ? AbortSignal.any([signal, attempt]) : signal;
    const fresh = { staleTime: 0, retry: false, networkMode: "always" as const };
    const [orderRead, historyRead] = await Promise.allSettled([
      client.fetchQuery({ ...fresh, queryKey: listKey, structuralSharing: shareOrderRows(client, scope, role === "customer"), queryFn: ({ signal }) => readParticipantOrders(client, scope, role, readSignal(signal), orderId) }),
      client.fetchQuery({ ...fresh, queryKey: casesKey, structuralSharing: shareParticipantCases(client, scope, orderId), queryFn: ({ signal }) => readParticipantCases(client, scope, orderId, readSignal(signal), attempt ? "creation" : false, rows => {
        const draft = get();
        if (!current() || !draft.intent || draft.intent.actor !== userId || draft.ambiguous ||
          (draft.outcome !== "unknown" && draft.outcome !== "accepted")) return;
        const ids = creationCandidates(rows, draft.intent, draft.returnedCaseId).map(row => row.orderCase!.id);
        if (new Set(ids).size > 1) update({ ambiguous: true, checked: false });
      }) }),
    ]);
    if (!current()) throw new Error("Сессия завершена");
    attempt?.throwIfAborted();
    if (orderRead.status === "rejected") throw orderRead.reason;
    if (historyRead.status === "rejected") throw historyRead.reason;
    const orders = orderRead.value;
    const cases = historyRead.value;
    const order = Array.isArray(orders) ? orders.find((item: ListOrdersDto) => item.orderId === orderId) : undefined;
    if (!order) throw new Error("Заказ отсутствует в актуальном списке вашей роли.");
    if (cases.some(detail => (detail.sellerId != null && detail.sellerId !== order.product.sellerId) ||
      (detail.buyerId != null && detail.buyerId !== (role === "customer" ? userId : order.userInfo.id)))) {
      throw new Error("Участники заказа и обращений расходятся.");
    }
    if (cases.some(detail => detail.orderStatus != null && detail.orderStatus !== order.actualStatus)) throw new Error("Статусы заказа и обращений расходятся. Повторите чтение.");
    const evidence = orderCaseEvidence(client, scope, orderId);
    // Даже неполная запись OPEN объясняет запрет создания. Для разрешения нужна полная сверка.
    if (evidence?.incomplete && !cases.some(detail => detail.orderCase?.state === "OPEN")) {
      throw new Error("История обращений неполна. Повторите сверку.");
    }
    if (evidence?.cancelled && !cancellationHistoryAgrees(order, cases)) {
      throw new Error("Решение обращения и история заказа требуют сверки.");
    }
    return { order, cases };
  };
  const check = async () => {
    try {
      const { order, cases } = await read();
      if (!current()) return;
      if (cases.some(row => row.orderCase?.orderId !== orderId || row.orderCase.id == null)) {
        throw new Error("История не подтверждает принадлежность обращений заказу.");
      }
      const draft = get();
      if (draft.rejection === "ORDER_CASE_ALREADY_OPEN") {
        update({ message: "По заказу уже открыто обращение. Ответ 409 не содержит ID. История обновлена, повтор заблокирован до достоверной связи с решением." });
        return;
      }
      const pendingResult = draft.outcome === "accepted" || draft.outcome === "unknown";
      const match = pendingResult && draft.intent && draft.intent.actor === userId && draft.intent.orderId === orderId
        ? matchCreatedCase(cases, draft.intent, order.actualStatus, draft.returnedCaseId, getOrderPaymentBreakdown(order).fullyCovered) : undefined;
      if (draft.ambiguous || match?.ambiguous) {
        update({ ambiguous: true, checked: false, message: "Найдено несколько подходящих обращений. Связь с отправкой не установлена. Доступна только проверка истории." });
        return;
      }
      const found = !draft.invalidReceipt && match?.confirmed;
      if ((draft.outcome === "accepted" || draft.outcome === "unknown") && found) {
        update({ outcome: "accepted", checked: true, message: "Обращение создано. Заказ и история обновлены." });
      } else if (draft.outcome === "accepted") {
        update({ message: "Обращение принято сервером, но ещё не подтверждено в истории. Повторите чтение; повторное создание заблокировано." });
      } else if (draft.outcome === "unknown") {
        update({ message: "Результат отправки не подтверждён. Повторная отправка заблокирована; проверьте результат позже." });
      } else {
        const allowed = draft.kind && !(draft.kind === "PAYMENT_APPEAL" && draft.appealExists) && getAvailableOrderCaseKinds(order, cases, access).includes(draft.kind);
        update({ outcome: "draft", intent: undefined, message: `${draft.rejection === "PAYMENT_APPEAL_ALREADY_EXISTS" ? "Обращение об оплате после отмены уже создавалось." : draft.message} Данные обновлены.${allowed ? " Можно повторить отправку явно." : " Создание этого обращения сейчас недоступно."}` });
      }
    } catch {
      update({ checked: false, message: get().outcome === "accepted"
        ? "Обращение принято. Не удалось обновить заказ или историю. Повторите чтение; повторное создание заблокировано."
        : "Не удалось проверить результат. Повторите чтение; комментарий и загруженные файлы сохранены." });
    }
  };
  const submit = async (comment: string) => {
    if (writeBlocked()) return;
    const draft = get();
    if (draft.kind === "PAYMENT_APPEAL" && (draft.appealExists || orderCaseEvidence(client, scope, orderId)?.appealExists)) return;
    if (!current() || !Number.isSafeInteger(userId) || !userId || userId <= 0 || !mounted.current || !latest.current.available || !latest.current.profileReady || draft.busy || draft.outcome !== "draft" || !draft.kind || !comment.trim()) return;
    update({ busy: true, comment: comment.trim(), message: "" });
    const connection = new AbortController();
    const signal = AbortSignal.any([connection.signal, scope.signal]);
    const unsubscribe = onlineManager.subscribe(online => { if (!online) connection.abort(); });
    if (!onlineManager.isOnline() || globalThis.navigator?.onLine === false) connection.abort();
    let posting = false;
    const freeTermsAgree = (row: ListOrdersDto) => {
      if (draft.kind === "PAYMENT_APPEAL") return true;
      const free = getOrderPaymentBreakdown(row).freeOrder;
      if (!free && displayedFreeTerms === undefined) return true;
      return free && displayedFreeTerms === cancellationSnapshot(row) && hasCurrentDeliveryVersion(client, scope, row) &&
        (sellerId === undefined || row.product.sellerId === sellerId) &&
        (role !== "seller" || buyerId === undefined || row.userInfo.id === buyerId);
    };
    try {
      signal.throwIfAborted();
      let snapshot = await read(signal);
      if (!current() || !sameView()) return;
      if (!freeTermsAgree(snapshot.order) || writeBlocked(snapshot.order) || !getAvailableOrderCaseKinds(snapshot.order, snapshot.cases, access).includes(draft.kind)) {
        update({ message: "Действие больше недоступно. Заказ и история обновлены; проверьте статус и открытые обращения." });
        return;
      }
      const evidence = draft.kind === "CANCELLATION_REQUEST" ? [] : draft.files;
      for (let index = 0; index < evidence.length; index++) {
        signal.throwIfAborted();
        if (get().files[index].imageIds) continue;
        const imageIds = await imageApi.saveOrderImage(evidence[index].file, orderId, signal, true);
        if (!current()) return;
        if (get().files.some(file => file.imageIds?.includes(imageIds[0]))) throw new Error("Один ID получен для разных файлов");
        update({ files: get().files.map((file, i) => i === index ? { ...file, imageIds } : file) });
        if (!sameView()) return;
      }
      if (evidence.length) snapshot = await read(signal);
      signal.throwIfAborted();
      if (!current() || !sameView()) return;
      if (!freeTermsAgree(snapshot.order) || writeBlocked(snapshot.order) || !getAvailableOrderCaseKinds(snapshot.order, snapshot.cases, access).includes(draft.kind)) {
        update({ message: "После загрузки файлов состояние заказа изменилось. Создание обращения недоступно; файлы сохранены в заказе." });
        return;
      }
      const imageIds = draft.kind === "CANCELLATION_REQUEST" ? [] : get().files.flatMap(file => file.imageIds ?? []);
      if (draft.kind === "PAYMENT_APPEAL" && orderCaseEvidence(client, scope, orderId)?.appealExists) return;
      const floor = snapshot.cases.reduce((max, row) => Math.max(max, row.orderCase?.id ?? 0), orderCaseEvidence(client, scope, orderId)?.closedThrough ?? 0);
      update({ intent: { orderId, actor: userId, kind: draft.kind, comment: comment.trim(), images: imageIds,
        sellerId: snapshot.order.product.sellerId, buyerId: role === "customer" ? userId : snapshot.order.userInfo.id,
        previousStatus: snapshot.order.actualStatus, floor, baselineKnown: snapshot.cases.every(row => row.orderCase?.orderId === orderId && !!row.orderCase.id) },
        rejection: undefined, returnedCaseId: undefined, invalidReceipt: false, checked: false, ambiguous: false });
      const beforeSend = () => {
        signal.throwIfAborted();
        if (!current() || !sameView() || writeBlocked(snapshot.order)) throw new Error("Условия создания изменились");
        if (displayedFreeTerms !== undefined && draft.kind !== "PAYMENT_APPEAL") {
          const cached = client.getQueryData<ListOrdersDto[]>(listKey)?.find(row => row.orderId === orderId);
          if (!cached || !freeTermsAgree(cached)) throw new Error("Условия бесплатного заказа изменились");
        }
        posting = true;
      };
      const common = { orderId, comment: comment.trim(), signal, beforeSend };
      const returnedCaseId = await mutation.mutateAsync(draft.kind === "CANCELLATION_REQUEST" ? { ...common, kind: draft.kind } : {
        ...common, kind: draft.kind, imageIds,
      });
      if (!current()) return;
      update({ returnedCaseId, outcome: "accepted", message: "Обращение принято. Обновляем заказ и историю." });
      await check();
    } catch (error) {
      if (!current()) return;
      if (posting) {
        const failure = getOrderCaseFailure(error, draft.kind);
        update({ ...failure, appealExists: draft.appealExists || failure.rejection === "PAYMENT_APPEAL_ALREADY_EXISTS", invalidReceipt: error instanceof InvalidCaseReceipt });
        await check();
      } else update({ message: connection.signal.aborted
        ? "Соединение прервано. Обращение не отправлено. Черновик сохранён. После восстановления сети нажмите «Отправить обращение»."
        : "Не удалось прочитать заказ или загрузить файлы. Комментарий и загруженные файлы сохранены; повторите попытку." });
    } finally { unsubscribe(); update({ busy: false }); }
  };
  return {
    state, userId, profile, submit, blocked, appealExists: state.appealExists || orderCaseEvidence(client, scope, orderId)?.appealExists,
    select: (kind: OrderCaseKind) => {
      const draft = get();
      if (!draft.busy && draft.outcome === "draft") update({ kind, message: "" });
    },
    setComment: (comment: string) => { if (!get().busy && get().outcome === "draft") update({ comment }); },
    addFiles: (files: File[]) => { if (!get().busy && get().outcome === "draft" && get().kind !== "CANCELLATION_REQUEST") update({ files: [...get().files, ...files.map(file => ({ file }))] }); },
    removeFile: (index: number) => { if (!get().busy && get().outcome === "draft" && !get().files[index]?.imageIds) update({ files: get().files.filter((_, i) => i !== index) }); },
    finish: () => { if (current() && !get().busy && get().outcome === "accepted" && get().checked) {
      if (get().appealExists) update({ ...initial, appealExists: true });
      else client.removeQueries({ queryKey: key, exact: true });
    } },
    checkResult: async () => {
      if (!current() || get().busy || (get().outcome === "draft" && !get().appealExists)) return;
      update({ busy: true });
      try { await check(); } finally { update({ busy: false }); }
    },
  };
}
