import { adminPromoCodeApi, matchesPromoCreation, normalizePromoCode, type CreatePromoCode, type PromoCode } from "@/entities/promo-code";

export type PromoRecoveryResult =
  | { kind: "found"; promo: PromoCode }
  | { kind: "conflict" | "missing" | "incomplete" | "error" };

export interface PromoCreationAttempt {
  scopeId: number;
  input: Readonly<CreatePromoCode>;
  draft: Readonly<Omit<CreatePromoCode, "sellerId"> & { sellerId: string }>;
  seller: Readonly<{ id: number; login: string; found: boolean }>;
  busy: boolean;
  result?: PromoRecoveryResult;
}

export async function readPromoCreation(input: Readonly<CreatePromoCode>, signal: AbortSignal): Promise<PromoRecoveryResult> {
  const size = 100;
  const maxPages = 10;
  const seen = new Set<number>();
  const candidates: PromoCode[] = [];
  for (let page = 0; page < maxPages; page++) {
    signal.throwIfAborted();
    const rows = await adminPromoCodeApi.list({ sellerId: input.sellerId, page, size }, signal);
    if (rows.length > size) return { kind: "incomplete" };
    for (const row of rows) {
      if (seen.has(row.id)) return { kind: "incomplete" };
      seen.add(row.id);
      if (normalizePromoCode(row.code) === input.code) candidates.push(row);
      else if (row.sellerId !== input.sellerId) return { kind: "incomplete" };
    }
    if (rows.length === size) continue;
    if (candidates.length === 0) return { kind: "missing" };
    if (candidates.length !== 1) return { kind: "incomplete" };
    const candidate = candidates[0];
    if (!matchesPromoCreation(candidate, input)) return { kind: "conflict" };
    const detail = await adminPromoCodeApi.detail(candidate.id, signal);
    return matchesPromoCreation(detail, input) ? { kind: "found", promo: detail } : { kind: "conflict" };
  }
  return { kind: "incomplete" };
}
