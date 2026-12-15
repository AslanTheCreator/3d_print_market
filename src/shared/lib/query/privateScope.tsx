"use client";

import { createContext, useContext } from "react";
import { type QueryKey } from "@tanstack/react-query";

export interface PrivateScope {
  id: number | null;
  ready: boolean;
  signal: AbortSignal;
  isCurrent: () => boolean;
  key: (key: QueryKey) => QueryKey;
}

export function createPrivateScope(id: number | null, isCurrent: () => boolean, ready = true): PrivateScope & { dispose: () => void } {
  const controller = new AbortController();
  return {
    id,
    ready,
    signal: controller.signal,
    isCurrent: () => !controller.signal.aborted && isCurrent(),
    key: (key) => ["private", id, ...key],
    dispose: () => controller.abort(),
  };
}

const guestScope = createPrivateScope(null, () => false);
export const PrivateScopeContext = createContext<PrivateScope>(guestScope);
export const usePrivateScope = () => useContext(PrivateScopeContext);
export const AccessScopeContext = createContext<PrivateScope | null>(null);
export const useAccessScope = () => {
  const privateScope = usePrivateScope();
  return useContext(AccessScopeContext) ?? privateScope;
};

export function accessQueryKey(scope: PrivateScope, key: QueryKey): QueryKey {
  return scope.id === null ? key : scope.key(key);
}

export async function readWithAccess<T>(
  scope: PrivateScope,
  signal: AbortSignal | undefined,
  read: (authenticated: boolean, signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const authenticated = scope.id !== null;
  const requestSignal = signal ? AbortSignal.any([signal, scope.signal]) : scope.signal;
  requestSignal.throwIfAborted();
  if (!scope.ready || (authenticated && !scope.isCurrent())) throw new Error("Контекст доступа изменился");
  const data = await read(authenticated, requestSignal);
  requestSignal.throwIfAborted();
  if (authenticated && !scope.isCurrent()) throw new Error("Контекст доступа изменился");
  return data;
}
