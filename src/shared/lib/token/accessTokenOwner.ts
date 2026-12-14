// The API authenticates the JWT. This check binds the request to its intended actor.
export function accessTokenOwner(token: string | undefined): number | undefined {
  try {
    const payload = token?.split(".")[1];
    if (!payload) return undefined;
    const { id } = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/")));
    return typeof id === "number" && Number.isSafeInteger(id) && id > 0 ? id : undefined;
  } catch {
    return undefined;
  }
}
