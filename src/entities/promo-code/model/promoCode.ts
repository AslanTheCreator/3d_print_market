export const promoCurrencies = ["RUB", "USD", "EUR", "GBP", "JPY", "CNY"] as const;
export const promoStatuses = ["ACTIVE", "DISABLED", "EXPIRED"] as const;

export type PromoCurrency = typeof promoCurrencies[number];
export type PromoStatus = typeof promoStatuses[number];

export interface CreatePromoCode {
  code: string;
  sellerId: number;
  currency: PromoCurrency;
  minGoodsAmount: string;
  discountAmount: string;
  expiresAt: string;
}

export interface PromoCode extends CreatePromoCode {
  id: number;
  enabled: boolean;
  status: PromoStatus;
}

export interface PromoCodePage {
  sellerId?: number;
  status?: PromoStatus;
  page: number;
  size: number;
}

export function normalizePromoCode(raw: string) {
  const code = raw.trim();
  return /^[A-Za-z0-9_-]{1,64}$/.test(code) ? code.toUpperCase() : null;
}

export function parsePromoAmount(raw: string, positive: boolean) {
  const amount = raw.trim().replace(",", ".");
  if (!/^\d{1,17}(\.\d{1,2})?$/.test(amount) || (positive && !/[1-9]/.test(amount))) return null;
  return amount;
}

const moscowOffsetMs = 3 * 60 * 60 * 1000;

export function parsePromoExpiry(raw: string, now = Date.now()) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(raw)) return null;
  const expiresAt = Date.parse(`${raw}:00+03:00`);
  if (!Number.isFinite(expiresAt) || expiresAt <= now) return null;
  const wallTime = new Date(expiresAt + moscowOffsetMs).toISOString().slice(0, 16);
  return wallTime === raw ? new Date(expiresAt).toISOString() : null;
}
