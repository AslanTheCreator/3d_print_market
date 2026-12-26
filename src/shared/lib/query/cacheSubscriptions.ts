import { hashKey, partialMatchKey, type MutationFilters, type QueryClient, type QueryKey } from "@tanstack/react-query";

type Mutation = Parameters<NonNullable<MutationFilters["predicate"]>>[0];
type MutationDependency = { key: QueryKey; predicate?: MutationFilters["predicate"] };

export interface CacheDependencies {
  queries?: readonly QueryKey[];
  prefixes?: readonly QueryKey[];
  mutations?: readonly MutationDependency[];
}

type Subscription = { active: boolean; notify: () => void };
type Route<T> = { subscription: Subscription; matches?: (value: T) => boolean };

// Индексируем полный ключ или скалярный префикс перед первым объектом.
// Для частичных объектов сохраняем семантику partialMatchKey TanStack Query.
function prefixAnchor(key: QueryKey) {
  const objectIndex = key.findIndex(part => part !== null && typeof part === "object");
  return objectIndex < 0 ? key : key.slice(0, objectIndex);
}

class Routes<T> {
  private readonly exact = new Map<string, Set<Route<T>>>();
  private readonly prefixes = new Map<string, Set<Route<T>>>();

  add(key: QueryKey, route: Route<T>, prefix = false) {
    const index = prefix ? this.prefixes : this.exact;
    const hash = hashKey(prefix ? prefixAnchor(key) : key);
    const entry = index.get(hash) ?? new Set<Route<T>>();
    index.set(hash, entry);
    entry.add(route);
    return () => {
      entry.delete(route);
      if (!entry.size) index.delete(hash);
    };
  }

  notify(key: QueryKey, value: T) {
    const subscriptions = new Set<Subscription>();
    const collect = (routes?: Set<Route<T>>) => {
      routes?.forEach(route => {
        if (route.subscription.active && (!route.matches || route.matches(value))) subscriptions.add(route.subscription);
      });
    };
    collect(this.exact.get(hashKey(key)));
    if (this.prefixes.size) {
      for (let length = 0; length <= key.length; length++) {
        collect(this.prefixes.get(hashKey(key.slice(0, length))));
      }
    }
    subscriptions.forEach(subscription => {
      if (subscription.active) subscription.notify();
    });
  }
}

const routers = new WeakMap<QueryClient, ReturnType<typeof createRouter>>();

function createRouter(client: QueryClient) {
  const queries = new Routes<QueryKey>();
  const mutations = new Routes<Mutation>();
  let count = 0;
  const unsubscribeQueries = client.getQueryCache().subscribe(event => {
    if (event.type === "added" || event.type === "updated" || event.type === "removed") {
      queries.notify(event.query.queryKey, event.query.queryKey);
    }
  });
  const unsubscribeMutations = client.getMutationCache().subscribe(event => {
    if (event.type === "added" || event.type === "updated" || event.type === "removed") {
      const key = event.mutation.options.mutationKey;
      if (key) mutations.notify(key, event.mutation);
    }
  });

  return (dependencies: CacheDependencies, notify: () => void) => {
    const subscription = { active: true, notify };
    const cleanup = [
      ...(dependencies.queries ?? []).map(key => queries.add(key, { subscription })),
      ...(dependencies.prefixes ?? []).map(key =>
        queries.add(key, { subscription, matches: candidate => partialMatchKey(candidate, key) }, true)),
      ...(dependencies.mutations ?? []).map(({ key, predicate }) =>
        mutations.add(key, { subscription, matches: mutation =>
          !!mutation.options.mutationKey && partialMatchKey(mutation.options.mutationKey, key) && (!predicate || predicate(mutation)) }, true)),
    ];
    count++;
    return () => {
      if (!subscription.active) return;
      subscription.active = false;
      cleanup.forEach(remove => remove());
      if (--count === 0) {
        unsubscribeQueries();
        unsubscribeMutations();
        routers.delete(client);
      }
    };
  };
}

// Доставляет изменения состояния синхронно, с текущим QueryClient в качестве источника данных.
export function subscribeToCache(client: QueryClient, dependencies: CacheDependencies, notify: () => void) {
  let router = routers.get(client);
  if (!router) {
    router = createRouter(client);
    routers.set(client, router);
  }
  return router(dependencies, notify);
}

// Связанные ключи могут измениться в одном cache event, например при резервировании группы.
// Переподписываемся до уведомления React, чтобы не потерять следующую синхронную запись.
export function subscribeToRelatedQueries(client: QueryClient, sources: readonly QueryKey[],
  related: () => readonly QueryKey[], notify: () => void) {
  let unsubscribeRelated: (() => void) | undefined;
  let previous: string | undefined;
  const sourceHashes = new Set(sources.map(hashKey));
  const refresh = () => {
    const keys = related().filter(key => !sourceHashes.has(hashKey(key)));
    const signature = hashKey(keys);
    if (signature === previous) return;
    previous = signature;
    unsubscribeRelated?.();
    unsubscribeRelated = keys.length ? subscribeToCache(client, { queries: keys }, notify) : undefined;
  };
  const unsubscribeSources = subscribeToCache(client, { queries: sources }, () => {
    refresh();
    notify();
  });
  refresh();
  return () => {
    unsubscribeRelated?.();
    unsubscribeSources();
  };
}
