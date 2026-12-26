"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { cartKeys, useCartQuantityStore, type ProductBasket } from "@/entities/cart";
import { isCheckoutQuoteHeader, orderApi, positiveId, type CheckoutActor, type CheckoutQuote } from "@/entities/order";
import { browserSessionKey, currentBrowserActor, readBrowserSession, useAuthStore } from "@/entities/session";
import { getApiBaseUrl } from "@/shared/api";
import { usePrivateScope } from "@/shared/lib/query";
import {
  changeCheckout, checkoutJournalEvent, checkoutPurgePending, finishCheckoutLogout,
  pendingCheckoutKey, readCheckout, withCheckoutLock, type CheckoutSnapshot, type JournalRow,
} from "./checkoutJournal";
import { checkoutErrorMessage, confirmedCheckoutError, isPromoError } from "./checkoutErrors";
import { buildOrderToCreate, hasCreatedOrderIds, toOrderRequest } from "./orderCreatePayload";
import { useCheckoutPreview } from "./useCheckoutPreview";
import { useOrderCreateSideEffects } from "./useOrderCreateSideEffects";
import type { CheckoutResult, OrderToCreate, UseOrderCreateSubmitProps } from "./types";

const noItems: ProductBasket[] = [];
const storageError = "Не удалось открыть или обновить сохранённую попытку. Повторите проверку хранилища.";
const busyError = "Оформление уже выполняется в другой вкладке. Проверьте состояние попытки.";
const knownReceipts = new Map<string, number[]>();

function currentOrdersMatch(orders: readonly OrderToCreate[], quote: CheckoutQuote) {
  const quantities = new Map(quote.items.map(line => [line.productId, line.count]));
  return orders.length > 0 && orders.length === quantities.size &&
    orders.every(order => quantities.get(order.productId) === order.count);
}

function isRecoverable(snapshot: CheckoutSnapshot, key?: string) {
  if (!snapshot || typeof snapshot.key !== "string" ||
    (key !== undefined && key !== snapshot.key) ||
    !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(snapshot.key) ||
    !isCheckoutQuoteHeader(snapshot.quote) ||
    !(snapshot.code === null || (typeof snapshot.code === "string" && /^[A-Z0-9_-]{1,64}$/.test(snapshot.code))) ||
    !Array.isArray(snapshot.positions) || !snapshot.positions.length || typeof snapshot.body !== "string") return false;
  try {
    const orders = JSON.parse(snapshot.body);
    return Array.isArray(orders) && orders.length === snapshot.positions.length && orders.every((order, index) => {
      const position = snapshot.positions[index];
      return order && position && positiveId(order.productId) && positiveId(order.count) &&
        (index === 0 || orders[index - 1].productId < order.productId) &&
        order.productId === position.productId && order.count === position.count &&
        typeof position.productName === "string";
    });
  } catch {
    return false;
  }
}

export function useOrderCreateSubmit({
  buyerId, previewEnabled, cartItems = noItems, checkoutState, onSuccess, onError,
}: UseOrderCreateSubmitProps) {
  const scope = usePrivateScope();
  const client = useQueryClient();
  const { readCart, syncAfterSubmit } = useOrderCreateSideEffects();
  const [actor, setActor] = useState<CheckoutActor>();
  const [journal, setJournal] = useState<JournalRow>();
  const [previewRevision, setPreviewRevision] = useState<string>();
  const [sessionChanged, setSessionChanged] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitResult, setSubmitResult] = useState<CheckoutResult | null>(null);
  const [cartRead, setCartRead] = useState<"pending" | "failed" | "empty" | "remaining">();
  const [continuedResult, setContinuedResult] = useState<CheckoutResult | null>(null);
  const [message, setMessage] = useState<string>();
  const [reload, setReload] = useState(0);
  const running = useRef(false);
  const mounted = useRef(false);
  const observedJournal = useRef<JournalRow>(undefined);
  const cartReadUnconfirmed = cartRead === "pending" || cartRead === "failed";
  const preview = useCheckoutPreview(cartItems, actor,
    previewEnabled && journal?.entry.kind === "empty" && !isSubmitting && !cartReadUnconfirmed, previewRevision);
  const latest = useRef({ quote: preview.quote, onSuccess, onError, preview });
  useLayoutEffect(() => {
    latest.current = { quote: preview.quote, onSuccess, onError, preview };
  });
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (!positiveId(buyerId) || !scope.isCurrent()) return;
    const authSignal = useAuthStore.getState().getSessionSignal();
    let epoch: string | null;
    try {
      epoch = readBrowserSession();
    } catch {
      queueMicrotask(() => { if (scope.isCurrent()) setMessage(storageError); });
      return;
    }
    const binding = {
      id: buyerId,
      isCurrent: () => {
        try {
          return scope.isCurrent() && !authSignal.aborted && currentBrowserActor() === buyerId &&
            epoch === readBrowserSession() && !checkoutPurgePending(buyerId);
        } catch { return false; }
      },
    };
    let stopped = false;
    let readNumber = 0;
    function revoke() {
      observedJournal.current = undefined;
      setActor(undefined);
      setJournal(undefined);
      setSessionChanged(true);
    }
    async function read() {
      const number = ++readNumber;
      const isCurrent = () => !stopped && number === readNumber && binding.isCurrent();
      let checkingCart = false;
      try {
        if (!navigator.locks) throw new Error(storageError);
        await finishCheckoutLogout(binding.id);
        const backend = await getApiBaseUrl();
        if (stopped || number !== readNumber) return;
        if (!binding.isCurrent()) {
          if (scope.isCurrent()) revoke();
          return;
        }
        const row = await readCheckout(binding.id, backend);
        if (!isCurrent()) return;

        const observed = observedJournal.current;
        if (row.entry.kind === "empty" && row.revision &&
          (observed?.revision !== row.revision || observed?.owner !== row.owner || observed?.backend !== row.backend)) {
          // A quote only prices the submitted items. It cannot tell us whether another tab removed them.
          setJournal(undefined);
          setPreviewRevision(undefined);
          checkingCart = true;
          const items = await readCart(isCurrent);
          if (!isCurrent()) return;
          if (items === undefined) throw new Error(storageError);
          void syncAfterSubmit([], binding.isCurrent, false);
        }

        observedJournal.current = row;
        setActor(binding);
        setJournal(row);
        if (row.entry.kind === "empty") setPreviewRevision(row.revision);
        setMessage(undefined);
      } catch {
        if (!stopped && number === readNumber && scope.isCurrent()) {
          setJournal(undefined);
          setPreviewRevision(undefined);
          setMessage(checkingCart ? "Не удалось обновить корзину после предыдущего оформления. Повторите проверку." : storageError);
        }
      }
    }
    const refresh = (event: StorageEvent) => {
      if (event.key === browserSessionKey || event.key === null) {
        if (!binding.isCurrent()) revoke();
      } else if (event.key === checkoutJournalEvent) {
        void read();
      }
    };
    const focus = () => { if (!running.current) void read(); };
    void read();
    window.addEventListener("storage", refresh);
    window.addEventListener("focus", focus);
    return () => {
      stopped = true;
      window.removeEventListener("storage", refresh);
      window.removeEventListener("focus", focus);
    };
  }, [buyerId, scope, reload, readCart, syncAfterSubmit]);

  const ready = !!(actor && journal?.entry.kind === "empty" && actor.id === buyerId && preview.quote && !cartReadUnconfirmed && !isSubmitting);

  async function retryCartRead() {
    if (running.current || cartRead !== "failed" || !actor?.isCurrent()) return;
    running.current = true;
    setCartRead("pending");
    const isCurrent = () => actor.isCurrent() && scope.isCurrent();
    try {
      const items = await readCart(isCurrent);
      if (mounted.current && isCurrent()) {
        setCartRead(items === undefined ? "failed" : items.length ? "remaining" : "empty");
      }
    } finally {
      running.current = false;
    }
  }

  function makeSnapshot(quote: CheckoutQuote) {
    const key = scope.key(cartKeys.all);
    const state = client.getQueryState(key);
    const cart = useCartQuantityStore.getState();
    const latestItems = client.getQueryData<ProductBasket[]>(key);
    if (!latestItems || state?.fetchStatus !== "idle" || state.status !== "success") return;
    const byId = new Map(latestItems.map(item => [item.product.id, item]));
    if (byId.size !== latestItems.length) return;
    const orders: OrderToCreate[] = [];
    for (const original of cartItems) {
      const item = byId.get(original.product.id);
      if (!item || item.product.sellerId === buyerId || item.enoughStock === false) return;
      const quantity = cart.getQuantity(item.product.id);
      if (cart.syncStates[item.product.id]?.status !== "synced" || item.count !== quantity ||
        original.count !== quantity || !positiveId(quantity)) return;
      const order = buildOrderToCreate({ item, quantity, addressId: checkoutState.selectedAddress?.id,
        transferId: checkoutState.getTransferIdForSeller(item.product.sellerId), comment: checkoutState.comment,
        carrierDelivery: checkoutState.carrierDelivery });
      if (!order) return;
      orders.push(order);
    }
    orders.sort((a, b) => a.productId - b.productId);
    if (!currentOrdersMatch(orders, quote)) return;
    return {
      key: crypto.randomUUID(), quote: quote.quote, code: quote.code, quoted: quote,
      body: JSON.stringify(orders.map(toOrderRequest)),
      positions: orders.map(({ productId, productName, count }) => ({
        productId, productName, count, hasPrepayment: (byId.get(productId)?.product.prepaymentAmount ?? 0) > 0,
      })),
    };
  }

  async function run(action: "submit" | "retry" | "resolve") {
    if (running.current || !actor?.isCurrent() || !journal || actor.id !== buyerId) return;
    const quote = preview.quote;
    if (action === "submit" && (!ready || !checkoutState.isReadyToSubmit || !quote)) return;
    if (action === "retry" && journal.entry.kind !== "pending") return;
    if (action === "resolve" && (journal.entry.kind === "empty" ||
      (journal.entry.kind === "review" && !journal.entry.key) ||
      (journal.entry.kind === "pending" && (!pendingCheckoutKey(journal.entry) ||
        isRecoverable(journal.entry.snapshot, pendingCheckoutKey(journal.entry)))))) return;

    running.current = true;
    setMessage(undefined);
    if (action === "submit") {
      setSubmitResult(null);
      setCartRead(undefined);
    }
    setIsSubmitting(true);
    const isCurrent = () => actor.isCurrent() && scope.isCurrent();
    const publish = (row: JournalRow) => {
      if (!mounted.current || !isCurrent()) return;
      observedJournal.current = row;
      setJournal(row);
      if (row.entry.kind === "empty") setPreviewRevision(row.revision);
    };
    const inform = (result: CheckoutResult, success: boolean) => {
      if (!mounted.current || !isCurrent()) return;
      setSubmitResult(result);
      if (success) latest.current.onSuccess(result);
      else latest.current.onError(result);
    };

    try {
      const snapshot = action === "submit" && quote ? makeSnapshot(quote) : undefined;
      if (action === "submit" && !snapshot) return;
      const completed = await withCheckoutLock(journal.owner, journal.backend, async () => {
        let row = await readCheckout(journal.owner, journal.backend);
        if (!isCurrent()) return true;
        if (row.revision !== journal.revision) {
          setJournal(undefined);
          setPreviewRevision(undefined);
          setMessage("Состояние оформления изменилось. Проверьте текущий расчёт или покупку.");
          setReload(value => value + 1);
          return true;
        }
        if (action === "resolve") {
          publish(await changeCheckout(row, { kind: "empty" }, isCurrent));
          await syncAfterSubmit([], isCurrent);
          return true;
        }
        if (snapshot && row.entry.kind === "empty") {
          if (latest.current.quote !== quote) return true;
          row = await changeCheckout(row, { kind: "pending", key: snapshot.key, snapshot }, isCurrent);
          publish(row);
        }
        if (row.entry.kind !== "pending") return true;
        const stored = row.entry.snapshot;
        if (!isRecoverable(stored, pendingCheckoutKey(row.entry))) return true;
        if (!isCurrent() || actor.id !== row.owner || actor.id !== buyerId) return true;
        if (snapshot) {
          const currentCart = client.getQueryState<ProductBasket[]>(scope.key(cartKeys.all));
          const quantities = useCartQuantityStore.getState();
          const cannotSend = currentCart?.status !== "success" || currentCart.fetchStatus !== "idle" ||
            snapshot.positions.some(({ productId, count }) =>
              !currentCart.data?.some(item => item.product.id === productId && item.count === count &&
                item.enoughStock !== false && item.product.sellerId !== buyerId) ||
              quantities.syncStates[productId]?.status !== "synced" || quantities.getQuantity(productId) !== count);
          if (latest.current.quote !== quote || cannotSend) {
            publish(await changeCheckout(row, { kind: "empty" }, isCurrent));
            return true;
          }
          for (const position of snapshot.positions) {
            useCartQuantityStore.getState().beginCheckout(position.productId, position.productName, snapshot.key);
          }
        }

        const products = stored.positions.map(position => position.productId);
        const receiptKey = JSON.stringify([row.backend, row.owner, stored.key]);
        let response: unknown;
        try {
          response = knownReceipts.get(receiptKey) ?? await orderApi.createOrder(stored.body, {
            quote: stored.quote, code: stored.code, key: stored.key, actor, signal: scope.signal,
          });
        } catch (error) {
          if (!isCurrent() || !confirmedCheckoutError(error)) return true;
          if (error.code === "CHECKOUT_REQUEST_KEY_CONFLICT") {
            publish(await changeCheckout(row, { kind: "review", reason: "conflict", key: stored.key }, isCurrent));
            return true;
          }
          const errorMessage = checkoutErrorMessage(error);
          const refreshQuote = error.code === "CHECKOUT_QUOTE_STALE" || error.code === "CHECKOUT_QUOTE_REQUIRED";
          if (mounted.current) latest.current.preview.reject(stored.code, errorMessage, refreshQuote, stored.quoted);
          for (const id of products) useCartQuantityStore.getState().finishCheckout(id, false, stored.key);
          publish(await changeCheckout(row, { kind: "empty" }, isCurrent));
          if (isPromoError(error.code) || refreshQuote) return true;
          inform({ success: [], failed: stored.positions.map(position => ({ ...position, status: "error" })),
            successCount: 0, totalCount: products.length, batchError: errorMessage }, false);
          await syncAfterSubmit(products, isCurrent);
          return true;
        }
        if (!isCurrent() || !hasCreatedOrderIds(response, products.length)) return true;

        knownReceipts.set(receiptKey, response);
        const confirmedOrders = stored.positions.map((position, index) => ({
          ...position, status: "success" as const, orderId: response[index],
        }));
        const confirmedResult = { success: confirmedOrders, failed: [], successCount: confirmedOrders.length, totalCount: confirmedOrders.length };
        if (mounted.current && isCurrent()) {
          setCartRead("pending");
          setSubmitResult(confirmedResult);
        }
        const synchronization = syncAfterSubmit(products, isCurrent, false);
        let settled = false;
        try {
          publish(await changeCheckout(row, { kind: "empty" }, isCurrent));
          knownReceipts.delete(receiptKey);
          settled = true;
        } catch {
          if (mounted.current && isCurrent()) setMessage("Заказы оформлены. Не удалось завершить запись о попытке в браузере.");
        }
        // A verified receipt is independent of the later cart and purchase reads.
        await synchronization;
        // Read after journal settlement and other invalidations, so a change made
        // during either step belongs to the new cart instead of the old receipt.
        const refreshedCart = await readCart(isCurrent);
        if (!isCurrent()) return true;
        const cart = useCartQuantityStore.getState();
        const latestCart = client.getQueryData<ProductBasket[]>(scope.key(cartKeys.all));
        const success = confirmedOrders.map(position => {
          const remove = settled && snapshot !== undefined && refreshedCart !== undefined &&
            !refreshedCart.some(item => item.product.id === position.productId) &&
            !latestCart?.some(item => item.product.id === position.productId);
          const cleaned = cart.finishCheckout(position.productId, remove, stored.key);
          return {
            ...position,
            cartItemChanged: remove ? !cleaned : useCartQuantityStore.getState().items.some(item => item.productId === position.productId),
          };
        });
        if (mounted.current) {
          latest.current.preview.remove();
          latest.current.preview.resetConfirmation();
          setCartRead(refreshedCart === undefined ? "failed" : refreshedCart.length ? "remaining" : "empty");
        }
        inform({ success, failed: [], successCount: success.length, totalCount: success.length }, true);
        return true;
      });
      if (completed === undefined && isCurrent()) setMessage(busyError);
    } catch {
      if (isCurrent()) setMessage(storageError);
    } finally {
      running.current = false;
      if (mounted.current && scope.isCurrent()) setIsSubmitting(false);
    }
  }

  const entry = journal?.entry;
  const pendingKey = entry?.kind === "pending" ? pendingCheckoutKey(entry) : undefined;
  const recovery = entry?.kind === "review" ? entry :
    entry?.kind === "pending" ? { key: pendingKey, reason: isRecoverable(entry.snapshot, pendingKey) ? "retry" as const : "missing" as const } : undefined;
  const canContinue = cartRead === "remaining" && entry?.kind === "empty" && !isSubmitting && !message;
  // Once this receipt has returned to the cart, a later journal change belongs
  // to the next checkout and must use its normal recovery or readiness flow.
  if (continuedResult !== submitResult && (canContinue || continuedResult !== null)) {
    setContinuedResult(canContinue ? submitResult : null);
  }
  return {
    preview, ready, recovery, isSubmitting, submitResult, cartRead, message, sessionChanged,
    canContinueAfterSuccess: submitResult !== null && (canContinue || continuedResult === submitResult),
    retryCartRead,
    isCheckingJournal: !journal && !message,
    handleSubmit: () => run("submit"),
    retry: () => run("retry"),
    resolve: () => run("resolve"),
    reloadJournal: () => setReload(value => value + 1),
    clearResult: () => { setSubmitResult(null); setCartRead(undefined); },
  };
}
