import { create } from "zustand";

export interface CartQuantityItem {
  productId: number;
  quantity: number;
}

export type CartQuantitySyncStatus =
  | "synced"
  | "pending"
  | "needsValidation";

interface CheckoutLine {
  attemptKey?: string;
  productName: string;
  submittedRevision: number;
  selectionChanged: boolean;
  settled: boolean;
}

export interface CartQuantitySyncState {
  checkout?: CheckoutLine;
  revision: number;
  confirmedRevision: number;
  confirmedQuantity: number;
  status: CartQuantitySyncStatus;
}

export interface CartServerQuantityItem {
  productId: number;
  count: number;
}

export interface CartQuantityState {
  items: CartQuantityItem[];
  syncStates: Record<number, CartQuantitySyncState>;
  setQuantity: (productId: number, quantity: number) => number;
  incrementQuantity: (productId: number) => number;
  decrementQuantity: (productId: number) => number;
  getQuantity: (productId: number) => number;
  getSyncStatus: (productId: number) => CartQuantitySyncStatus;
  beginCheckout: (productId: number, productName: string, attemptKey?: string) => void;
  noteCheckoutSelectionChange: (productId: number) => void;
  finishCheckout: (productId: number, success: boolean, attemptKey?: string) => boolean;
  removeItem: (productId: number) => void;
  clearQuantities: () => void;
  getAllItems: () => CartQuantityItem[];
  syncWithServer: (serverItems: CartServerQuantityItem[]) => void;
  acknowledgeUpdate: (
    productId: number,
    revision: number,
    quantity: number,
  ) => void;
  validateUpdate: (
    productId: number,
    revision: number,
    serverQuantity: number | undefined,
  ) => void;
  rollbackUpdate: (productId: number, revision: number) => boolean;
  markNeedsValidation: (productId: number, revision: number) => void;
}

function hasCheckoutEdit(sync: CartQuantitySyncState) {
  return !!sync.checkout && (sync.checkout.selectionChanged || sync.checkout.submittedRevision !== sync.revision);
}

const replaceQuantity = (
  items: CartQuantityItem[],
  productId: number,
  quantity: number,
): CartQuantityItem[] => {
  const itemExists = items.some((item) => item.productId === productId);

  if (!itemExists) {
    return [...items, { productId, quantity }];
  }

  return items.map((item) =>
    item.productId === productId ? { ...item, quantity } : item,
  );
};

export const useCartQuantityStore = create<CartQuantityState>()(
    (set, get) => ({
      items: [],
      syncStates: {},

      setQuantity: (productId, quantity) => {
        let revision = 0;

        set((state) => {
          const currentItem = state.items.find(
            (item) => item.productId === productId,
          );
          const currentSyncState = state.syncStates[productId];
          revision = (currentSyncState?.revision ?? 0) + 1;

          return {
            items: replaceQuantity(state.items, productId, quantity),
            syncStates: {
              ...state.syncStates,
              [productId]: {
                revision,
                ...(currentSyncState?.checkout && !currentSyncState.checkout.settled && { checkout: currentSyncState.checkout }),
                confirmedRevision: currentSyncState?.confirmedRevision ?? 0,
                confirmedQuantity:
                  currentSyncState?.confirmedQuantity ??
                  currentItem?.quantity ??
                  quantity,
                status: "pending",
              },
            },
          };
        });

        return revision;
      },

      incrementQuantity: (productId) =>
        get().setQuantity(productId, get().getQuantity(productId) + 1),

      decrementQuantity: (productId) => {
        const currentQuantity = get().getQuantity(productId);

        if (currentQuantity <= 1) {
          return get().syncStates[productId]?.revision ?? 0;
        }

        return get().setQuantity(productId, currentQuantity - 1);
      },

      getQuantity: (productId) => {
        const item = get().items.find((item) => item.productId === productId);
        return item?.quantity ?? 1;
      },

      getSyncStatus: (productId) => {
        const state = get();
        const syncState = state.syncStates[productId];

        if (syncState) {
          return syncState.status;
        }

        return state.items.some((item) => item.productId === productId)
          ? "needsValidation"
          : "synced";
      },

      beginCheckout: (productId, productName, attemptKey) => {
        const sync = get().syncStates[productId];
        if (!sync) return;
        const checkout = { attemptKey, productName, submittedRevision: sync.revision, selectionChanged: false, settled: false };
        set(state => ({ syncStates: { ...state.syncStates, [productId]: { ...sync, checkout } } }));
      },

      noteCheckoutSelectionChange: (productId) => {
        const sync = get().syncStates[productId];
        if (!sync?.checkout || sync.checkout.settled || sync.checkout.selectionChanged) return;
        const checkout = { ...sync.checkout, selectionChanged: true };
        set(state => ({ syncStates: { ...state.syncStates, [productId]: { ...sync, checkout } } }));
      },

      finishCheckout: (productId, success, attemptKey) => {
        const sync = get().syncStates[productId];
        if (!sync?.checkout) return !sync && success;
        if (attemptKey !== undefined && sync.checkout.attemptKey !== attemptKey) return false;
        if (success && !hasCheckoutEdit(sync)) {
          get().removeItem(productId);
          return true;
        }
        const { checkout, ...rest } = sync;
        const next = hasCheckoutEdit(sync) ? { ...rest, checkout: { ...checkout, settled: true } } : rest;
        set(state => ({ syncStates: { ...state.syncStates, [productId]: next } }));
        return false;
      },

      removeItem: (productId) => {
        set((state) => {
          const { [productId]: _removedSyncState, ...syncStates } =
            state.syncStates;

          return {
            items: state.items.filter((item) => item.productId !== productId),
            syncStates,
          };
        });
      },

      clearQuantities: () => {
        set({ items: [], syncStates: {} });
        try {
          if (typeof window !== "undefined") window.localStorage.removeItem("cart-quantity-storage");
        } catch {
          // Legacy storage is never read, even if removal is unavailable.
        }
      },

      getAllItems: () => get().items,

      syncWithServer: (serverItems) => {
        set((state) => {
          const localItems = new Map(state.items.map(item => [item.productId, item]));
          const serverProductIds = new Set(
            serverItems.map((item) => item.productId),
          );
          const nextSyncStates: Record<number, CartQuantitySyncState> = {};

          const nextItems = serverItems.map((serverItem) => {
            const localItem = localItems.get(serverItem.productId);
            const syncState = state.syncStates[serverItem.productId];

            if (localItem && syncState?.status === "pending") {
              nextSyncStates[serverItem.productId] = syncState;
              return localItem;
            }

            if (localItem && syncState && hasCheckoutEdit(syncState) && localItem.quantity !== serverItem.count) {
              nextSyncStates[serverItem.productId] = { ...syncState, status: "needsValidation" };
              return localItem;
            }

            let revision = syncState?.revision ?? 0;
            if (syncState?.checkout && localItem && localItem.quantity !== serverItem.count) revision++;
            nextSyncStates[serverItem.productId] = {
              ...(syncState?.checkout && !syncState.checkout.settled && { checkout: syncState.checkout }),
              revision,
              confirmedRevision: revision,
              confirmedQuantity: serverItem.count,
              status: "synced",
            };

            return {
              productId: serverItem.productId,
              quantity: serverItem.count,
            };
          });

          state.items.forEach((localItem) => {
            const syncState = state.syncStates[localItem.productId];

            if (
              !serverProductIds.has(localItem.productId) &&
              syncState && (syncState.status === "pending" || hasCheckoutEdit(syncState))
            ) {
              nextItems.push(localItem);
              nextSyncStates[localItem.productId] = syncState.status === "pending"
                ? syncState : { ...syncState, status: "needsValidation" };
            }
          });

          const unchanged = nextItems.length === state.items.length &&
            Object.keys(nextSyncStates).length === Object.keys(state.syncStates).length &&
            nextItems.every((item, index) => {
              const previousItem = state.items[index];
              const previousSync = state.syncStates[item.productId];
              const nextSync = nextSyncStates[item.productId];
              return previousItem.productId === item.productId && previousItem.quantity === item.quantity &&
                previousSync?.checkout === nextSync.checkout &&
                previousSync?.revision === nextSync.revision &&
                previousSync?.confirmedRevision === nextSync.confirmedRevision &&
                previousSync?.confirmedQuantity === nextSync.confirmedQuantity &&
                previousSync?.status === nextSync.status;
            });

          return unchanged ? state : { items: nextItems, syncStates: nextSyncStates };
        });
      },

      acknowledgeUpdate: (productId, revision, quantity) => {
        set((state) => {
          const syncState = state.syncStates[productId];

          if (!syncState || revision < syncState.confirmedRevision) {
            return state;
          }

          return {
            syncStates: {
              ...state.syncStates,
              [productId]: {
                ...syncState,
                confirmedRevision: revision,
                confirmedQuantity: quantity,
              },
            },
          };
        });
      },

      validateUpdate: (productId, revision, serverQuantity) => {
        set((state) => {
          const syncState = state.syncStates[productId];

          if (!syncState || syncState.revision !== revision) {
            return state;
          }

          if (serverQuantity === undefined || (hasCheckoutEdit(syncState) && serverQuantity !== get().getQuantity(productId))) {
            return {
              syncStates: {
                ...state.syncStates,
                [productId]: { ...syncState, status: "needsValidation" },
              },
            };
          }

          return {
            items: replaceQuantity(state.items, productId, serverQuantity),
            syncStates: {
              ...state.syncStates,
              [productId]: {
                ...(syncState.checkout && !syncState.checkout.settled && { checkout: syncState.checkout }),
                revision,
                confirmedRevision: revision,
                confirmedQuantity: serverQuantity,
                status: "synced",
              },
            },
          };
        });
      },

      rollbackUpdate: (productId, revision) => {
        let didRollback = false;

        set((state) => {
          const syncState = state.syncStates[productId];

          if (!syncState || syncState.revision !== revision) {
            return state;
          }

          if (hasCheckoutEdit(syncState)) {
            return { syncStates: { ...state.syncStates, [productId]: { ...syncState, status: "needsValidation" } } };
          }
          didRollback = true;
          return {
            items: replaceQuantity(
              state.items,
              productId,
              syncState.confirmedQuantity,
            ),
            syncStates: {
              ...state.syncStates,
              [productId]: { ...syncState, status: "pending" },
            },
          };
        });

        return didRollback;
      },

      markNeedsValidation: (productId, revision) => {
        set((state) => {
          const syncState = state.syncStates[productId];

          if (!syncState || syncState.revision !== revision) {
            return state;
          }

          return {
            syncStates: {
              ...state.syncStates,
              [productId]: { ...syncState, status: "needsValidation" },
            },
          };
        });
      },
    }),
);
