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

function decimalValue(raw: string, positive: boolean) {
  const parsed = parsePromoAmount(raw, positive);
  if (parsed === null || !/^\d+(\.\d+)?$/.test(raw)) return null;
  const [whole, fraction = ""] = parsed.split(".");
  return BigInt(whole) * BigInt(100) + BigInt(fraction.padEnd(2, "0"));
}

function exactExpiry(raw: string) {
  const parts = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:\d{2})$/.exec(raw);
  if (!parts) return null;
  const [, date, time, fraction = "", zone] = parts;
  const wallTime = Date.parse(`${date}T${time}Z`);
  if (!Number.isFinite(wallTime) || new Date(wallTime).toISOString().slice(0, 19) !== `${date}T${time}`) return null;
  const seconds = Date.parse(`${date}T${time}${zone}`);
  if (!Number.isFinite(seconds)) return null;
  return [seconds, fraction.replace(/0+$/, "")].join(":");
}

export function matchesPromoCreation(promo: PromoCode, input: Readonly<CreatePromoCode>) {
  const discount = decimalValue(promo.discountAmount, true);
  const minimum = decimalValue(promo.minGoodsAmount, false);
  const expiry = exactExpiry(promo.expiresAt);
  return Number.isSafeInteger(promo.id) && promo.id > 0
    && normalizePromoCode(promo.code) === input.code && promo.sellerId === input.sellerId
    && promo.currency === input.currency
    && discount !== null && discount === decimalValue(input.discountAmount, true)
    && minimum !== null && minimum === decimalValue(input.minGoodsAmount, false)
    && expiry !== null && expiry === exactExpiry(input.expiresAt);
}

const moscowOffsetMs = 3 * 60 * 60 * 1000;

export function parsePromoExpiry(raw: string, now = Date.now()) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(raw)) return null;
  const expiresAt = Date.parse(`${raw}:00+03:00`);
  if (!Number.isFinite(expiresAt) || expiresAt <= now) return null;
  const wallTime = new Date(expiresAt + moscowOffsetMs).toISOString().slice(0, 16);
  return wallTime === raw ? new Date(expiresAt).toISOString() : null;
}
