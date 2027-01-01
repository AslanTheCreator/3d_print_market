import { useEffect, useMemo, useRef } from "react";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { agentApi, agentKeys } from "@/entities/agent";
import { userApi, useSessionProfile } from "@/entities/user";
import { imageApi } from "@/entities/image";
import { resetApiImages } from "@/shared/lib/image";
import { categoryKeys } from "@/entities/category";
import {
  adminGiveawayKeys, adminProductApi, adminProductKeys, adminProductBaseline, adminProductInputFingerprint, adminProductMatchesInput,
  adminProductOperationKeys, hasAdminGiveawayAccess, hasOtherAdminProductWrite, mapAdminProductToInput,
  mergeAdminProduct, mapGiveawaySettings, productKeys, synchronizeGiveaway, validateGiveawaySettings,
  type AdminProductInput, type AdminProductEditorData,
} from "@/entities/product";
import { usePrivateMutation, usePrivateScope } from "@/shared/lib/query";
import { ApiError } from "@/shared/lib/errorHandler";

interface RestoreIntent {
  session: number; productId: number; owner: number; input: Extract<AdminProductInput, { availability: "EXTERNAL_PRODUCT" }>;
  confirmedInput?: string; phase: "unsent" | "rejected" | "unknown" | "accepted";
}
interface Attempt { input: AdminProductInput; status: "accepted" | "unknown" | "rejected"; converted: boolean; restore?: RestoreIntent }
const retryableRestore = (intent: RestoreIntent) => intent.phase === "unsent" || intent.phase === "rejected";
function matchesRestore(intent: RestoreIntent, fresh: AdminProductEditorData, session: number | null, id: number) {
  const { product } = fresh;
  return intent.session === session && intent.productId === id && product.id === id && product.participantId === intent.owner &&
    product.availability === intent.input.availability && adminProductMatchesInput(fresh, intent.input) &&
    (intent.confirmedInput === undefined || intent.confirmedInput === adminProductInputFingerprint(mapAdminProductToInput(fresh)));
}
const allowedRestoreStatus = (fresh: AdminProductEditorData) => fresh.product.status === "BLOCKED" || fresh.product.status === "ACTIVE";
const restoreConflictMessage = "Владелец, тип, статус или сохранённые данные товара изменились. Восстановление требует сверки.";
const confirmedRejection = (error: unknown) => error instanceof ApiError && error.statusCode !== undefined && error.statusCode >= 400 && error.statusCode < 500 && error.statusCode !== 408;
export interface AdminProductDraft {
  values: AdminProductInput | null; baseline: string; revision: number; busy: boolean;
  attempt: Attempt | null; message: string; conflict: boolean; readFailed: boolean; overlap: boolean; restorePending: RestoreIntent | null;
}
const empty = (): AdminProductDraft => ({ values: null, baseline: "", revision: 0, busy: false, attempt: null,
  message: "", conflict: false, readFailed: false, overlap: false, restorePending: null });

export function useAdminProductManagement(session: number | null, id: number, initial?: AdminProductEditorData, ready = false) {
  const client = useQueryClient(), scope = usePrivateScope();
  // Guard сохраняет дочернее дерево при reconnect: форма сама наблюдает
  // восстановление доступа, чтобы canWrite не оставался старым после retry.
  const profile = useSessionProfile(session);
  const key = useMemo(() => adminProductOperationKeys.product(session, id), [session, id]);
  const { data: state } = useQuery({ queryKey: key, queryFn: empty, initialData: empty, enabled: false, staleTime: Infinity, gcTime: Infinity });
  useQuery({ queryKey: adminProductOperationKeys.settings(session, id), queryFn: skipToken, enabled: false });
  useQuery({ queryKey: adminProductOperationKeys.status(session, id), queryFn: skipToken, enabled: false });
  const mounted = useRef(true), latest = useRef({ session, id }); latest.current = { session, id };
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const current = () => session !== null && scope.id === session && scope.isCurrent();
  const access = () => current() && hasAdminGiveawayAccess(client, session);
  const caller = () => access() && mounted.current && latest.current.session === session && latest.current.id === id;
  const other = () => hasOtherAdminProductWrite(client, session, id, "product");
  const get = () => client.getQueryData<AdminProductDraft>(key) ?? empty();
  const update = (patch: Partial<AdminProductDraft>) => { if (current()) client.setQueryData<AdminProductDraft>(key, old => ({ ...(old ?? empty()), ...patch })); };
  useEffect(() => {
    if (!scope.isCurrent() || scope.id !== session || !ready || !initial || state.busy || state.attempt) return;
    if (state.restorePending) {
      if ((!matchesRestore(state.restorePending, initial, session, id) || !allowedRestoreStatus(initial)) && !state.conflict)
        client.setQueryData<AdminProductDraft>(key, old => ({ ...old!, conflict: true, message: restoreConflictMessage }));
      return;
    }
    const baseline = adminProductBaseline(initial);
    if (!state.values) client.setQueryData<AdminProductDraft>(key, old => ({ ...(old ?? empty()), values: mapAdminProductToInput(initial), baseline, revision: (old?.revision ?? 0) + 1 }));
    else if (state.baseline !== baseline && !state.conflict) client.setQueryData<AdminProductDraft>(key, old => ({ ...old!, conflict: true, message: "Товар или настройки изменились на сервере. Ввод сохранён. Перечитайте форму перед сохранением." }));
  }, [client, key, scope, session, initial, ready, state.values, state.baseline, state.busy, state.attempt, state.conflict, state.restorePending, id]);
  const mutation = usePrivateMutation({ mutationFn: async ({ owner, input, converted }: { owner: number; input: AdminProductInput; converted: boolean }) => {
    await adminProductApi.update(owner, id, input);
    if (input.availability === "EXTERNAL_PRODUCT" || converted) await invalidateStorefront();
  }, retry: false, networkMode: "always" });
  async function read() {
    if (!access()) throw new Error("Доступ ADMIN не подтверждён");
    await client.fetchQuery({ queryKey: ["admin", session, "access"], staleTime: 0, retry: false, networkMode: "always", queryFn: ({ signal }) => userApi.getProfileUser(signal) });
    if (!access()) throw new Error("Доступ ADMIN утрачен");
    const owners = await client.fetchQuery({ queryKey: agentKeys.list(session), staleTime: 0, retry: false, networkMode: "always", queryFn: ({ signal }) => agentApi.list(signal) });
    if (!access()) throw new Error("Доступ ADMIN утрачен");
    const productKey = adminProductKeys.detail(session, id), relationsKey = adminProductKeys.relations(session, id);
    await Promise.all([productKey, relationsKey, adminGiveawayKeys.detail(session, id)].map(queryKey => client.cancelQueries({ queryKey, exact: true })));
    if (!access()) throw new Error("Доступ ADMIN утрачен");
    const product = await client.fetchQuery({ queryKey: productKey, staleTime: 0, retry: false, networkMode: "always", queryFn: ({ signal }) => adminProductApi.get(id, signal) });
    if (!access()) throw new Error("Доступ ADMIN утрачен");
    if (product.id !== id || !owners.some(agent => agent.id === product.participantId)) throw new Error("Владелец не входит в список ботов. Запись запрещена.");
    if (product.availability !== "EXTERNAL_PRODUCT" && product.availability !== "GIVEAWAY") throw new Error("Этот тип товара недоступен в редакторе бота");
    const relations = await client.fetchQuery({ queryKey: relationsKey, staleTime: 0, retry: false, networkMode: "always", queryFn: ({ signal }) => adminProductApi.relations(id, signal, product.availability === "GIVEAWAY") });
    if (!access()) throw new Error("Доступ ADMIN утрачен");
    const fresh = mergeAdminProduct(product, relations);
    if (fresh.product.availability === "GIVEAWAY") client.setQueryData(adminGiveawayKeys.detail(session, id), { product: fresh.product, imageIds: fresh.imageIds, categories: relations.categories });
    return fresh;
  }
  async function sync(fresh: AdminProductEditorData, converted: boolean) {
    if (!access()) throw new Error("Доступ ADMIN утрачен");
    if (fresh.product.availability === "GIVEAWAY") {
      await synchronizeGiveaway(client, { session: session!, productId: id, agentId: fresh.product.participantId, ownedByCurrentUser: false, scope, isCurrent: access, converted });
    } else {
      const keys = [adminProductKeys.detail(session, id), adminProductKeys.relations(session, id), adminProductKeys.list(session, fresh.product.participantId)];
      await Promise.all(keys.map(queryKey => client.cancelQueries({ queryKey })));
      if (!access()) throw new Error("Доступ ADMIN утрачен");
      await Promise.all(keys.map(queryKey => client.invalidateQueries({ queryKey, refetchType: "none" })));
      const results = await Promise.allSettled(keys.map(queryKey => client.refetchQueries({ queryKey, type: "active" }, { throwOnError: true })));
      if (!access() || results.some(result => result.status === "rejected")) throw new Error("Не удалось обновить связанные данные");
    }
  }
  async function reconcile() {
    const attempt = get().attempt;
    let fresh: AdminProductEditorData;
    try { fresh = await read(); }
    catch (error) {
      if (attempt?.status === "accepted" && initial && access()) {
        // Запись подтверждена: старые snapshots нельзя оставлять свежими после сбоя GET.
        const owner = attempt.restore?.owner ?? initial.product.participantId;
        if (attempt.input.availability === "GIVEAWAY") {
          try { await synchronizeGiveaway(client, { session: session!, productId: id, agentId: owner, ownedByCurrentUser: false, scope, isCurrent: access, converted: attempt.converted }); } catch { /* Guard остаётся до успешной сверки. */ }
        } else await client.invalidateQueries({ queryKey: adminProductKeys.all(session), refetchType: "none" });
      }
      throw error;
    }
    if (!access()) return;
    if (!attempt) { update({ readFailed: false, conflict: get().baseline !== adminProductBaseline(fresh), message: "Актуальные данные прочитаны. Ввод сохранён." }); return; }
    const matches = adminProductMatchesInput(fresh, attempt.input) && (!attempt.restore || matchesRestore(attempt.restore, fresh, session, id));
    if (attempt.status === "unknown" && !matches) {
      update({ readFailed: false, message: "Результат PUT неизвестен. Отличающиеся данные не доказывают отказ записи; повторная отправка запрещена." }); return;
    }
    if (attempt.status === "unknown") {
      update({ attempt: { ...attempt, status: "accepted" }, restorePending: attempt.restore ?? null });
      if (attempt.input.availability === "EXTERNAL_PRODUCT" || attempt.converted) await invalidateStorefront();
    }
    if (attempt.restore && attempt.status !== "rejected" && (!matches || !allowedRestoreStatus(fresh))) {
      await client.invalidateQueries({ queryKey: adminProductKeys.all(session), refetchType: "none" });
      update({ attempt: null, restorePending: attempt.restore, readFailed: false, conflict: true, message: restoreConflictMessage });
      return;
    }
    if (attempt.status !== "rejected") await sync(fresh, attempt.converted);
    const final = attempt.status === "rejected" ? fresh : await read();
    if (!access()) return;
    const values = mapAdminProductToInput(final), baseline = adminProductBaseline(final);
    const restoreMatches = !attempt.restore || matchesRestore(attempt.restore, final, session, id) && allowedRestoreStatus(final);
    if (attempt.status !== "rejected" && adminProductMatchesInput(final, attempt.input) && restoreMatches) {
      const restorePending = attempt.restore ? { ...attempt.restore, confirmedInput: adminProductInputFingerprint(values) } : null;
      update({ values, baseline, revision: get().revision + 1, attempt: null, restorePending, readFailed: false, conflict: false, overlap: false, message: "Изменения сохранены" });
    } else update({ attempt: null, readFailed: false, conflict: !restoreMatches || baseline !== get().baseline,
      message: attempt.status === "rejected" ? get().message : attempt.restore ? restoreConflictMessage : "PUT принят, но товар уже изменён. Ввод сохранён. Перечитайте форму явно." });
  }
  async function invalidateStorefront() {
    const detailKeys = [productKeys.detail(id), productKeys.detail(String(id)), scope.key(productKeys.detail(id))];
    await Promise.all(detailKeys.map(queryKey => client.cancelQueries({ queryKey, exact: true })));
    detailKeys.forEach(queryKey => client.removeQueries({ queryKey, exact: true }));
    await Promise.all([
      ...[productKeys.lists(), productKeys.nameSuggestions(), scope.key(productKeys.nameSuggestions()), categoryKeys.all]
        .map(queryKey => client.invalidateQueries({ queryKey })),
      resetApiImages(client),
    ]);
  }
  function verifyRestore(intent: RestoreIntent, fresh: AdminProductEditorData) {
    if (!access()) throw new Error("Доступ ADMIN утрачен");
    if (matchesRestore(intent, fresh, session, id) && allowedRestoreStatus(fresh)) return true;
    update({ conflict: true, readFailed: false, message: restoreConflictMessage });
    return false;
  }
  async function observeRestore(intent: RestoreIntent, fresh?: AdminProductEditorData) {
    fresh ??= await read();
    if (!verifyRestore(intent, fresh)) return;
    const values = mapAdminProductToInput(fresh);
    const restorePending = { ...intent, confirmedInput: intent.confirmedInput ?? adminProductInputFingerprint(values) };
    update({ restorePending });
    if (fresh.product.status === "ACTIVE") {
      await sync(fresh, false);
      const final = await read();
      if (!verifyRestore(restorePending, final)) return;
      if (final.product.status !== "ACTIVE") {
        update({ conflict: true, readFailed: false, message: restoreConflictMessage });
        return;
      }
      update({ restorePending: null, readFailed: false, conflict: false, values: mapAdminProductToInput(final), baseline: adminProductBaseline(final), revision: get().revision + 1, message: "Товар восстановлен" });
      return;
    }
    update({ restorePending, values, baseline: adminProductBaseline(fresh), revision: get().revision + 1, readFailed: false, conflict: false,
      message: retryableRestore(intent) ? "Сохранение подтверждено. Восстановление можно выполнить отдельно." : intent.phase === "accepted" ? "Сервер принял запрос восстановления, но товар остаётся BLOCKED. Повторный PUT запрещён; повторите только проверку." : "Результат восстановления не подтверждён. Статус BLOCKED не доказывает отказ записи. Повторный PUT запрещён; повторите только проверку." });
  }
  async function check() {
    if (!caller() || get().busy) return;
    update({ busy: true });
    try {
      const draft = get();
      if (!draft.attempt && draft.restorePending) await observeRestore(draft.restorePending);
      else await reconcile();
    }
    catch { update({ readFailed: true, message: "Не удалось проверить детали, связи или доступ. Ввод сохранён; повторите только чтение." }); }
    finally { update({ busy: false }); }
  }
  async function restore() {
    const draft = get(), intent = draft.restorePending;
    if (!intent || draft.attempt || draft.conflict || other() || !retryableRestore(intent)) return;
    const fresh = await read();
    if (!verifyRestore(intent, fresh)) return;
    if (fresh.product.status === "ACTIVE") { await observeRestore(intent, fresh); return; }
    if (get().conflict || other() || !access()) return;
    const sent: RestoreIntent = { ...intent, confirmedInput: intent.confirmedInput ?? adminProductInputFingerprint(mapAdminProductToInput(fresh)), phase: "unknown" };
    update({ restorePending: sent });
    try {
      await adminProductApi.status(id, "ACTIVE", false);
      update({ restorePending: { ...sent, phase: "accepted" } });
    } catch (error) {
      if (!current()) return;
      if (confirmedRejection(error)) update({ restorePending: { ...sent, phase: "rejected" } });
    }
    if (!access()) return;
    const pending = get().restorePending!;
    // The status PUT may have taken effect even if its response or control GET is lost.
    if (!retryableRestore(pending)) await client.invalidateQueries({ queryKey: adminProductKeys.all(session), refetchType: "none" });
    await observeRestore(pending);
  }
  async function retryRestore() {
    const draft = get();
    if (!caller() || draft.busy || draft.attempt || draft.conflict || draft.readFailed || !draft.restorePending || !retryableRestore(draft.restorePending) || other()) return;
    update({ busy: true });
    try { await restore(); }
    catch { update({ readFailed: true, message: "Сохранение подтверждено. Не удалось проверить восстановление; повторите только чтение." }); }
    finally { update({ busy: false }); }
  }
  function abandonRestore() {
    const draft = get();
    if (!caller() || draft.busy || draft.attempt || !draft.restorePending || !retryableRestore(draft.restorePending) || other()) return;
    update({ restorePending: null, message: draft.conflict || draft.readFailed ? "Восстановление отменено. Ввод сохранён. Перечитайте форму перед сохранением." : "Восстановление отменено. Изменения товара сохранены." });
  }
  async function save(activate = false) {
    const draft = get(), input = draft.values;
    if (!caller() || !ready || !input || draft.busy || draft.attempt || draft.restorePending || draft.readFailed || draft.conflict || other()) return;
    const validation = () => input.availability === "GIVEAWAY" ? Object.values(validateGiveawaySettings(input.giveaway)) : [];
    if (!input.name.trim() || validation().length) { update({ message: validation().join(". ") || "Введите название" }); return; }
    update({ busy: true, message: "", overlap: false }); let sent = false;
    try {
      const fresh = await read();
      if (!caller()) return;
      if (adminProductBaseline(fresh) !== draft.baseline) { update({ conflict: true, message: "Товар или настройки изменились на сервере. Ввод сохранён. Перечитайте форму перед сохранением." }); return; }
      if (validation().length) { update({ message: validation().join(". ") }); return; }
      if (activate && (input.availability !== "EXTERNAL_PRODUCT" || fresh.product.availability !== "EXTERNAL_PRODUCT" || fresh.product.status !== "BLOCKED")) {
        update({ conflict: true, message: restoreConflictMessage }); return;
      }
      const restore: RestoreIntent | undefined = activate && input.availability === "EXTERNAL_PRODUCT"
        ? { session: session!, productId: id, owner: fresh.product.participantId, input, phase: "unsent" } : undefined;
      const attempt: Attempt = { input, status: "unknown", restore, converted: fresh.product.availability === "EXTERNAL_PRODUCT" && input.availability === "GIVEAWAY" };
      update({ attempt }); sent = true;
      await mutation.mutateAsync({ owner: fresh.product.participantId, input, converted: attempt.converted });
      update({ attempt: { ...attempt, status: "accepted" }, restorePending: attempt.restore ?? null });
    } catch (error) {
      if (!current()) return;
      if (sent) {
        const rejected = confirmedRejection(error);
        update({ attempt: { ...get().attempt!, status: rejected ? "rejected" : "unknown" }, overlap: error instanceof ApiError && error.statusCode === 400 && error.code === "GIVEAWAY_WINDOW_OVERLAP", message: error instanceof Error ? error.message : "Не удалось сохранить товар" });
      } else update({ readFailed: true, message: "Не удалось проверить свежие детали, связи или доступ. Запрос не отправлен; ввод сохранён." });
    } finally {
      try {
        if (sent && access()) await reconcile();
        if (get().restorePending && !get().attempt && !get().conflict && access()) await restore();
      } catch { update({ readFailed: true, message: get().restorePending ? "Сохранение подтверждено. Не удалось проверить восстановление; повторите только чтение." : "Результат требует проверки. Не удалось обновить данные; повторите только чтение." }); }
      finally { update({ busy: false }); }
    }
  }
  async function upload(file: File) {
    if (!caller() || !ready || get().busy || get().attempt || get().restorePending || get().readFailed || get().conflict || other()) return;
    update({ busy: true, message: "" });
    try {
      await client.fetchQuery({ queryKey: ["admin", session, "access"], staleTime: 0, retry: false, queryFn: ({ signal }) => userApi.getProfileUser(signal) });
      if (!caller()) return;
      const ids = await imageApi.saveImage(file, "PRODUCT");
      if (!access()) return;
      if (!ids.length || !ids.every(value => Number.isSafeInteger(value) && value > 0)) throw new Error("Сервер не вернул изображение");
      update({ values: { ...get().values!, imageIds: [...get().values!.imageIds, ...ids] }, revision: get().revision + 1 });
    } catch (error) { update({ message: error instanceof Error ? error.message : "Не удалось загрузить изображение" }); }
    finally { update({ busy: false }); }
  }
  const canAbandonRestore = !!state.restorePending && retryableRestore(state.restorePending) && !state.busy && !state.attempt && !other() && access();
  return { state, save, check, upload, retryRestore, abandonRestore, canAbandonRestore, canRetryRestore: canAbandonRestore && !state.conflict && !state.readFailed, otherBlocked: other(),
    canWrite: profile.isSuccess && profile.data.role === "ADMIN" && access() && ready && !!state.values && !state.busy && !state.attempt && !state.restorePending && !state.readFailed && !state.conflict && !other(),
    dirty: !!state.values && !!initial && adminProductInputFingerprint(state.values) !== adminProductInputFingerprint(mapAdminProductToInput(initial)),
    edit: (values: AdminProductInput) => { if (caller() && !get().busy && !get().attempt && !get().restorePending) update({ values }); },
    convert: () => {
      if (!caller() || !ready || get().busy || get().attempt || get().restorePending || other() || get().values?.availability !== "EXTERNAL_PRODUCT") return;
      update({ values: { ...get().values!, availability: "GIVEAWAY", giveaway: mapGiveawaySettings({ giveawayEnabled: true, giveawayWinnersCount: 1 }) }, revision: get().revision + 1 });
    },
    adopt: () => {
      if (!caller() || get().busy || get().attempt || get().restorePending || !ready || !initial || get().readFailed || other()) return;
      update({ values: mapAdminProductToInput(initial), baseline: adminProductBaseline(initial), revision: get().revision + 1, conflict: false, overlap: false, message: "Форма обновлена по актуальным данным." });
    },
  };
}
