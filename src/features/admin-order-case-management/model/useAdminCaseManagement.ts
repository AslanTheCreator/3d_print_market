import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { onlineManager, useQueryClient, type QueryKey } from "@tanstack/react-query";
import {
  InvalidCaseReceipt, adminOrderCasesApi, adminOrderCaseKeys, adminOrderKeys, orderQueryKeys, getAdminOrderCaseOutcomes,
  getSafeCaseTelegramUrl, adminCaseDetailOptions, hasAdminOrderCaseAccess, useAdminOrderCaseDetail,
  cancellationHistoryAgrees, type AdminOrderPage, type ListOrdersDto, type OrderCaseDetail, type OrderCaseResolutionOutcome,
} from "@/entities/order";
import { userApi } from "@/entities/user";
import { cartKeys } from "@/entities/cart";
import { productKeys } from "@/entities/product";
import { parsePositiveSafeInteger } from "@/shared/lib";
import { usePrivateMutation, usePrivateScope } from "@/shared/lib/query";
import { caseContext, caseIdentity, getAdminCaseFailure, matchesCaseAttempt, type CaseAttempt, type CaseCommand } from "./result";

interface CaseDraft {
  initialized: boolean; context: string; identity: string; comment: string; outcome: OrderCaseResolutionOutcome | "";
  url: string; baselineUrl: string; busy: boolean; attempt: CaseAttempt | null; telegramAttempt: CaseAttempt | null; message: string; failureMessage: string;
}
const hasIdentity = (detail?: OrderCaseDetail) => !!(detail?.buyerId && detail.sellerId && detail.orderCase?.id && detail.orderCase.orderId && detail.orderCase.kind);
const initial = (detail?: OrderCaseDetail): CaseDraft => ({ initialized: hasIdentity(detail), identity: detail ? caseIdentity(detail) : "", context: detail ? caseContext(detail) : "", comment: "", outcome: "",
  url: detail?.orderCase?.telegramUrl ?? "", baselineUrl: detail?.orderCase?.telegramUrl ?? "", busy: false, attempt: null, telegramAttempt: null, message: "", failureMessage: "" });

function retainDraft(draft: CaseDraft) {
  if (draft.busy) return true;
  if (draft.attempt?.synced && draft.attempt.checked) return false;
  return !!(draft.attempt || draft.telegramAttempt || draft.comment || draft.outcome || draft.url !== draft.baselineUrl);
}

export function useAdminCaseManagement(caseId: number, session: number | null) {
  const client = useQueryClient(); const scope = usePrivateScope();
  const detail = useAdminOrderCaseDetail(session, caseId);
  const key = useMemo(() => ["admin", session, "case-operation", caseId] as const, [session, caseId]);
  const detailKey = adminOrderCaseKeys.detail(session, caseId);
  const mounted = useRef(true); const latest = useRef({ caseId, session }); latest.current = { caseId, session };
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const cache = client.getQueryCache();
  const empty = useMemo(() => initial(detail.data), [detail.data]);
  const get = () => client.getQueryData<CaseDraft>(key) ?? empty;
  const state = useSyncExternalStore(cache.subscribe.bind(cache), get, get);
  const current = () => scope.isCurrent() && scope.id === session && session !== null;
  const hasAccess = () => current() && hasAdminOrderCaseAccess(client, session);
  const callerCurrent = () => hasAccess() && mounted.current && latest.current.caseId === caseId && latest.current.session === session;
  const update = (patch: Partial<CaseDraft>) => { if (current()) {
    const previous = get();
    const next = { ...previous, ...patch };
    if (retainDraft(previous) !== retainDraft(next)) client.removeQueries({ queryKey: key, exact: true });
    cache.build(client, { queryKey: key, ...(retainDraft(next) && { gcTime: Infinity }) });
    client.setQueryData(key, next);
  } };
  useEffect(() => {
    if (!state.initialized && detail.isSuccess && hasIdentity(detail.data) && detail.data.orderCase?.id === caseId && scope.isCurrent() && scope.id === session) {
      client.setQueryData(key, initial(detail.data));
    } else if (state.initialized && detail.isSuccess && !detail.isFetching && !state.busy && !state.attempt &&
      state.url === state.baselineUrl && scope.isCurrent() && scope.id === session) {
      const url = detail.data.orderCase?.telegramUrl ?? "";
      if (url !== state.baselineUrl) client.setQueryData<CaseDraft>(key, previous => previous ? { ...previous, url, baselineUrl: url } : initial(detail.data));
    }
  }, [caseId, client, detail.data, detail.isSuccess, detail.isFetching, key, state.initialized, state.busy, state.attempt, state.url, state.baselineUrl, scope, session]);
  const mutation = usePrivateMutation({ mutationFn: (command: CaseCommand) => command.kind === "resolve"
    ? adminOrderCasesApi.resolve(command.caseId, command) : adminOrderCasesApi.telegram(command.caseId, command.url),
    retry: false, networkMode: "always" });
  const read = async (verifyAccess = false, attempt?: AbortSignal) => {
    if (!hasAccess()) throw new Error("Доступ ADMIN не подтверждён");
    const combined = (signal: AbortSignal) => attempt ? AbortSignal.any([attempt, signal]) : signal;
    if (verifyAccess) {
      await client.cancelQueries({ queryKey: ["admin", session, "access"], exact: true });
      if (!hasAccess()) throw new Error("Доступ ADMIN утрачен");
      await client.fetchQuery({ queryKey: ["admin", session, "access"], staleTime: 0, retry: false, networkMode: "always",
        queryFn: ({ signal }) => userApi.getProfileUser(combined(signal), true) });
      if (!hasAccess()) throw new Error("Доступ ADMIN утрачен");
    }
    await client.cancelQueries({ queryKey: detailKey, exact: true });
    if (!hasAccess()) throw new Error("Доступ ADMIN не подтверждён");
    const fresh = await client.fetchQuery({ ...adminCaseDetailOptions(client, scope, session, caseId, attempt), networkMode: "always" });
    if (!hasAccess()) throw new Error("Доступ ADMIN не подтверждён");
    return fresh;
  };
  const confirmedStockKeys = (detail: OrderCaseDetail, attempt: CaseAttempt): QueryKey[] => {
    const confirmed = attempt.returnedCaseId === attempt.caseId || (attempt.status === "accepted" && attempt.checked);
    // Бесплатный спор из ASSEMBLING также может восстановить остаток. DTO обращения не содержит calculation, поэтому перечитываем возможный остаток.
    const stockOutcome = attempt.kind === "resolve" &&
      ((detail.orderCase?.kind === "CANCELLATION_REQUEST" && attempt.outcome === "CANCELLED") ||
       (detail.orderCase?.kind === "DISPUTE" && detail.orderCase.previousOrderStatus === "ASSEMBLING" && attempt.outcome === "BUYER"));
    if (!confirmed || !stockOutcome || caseIdentity(detail) !== attempt.identity) return [];
    const keys: QueryKey[] = [productKeys.catalog(session), scope.key(cartKeys.all)];
    const productId = attempt.stockProductId ?? parsePositiveSafeInteger(detail.productId);
    if (productId !== null) keys.push(productKeys.detail(productId));
    return keys;
  };
  const synchronize = async (fresh: OrderCaseDetail, attempt: CaseAttempt) => {
    if (!hasAccess()) throw new Error("Доступ ADMIN не подтверждён");
    const { kind } = attempt;
    const item = fresh.orderCase;
    const keys: QueryKey[] = [adminOrderCaseKeys.lists(session)];
    if (kind === "resolve") keys.push(adminOrderKeys.all(session), scope.key(orderQueryKeys.customerOrders()), scope.key(orderQueryKeys.sellerOrders()),
      scope.key(fresh.orderCase?.orderId ? orderQueryKeys.cases(fresh.orderCase.orderId) : orderQueryKeys.caseHistories()));
    keys.push(...confirmedStockKeys(fresh, attempt));
    await Promise.all(keys.map(queryKey => client.cancelQueries({ queryKey })));
    if (!hasAccess()) throw new Error("Доступ ADMIN не подтверждён");
    await Promise.all(keys.map(queryKey => client.invalidateQueries({ queryKey, refetchType: "none" })));
    const results = await Promise.allSettled(keys.map(queryKey => client.refetchQueries({ queryKey, type: "all" }, { throwOnError: true })));
    const pending = keys.some(queryKey => client.getQueryCache().findAll({ queryKey }).some(query =>
      !query.isDisabled() && !query.isStatic() && (query.state.status !== "success" || query.state.fetchStatus !== "idle" || query.state.isInvalidated)));
    if (!hasAccess() || pending || results.some(result => result.status === "rejected")) throw new Error("Не все связанные данные обновлены");
    if (kind === "resolve" && item?.kind === "CANCELLATION_REQUEST" && item.state === "RESOLVED" && item.outcome === "CANCELLED") {
      const adminPages = client.getQueriesData<AdminOrderPage>({
        queryKey: adminOrderKeys.all(session), predicate: query => typeof query.queryKey[3] === "object",
      });
      const participantLists = [orderQueryKeys.customerOrders(), orderQueryKeys.sellerOrders()]
        .flatMap(key => client.getQueriesData<ListOrdersDto[]>({ queryKey: scope.key(key), exact: true }));
      const lists = [...adminPages.map(([, page]) => page?.rows), ...participantLists.map(([, rows]) => rows)];
      if (lists.some(rows => rows?.some(order => order.orderId === item.orderId && !cancellationHistoryAgrees(order)))) {
        throw new Error("История заказа ещё не подтверждает отмену");
      }
    }
  };
  const reconcile = async () => {
    let readSucceeded = false;
    try {
      const fresh = await read(); if (!current()) return;
      readSucceeded = true;
      const draft = get(); const attempt = draft.attempt; if (!attempt) return;
      if (caseIdentity(fresh) !== attempt.identity) throw new Error("Идентичность обращения изменилась");
      const matched = !attempt.invalidReceipt && matchesCaseAttempt(fresh, attempt);
      if (matched && (attempt.status === "accepted" || attempt.status === "unknown")) {
        update({ attempt: { ...attempt, status: "accepted", checked: true, synced: false },
          ...(attempt.kind === "telegram" ? { baselineUrl: attempt.url } : {}), message: attempt.kind === "telegram" ? "Результат операции подтверждён текущим значением ссылки. Автор изменения ссылки в деталях не указан." : "Результат операции подтверждён актуальными деталями обращения." });
      } else if (attempt.status === "rejected" && !attempt.terminal && fresh.orderCase?.state === "OPEN") {
        update({ message: `${draft.failureMessage} Данные обновлены. Проверьте ввод; повтор возможен только явно.` });
      } else if (fresh.orderCase?.state === "RESOLVED" && attempt.kind === "resolve" &&
        (fresh.orderCase.resolvedBy == null || (fresh.orderCase.resolvedBy === attempt.actor && !matched)) && attempt.status !== "rejected") {
        update({ attempt: { ...attempt, status: "unknown", checked: false, terminal: true }, message: "Обращение завершено. Авторство или результат вашей операции не подтверждены. Доступна проверка деталей." });
      } else if (!attempt.invalidReceipt && fresh.orderCase?.state === "RESOLVED" && (!matched || attempt.status === "rejected")) {
        update({ attempt: { ...attempt, status: "conflict", checked: true, synced: false }, message: `${draft.failureMessage} Обращение уже завершено. ${fresh.orderCase.resolvedBy != null && fresh.orderCase.resolvedBy !== attempt.actor ? `Решение принял другой ADMIN #${fresh.orderCase.resolvedBy}.` : "Показано серверное решение."} Ваш ввод сохранён, повторная отправка запрещена.` });
      } else if (attempt.kind === "telegram" && !attempt.terminal && (attempt.status === "accepted" || attempt.status === "unknown") &&
        fresh.orderCase?.state === "OPEN" && caseIdentity(fresh) === attempt.identity) {
        // Текущее значение не доказывает исход PUT. Оно позволяет независимо рассмотреть OPEN-обращение.
        update({ attempt: { ...attempt, openChecked: true, checked: false, synced: false }, baselineUrl: fresh.orderCase.telegramUrl ?? "",
          message: `${draft.failureMessage} ${attempt.status === "accepted" ? "Запрос принят, но текущая ссылка отличается от отправленной." : "Результат пока не подтверждён."} Обращение открыто. После обновления связанных данных можно продолжить рассмотрение без повторного PUT.` });
      } else {
        update({ message: `${draft.failureMessage} ${attempt.status === "accepted" ? "Запрос принят сервером, но изменение ещё не подтверждено деталями." : "Результат пока не подтверждён."} Повторная отправка заблокирована; повторите проверку.` });
      }
      const reconciled = get().attempt;
      if (!reconciled) return;
      await synchronize(fresh, reconciled);
      if (!current()) return;
      const saved = get().attempt;
      if (saved?.status === "rejected" && !saved.terminal && fresh.orderCase?.state === "OPEN") update({ attempt: null });
      else if (saved) update({ attempt: { ...saved, synced: true } });
    } catch {
      if (!current()) return;
      const draft = get();
      update({ message: `${draft.failureMessage} ${draft.attempt?.status === "accepted" ? "Запрос принят." : "Результат операции не проверен."} Не удалось обновить детали или связанные данные. Повторите проверку; повторная отправка заблокирована.` });
      // Отказ контрольного GET не должен оставлять остальные списки прежними.
      const cached = client.getQueryData<OrderCaseDetail>(detailKey);
      if (!readSucceeded && cached && draft.attempt && hasAccess()) {
        try {
          await synchronize(cached, draft.attempt);
          // Связанные списки обновлены, но адресные детали всё ещё требуют сверки.
        } catch { /* Сообщение выше сохраняет необходимость повторить чтение. */ }
      }
    }
  };
  const submit = async (kind: CaseCommand["kind"]) => {
    const draft = get();
    const displayed = client.getQueryState<OrderCaseDetail>(detailKey);
    if (displayed?.status !== "success" || displayed.fetchStatus !== "idle" || displayed.data?.orderCase?.state !== "OPEN" || !displayed.data.orderCase.kind) return;
    if (!callerCurrent() || !draft.initialized || draft.busy || draft.attempt || (kind === "telegram" && draft.telegramAttempt)) return;
    const url = getSafeCaseTelegramUrl(draft.url.trim());
    if (kind === "resolve" ? !draft.outcome || !draft.comment.trim() : !url) return;
    update({ busy: true, message: "", failureMessage: "" }); let posting = false;
    const connection = new AbortController();
    const unsubscribe = onlineManager.subscribe(online => { if (!online) connection.abort(); });
    if (!onlineManager.isOnline() || globalThis.navigator?.onLine === false) connection.abort();
    const actorBefore = client.getQueryData<{ id?: number }>(["admin", session, "access"])?.id;
    try {
      connection.signal.throwIfAborted();
      const fresh = await read(true, connection.signal);
      connection.signal.throwIfAborted();
      const actor = client.getQueryData<{ id?: number }>(["admin", session, "access"])?.id;
      if (!actor || !Number.isSafeInteger(actor) || actor <= 0 || actor !== actorBefore) throw new Error("Автор действия не подтверждён");
      if (!callerCurrent()) return;
      if (fresh.orderCase?.version == null || displayed.data.orderCase.version == null || fresh.orderCase.version < displayed.data.orderCase.version) {
        update({ message: "Получена устаревшая версия обращения. Повторите проверку деталей." }); return;
      }
      if (caseIdentity(fresh) !== draft.identity || !fresh.buyerId || !fresh.sellerId || !fresh.orderStatus) {
        update({ message: "Изменилась идентичность обращения. Сверьте заказ и участников. Запрос не отправлен." }); return;
      }
      if (fresh.orderCase?.state !== "OPEN" || !fresh.orderCase.kind ||
        (kind === "resolve" && (!draft.outcome || !getAdminOrderCaseOutcomes(fresh).includes(draft.outcome)))) {
        update({ message: "Обращение изменилось. Действие недоступно; актуальные детали показаны, ввод сохранён." }); return;
      }
      if (kind === "telegram") {
        const savedUrl = fresh.orderCase.telegramUrl ?? "";
        const baseline = getSafeCaseTelegramUrl(draft.baselineUrl.trim()) ?? draft.baselineUrl.trim();
        const saved = getSafeCaseTelegramUrl(savedUrl.trim()) ?? savedUrl.trim();
        if (saved === url) {
          update({ url: savedUrl, baselineUrl: savedUrl, message: "Эта ссылка уже сохранена в обращении. Повторная запись не требуется." }); return;
        }
        if (saved !== baseline) {
          update({ context: caseContext(fresh), baselineUrl: savedUrl, ...(draft.url === draft.baselineUrl ? { url: savedUrl } : {}),
            message: "Сохранённая ссылка изменилась. Ввод сохранён. Сверьте актуальную ссылку в деталях и при необходимости повторите сохранение явно." }); return;
        }
      }
      if (caseContext(fresh) !== draft.context) {
        update({ context: caseContext(fresh), message: "Данные обращения изменились. Проверьте актуальные условия и доказательства, затем подтвердите действие заново." }); return;
      }
      const command: CaseCommand = kind === "resolve" && draft.outcome ? { caseId, kind, outcome: draft.outcome, comment: draft.comment.trim() } : { caseId, kind: "telegram", url: url! };
      const attempt: CaseAttempt = { ...command, actor, identity: caseIdentity(fresh), version: fresh.orderCase.version!,
        orderStatus: fresh.orderStatus, status: "unknown", checked: false, synced: false,
        ...(command.kind === "resolve" && (command.outcome === "CANCELLED" || command.outcome === "BUYER" && fresh.orderCase.kind === "DISPUTE" &&
          fresh.orderCase.previousOrderStatus === "ASSEMBLING") && { stockProductId: parsePositiveSafeInteger(fresh.productId) ?? undefined }) };
      update({ attempt });
      posting = true;
      const returnedCaseId = await mutation.mutateAsync(command);
      if (current()) {
        const accepted: CaseAttempt = { ...attempt, returnedCaseId, status: "accepted", checked: false, synced: false };
        if (hasAccess()) {
          // Cancel synchronously on the exact receipt, before the control GET can yield.
          for (const queryKey of confirmedStockKeys(fresh, accepted)) {
            void client.cancelQueries({ queryKey });
            void client.invalidateQueries({ queryKey, refetchType: "none" });
          }
        }
        update({ attempt: accepted });
      }
    } catch (error) {
      if (!current()) return;
      if (posting) {
        const failure = getAdminCaseFailure(error, kind); const attempt = get().attempt!;
        update({ attempt: { ...attempt, invalidReceipt: error instanceof InvalidCaseReceipt, status: failure.status, terminal: failure.terminal }, message: failure.message, failureMessage: failure.message });
      } else update({ message: "Не удалось проверить доступ или прочитать обращение. Ввод сохранён, запрос не отправлен." });
    } finally {
      unsubscribe();
      try { if (posting && hasAccess()) await reconcile(); }
      finally { update({ busy: false }); }
    }
  };
  const editable = () => callerCurrent() && !get().busy && !get().attempt;
  const resolved = state.attempt?.kind === "resolve" && state.attempt.status === "accepted" && state.attempt.checked;
  return { state, detail, submit,
    canViewImages: hasAccess() && detail.isSuccess,
    dirty: !resolved && (!!state.comment || !!state.outcome || state.url !== state.baselineUrl),
    canEdit: hasAccess() && state.initialized && !state.busy && !state.attempt && detail.isSuccess && !detail.isFetching && detail.data.orderCase?.state === "OPEN" && !!detail.data.orderCase.kind && caseIdentity(detail.data) === state.identity && !!detail.data.buyerId && !!detail.data.sellerId && !!detail.data.orderStatus,
    canEditTelegram: hasAccess() && !state.telegramAttempt,
    canContinueAfterTelegram: hasAccess() && !state.busy && state.attempt?.kind === "telegram" && !state.attempt.terminal && state.attempt.synced &&
      ((state.attempt.status === "accepted" && state.attempt.checked) || !!state.attempt.openChecked) && detail.isSuccess && !detail.isFetching && detail.data.orderCase?.state === "OPEN",
    edit: (patch: Partial<Pick<CaseDraft, "comment" | "outcome" | "url">>) => {
      if (editable()) { const { url, ...resolution } = patch; update({ ...resolution, ...(!get().telegramAttempt && url !== undefined ? { url } : {}) }); }
    },
    checkResult: async () => {
      if (!callerCurrent() || get().busy || !get().attempt) return;
      update({ busy: true }); try { await reconcile(); } finally { update({ busy: false }); }
    },
    continueAfterTelegram: () => {
      const draft = get(); const attempt = draft.attempt;
      const query = client.getQueryState<OrderCaseDetail>(detailKey);
      const fresh = query?.data;
      if (callerCurrent() && !draft.busy && attempt?.kind === "telegram" && !attempt.terminal && attempt.synced &&
        ((attempt.status === "accepted" && attempt.checked) || ((attempt.status === "accepted" || attempt.status === "unknown") && attempt.openChecked)) &&
        query?.status === "success" && query.fetchStatus === "idle" && fresh?.orderCase?.state === "OPEN" && caseIdentity(fresh) === attempt.identity) {
        update({ context: caseContext(fresh), attempt: null, telegramAttempt: attempt.checked ? draft.telegramAttempt : attempt, failureMessage: "" });
      }
    },
  };
}
