"use client";

import type { OrderToCreate } from "./types";
import type { CheckoutQuote } from "@/entities/order";

export interface CheckoutSnapshot {
  key: string;
  body: string;
  quote: string;
  code: string | null;
  quoted: CheckoutQuote;
  positions: (Pick<OrderToCreate, "productId" | "productName" | "count"> & { hasPrepayment: boolean })[];
}

type CheckoutEntry =
  | { kind: "empty" }
  | { kind: "pending"; key?: string; snapshot: CheckoutSnapshot }
  | { kind: "review"; key?: string; reason: "logout" | "conflict" };

export interface JournalRow {
  owner: number;
  backend: string;
  revision: string;
  entry: CheckoutEntry;
}

const database = "figurzilla-checkout";
const storeName = "attempts";
export const checkoutJournalEvent = "figurzilla:checkout-changed";
const purgeKey = (owner: number) => `figurzilla:checkout-purge:${owner}`;

function openJournal(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(database, 1);
    let blocked = false;
    request.onupgradeneeded = () => {
      request.result.createObjectStore(storeName, { keyPath: ["owner", "backend"] });
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => {
      blocked = true;
      reject(new Error("Checkout database is blocked"));
    };
    request.onsuccess = () => {
      if (blocked) request.result.close();
      else resolve(request.result);
    };
  });
}

async function transaction<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore, result: (value: T) => void, abort: () => void) => void,
): Promise<T> {
  const db = await openJournal();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = mode === "readwrite" ? db.transaction(storeName, mode, { durability: "strict" }) :
        db.transaction(storeName, mode);
      let value: T;
      tx.oncomplete = () => resolve(value);
      tx.onabort = () => reject(tx.error ?? new Error("Checkout transaction aborted"));
      run(tx.objectStore(storeName), result => { value = result; }, () => tx.abort());
    });
  } finally {
    db.close();
  }
}

function publishJournalChange() {
  try { localStorage.setItem(checkoutJournalEvent, crypto.randomUUID()); }
  catch { /* The journal remains authoritative if the notification fails. */ }
}

const emptyRow = (owner: number, backend: string): JournalRow =>
  ({ owner, backend, revision: "", entry: { kind: "empty" } });

export function readCheckout(owner: number, backend: string) {
  return transaction<JournalRow>("readonly", (store, result) => {
    const get = store.get([owner, backend]);
    get.onsuccess = () => result(get.result ?? emptyRow(owner, backend));
  });
}

export async function changeCheckout(
  expected: JournalRow,
  entry: CheckoutEntry,
  isCurrent: () => boolean,
) {
  const next = await transaction<JournalRow>("readwrite", (store, result, abort) => {
    const get = store.get([expected.owner, expected.backend]);
    get.onsuccess = () => {
      if (!isCurrent() || (get.result?.revision ?? "") !== expected.revision) {
        abort();
        return;
      }
      const updated = { ...expected, revision: crypto.randomUUID(), entry };
      store.put(updated);
      result(updated);
    };
  });
  publishJournalChange();
  return next;
}

export function withCheckoutLock<T>(owner: number, backend: string, work: () => Promise<T>) {
  if (!navigator.locks) return Promise.reject(new Error("Checkout lock is unavailable"));
  return navigator.locks.request(`figurzilla:checkout:${owner}:${backend}`, { ifAvailable: true },
    lock => lock ? work() : undefined);
}

export function pendingCheckoutKey(entry: Extract<CheckoutEntry, { kind: "pending" }>) {
  return entry.key ?? entry.snapshot?.key;
}

async function redactCheckout(owner: number, isRequested = () => true) {
  await transaction<void>("readwrite", (store, result) => {
    const request = store.openCursor(IDBKeyRange.bound([owner], [owner, []], false, true));
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor || !isRequested()) {
        result(undefined);
        return;
      }
      const row = cursor.value as JournalRow;
      if (row.entry.kind === "pending") {
        cursor.update({ ...row, revision: crypto.randomUUID(),
          entry: { kind: "review", reason: "logout", key: pendingCheckoutKey(row.entry) } });
      }
      cursor.continue();
    };
  });
}

export async function finishCheckoutLogout(owner: number) {
  const stamp = localStorage.getItem(purgeKey(owner));
  if (!stamp) return;
  await redactCheckout(owner, () => localStorage.getItem(purgeKey(owner)) === stamp);
  if (localStorage.getItem(purgeKey(owner)) === stamp) localStorage.removeItem(purgeKey(owner));
  publishJournalChange();
}

export async function purgeCheckoutOnLogout(owner: number) {
  try {
    localStorage.setItem(purgeKey(owner), crypto.randomUUID());
  } catch {
    await redactCheckout(owner);
    publishJournalChange();
    return;
  }
  await finishCheckoutLogout(owner);
}

export function checkoutPurgePending(owner: number) {
  return localStorage.getItem(purgeKey(owner)) !== null;
}
