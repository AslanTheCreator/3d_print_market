"use client";

import { useEffect, useState } from "react";
import { useCartQuantityStore, type ProductBasket } from "@/entities/cart";
import { orderApi, parseCheckoutQuote, positiveId, type CheckoutActor, type CheckoutQuote } from "@/entities/order";
import { checkoutErrorMessage, confirmedCheckoutError } from "./checkoutErrors";

type PreviewResult =
  | { kind: "ready"; key: string; quote: CheckoutQuote }
  | { kind: "error"; key: string; message: string };

export function useCheckoutPreview(
  cartItems: readonly ProductBasket[], actor: CheckoutActor | undefined, enabled: boolean, journalRevision: string | undefined,
) {
  const syncStates = useCartQuantityStore(state => state.syncStates);
  const [code, setCode] = useState("");
  const [applied, setApplied] = useState<{ code: string; selection: string }>();
  const [generation, setGeneration] = useState(0);
  const [previous, setPrevious] = useState<CheckoutQuote>();
  const [needsConfirmation, setNeedsConfirmation] = useState(false);
  const [submissionError, setSubmissionError] = useState<string>();
  const [result, setResult] = useState<PreviewResult>();
  const selected = cartItems.map(({ product, count }) => ({
    productId: product.id, sellerId: product.sellerId, count,
  })).sort((a, b) => a.productId - b.productId);
  const selection = JSON.stringify(selected);
  const validItems = selected.length > 0 && selected.every(({ productId, count }) =>
    positiveId(productId) && positiveId(count) && count <= 2147483647 &&
    syncStates[productId]?.status === "synced" && syncStates[productId]?.confirmedQuantity === count) &&
    new Set(selected.map(item => item.productId)).size === selected.length &&
    !cartItems.some(item => item.enoughStock === false || item.product.sellerId === actor?.id);
  const filteredCode = code.trim();
  const shouldCheck = !filteredCode || (applied?.code === filteredCode && applied.selection === selection);
  const key = JSON.stringify([selection, filteredCode, generation, journalRevision]);
  const [inputs, setInputs] = useState({ key, actor, validItems, shouldCheck });
  const inputsMatch = inputs.key === key && inputs.actor === actor &&
    inputs.validItems === validItems && inputs.shouldCheck === shouldCheck;
  if (!inputsMatch) {
    setInputs({ key, actor, validItems, shouldCheck });
    setResult(undefined);
  }

  useEffect(() => {
    if (!actor || !enabled || !validItems || !shouldCheck || !actor.isCurrent()) return;
    const controller = new AbortController();
    const lines: typeof selected = JSON.parse(selection);
    const request = {
      items: lines.map(({ productId, count }) => ({ productId, count })),
      ...(filteredCode ? { code: filteredCode } : {}),
    };
    const isCurrent = () => !controller.signal.aborted && actor.isCurrent();
    void orderApi.previewCheckout(request, { id: actor.id, isCurrent }, controller.signal).then(data => {
      if (!isCurrent()) return;
      const quote = parseCheckoutQuote(data, request, new Map(lines.map(({ productId, sellerId }) => [productId, sellerId])));
      setResult(quote ? { kind: "ready", key, quote } :
        { kind: "error", key, message: "Сервер вернул неполный или некорректный расчёт. Повторите проверку." });
    }).catch(error => {
      if (!isCurrent()) return;
      setResult({ kind: "error", key, message: confirmedCheckoutError(error) ? checkoutErrorMessage(error) :
        "Не удалось получить расчёт. Повторите проверку." });
    });
    return () => controller.abort();
  }, [actor, enabled, filteredCode, key, selection, shouldCheck, validItems]);

  const current = inputsMatch && actor && validItems && shouldCheck && result?.key === key ? result : undefined;
  const quote = current?.kind === "ready" ? current.quote : undefined;
  function edit(value: string) {
    setCode(value);
    setApplied(undefined);
    setSubmissionError(undefined);
    setGeneration(current => current + 1);
  }
  function apply() {
    setApplied({ code: filteredCode, selection });
    setSubmissionError(undefined);
    setGeneration(current => current + 1);
  }
  function reject(code: string | null, message: string, refreshQuote: boolean, original?: CheckoutQuote) {
    if (refreshQuote) {
      setPrevious(original ?? quote);
      setNeedsConfirmation(true);
    }
    setCode(current => current.trim() ? current : code ?? "");
    setApplied(refreshQuote ? { code: filteredCode || code || "", selection } : undefined);
    setSubmissionError(message);
    setGeneration(current => current + 1);
  }

  return {
    code, quote, previous, needsConfirmation,
    isLoading: !!(actor && enabled && validItems && shouldCheck && !current),
    error: current?.kind === "error" ? current.message : submissionError,
    canApply: validItems, needsApply: !!filteredCode && !shouldCheck,
    edit, apply, remove: () => edit(""), reject,
    resetConfirmation: () => { setPrevious(undefined); setNeedsConfirmation(false); setSubmissionError(undefined); },
  };
}

export type CheckoutPreview = ReturnType<typeof useCheckoutPreview>;
