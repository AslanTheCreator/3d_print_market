import { expect, test } from "@playwright/test";
import { accessQueryKey, createPrivateScope, readWithAccess } from "@/shared/lib/query";

test("C02 guest and private image variants cannot publish late bytes after scope or query cancellation", async () => {
  const guest = createPrivateScope(null, () => false);
  const first = createPrivateScope(1, () => true);
  const next = createPrivateScope(2, () => true);
  const variant = ["apiImage", "/images/77/medium"];
  expect(new Set([guest, first, next].map(scope => JSON.stringify(accessQueryKey(scope, variant)))).size).toBe(3);

  const bytes = new Blob(["image fixture"], { type: "image/png" });
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const query = new AbortController();
  const oldRead = readWithAccess(first, query.signal, async (authenticated, signal) => {
    expect(authenticated).toBe(true);
    expect(signal.aborted).toBe(false);
    await pending;
    expect(signal.aborted).toBe(true);
    return bytes;
  });
  first.dispose();
  release();
  await expect(oldRead).rejects.toMatchObject({ name: "AbortError" });
  await expect(readWithAccess(next, undefined, async authenticated => {
    expect(authenticated).toBe(true);
    return bytes;
  })).resolves.toBe(bytes);

  let finishGuest!: () => void;
  const guestPending = new Promise<void>(resolve => { finishGuest = resolve; });
  const guestQuery = new AbortController();
  const guestRead = readWithAccess(guest, guestQuery.signal, async (authenticated, signal) => {
    expect(authenticated).toBe(false);
    await guestPending;
    expect(signal.aborted).toBe(true);
    return bytes;
  });
  guestQuery.abort();
  finishGuest();
  await expect(guestRead).rejects.toMatchObject({ name: "AbortError" });
  guest.dispose(); next.dispose();
});
