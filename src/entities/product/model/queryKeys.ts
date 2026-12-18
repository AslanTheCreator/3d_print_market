export const productKeys = {
  all: ["products"] as const,
  lists: () => [...productKeys.all, "list"] as const,
  catalog: (sessionKey: number | null) =>
    [...productKeys.lists(), { sessionKey }] as const,
  list: (filters?: Record<string, unknown>) =>
    filters
      ? ([...productKeys.lists(), { filters }] as const)
      : productKeys.lists(),
  nameSuggestions: (name?: string) =>
    name === undefined ? [...productKeys.all, "name-suggestions"] as const
      : [...productKeys.all, "name-suggestions", name] as const,
  details: () => [...productKeys.all, "detail"] as const,
  detail: (id: string | number) => [...productKeys.details(), id] as const,
  edit: (id: number) => [...productKeys.all, "edit", id] as const,
  userAll: () => [...productKeys.all, "user"] as const,
  userLists: () => [...productKeys.userAll(), "list"] as const,
  userList: (filters?: Record<string, unknown>) =>
    filters
      ? ([...productKeys.userLists(), { filters }] as const)
      : productKeys.userLists(),
  renewalCheck: () => [...productKeys.userAll(), "renewal-check"] as const,
} as const;

export function isSessionCatalogKey(key: readonly unknown[]): boolean {
  const input = key[2];
  return key[0] === "products" && key[1] === "list" &&
    typeof input === "object" && input !== null && "sessionKey" in input &&
    typeof input.sessionKey === "number";
}
