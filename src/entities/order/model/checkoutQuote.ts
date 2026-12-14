import type { Currency } from "@/shared/types";

export interface CheckoutQuoteItem {
  productId: number;
  count: number;
}

export interface CheckoutQuoteLine extends CheckoutQuoteItem {
  currency: Currency;
  originalGoodsAmount: string;
  discountAmount: string;
  goodsAmount: string;
}

export interface CheckoutQuote {
  code: string | null;
  sellerId: number | null;
  currency: Currency | null;
  eligibleGoodsAmount: string | null;
  discountAmount: string;
  items: CheckoutQuoteLine[];
  quote: string;
}

export interface CheckoutQuoteRequest {
  code?: string;
  items: CheckoutQuoteItem[];
}

export interface CheckoutActor {
  id: number;
  isCurrent: () => boolean;
}

export interface CheckoutBookingOptions {
  quote: string;
  code: string | null;
  key: string;
  actor: CheckoutActor;
  signal: AbortSignal;
}

export const positiveId = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;

export const isCheckoutQuoteHeader = (value: unknown): value is string =>
  typeof value === "string" && /^[\x21-\x7e]+$/.test(value);

const currencies: readonly string[] = ["RUB", "USD", "EUR", "GBP", "JPY", "CNY"];
const isCurrency = (value: unknown): value is Currency =>
  typeof value === "string" && currencies.includes(value);

export const checkoutMinorUnits = (value: unknown): bigint | null =>
  typeof value === "string" && /^\d+\.\d{2}$/.test(value) ? BigInt(value.replace(".", "")) : null;

export function formatCheckoutMoney(amount: bigint, currency: Currency): string {
  const fraction = (amount % BigInt(100)).toString().padStart(2, "0");
  const digits = fraction === "00" ? 0 : 2;
  return new Intl.NumberFormat("ru-RU", {
    style: "currency", currency, minimumFractionDigits: digits, maximumFractionDigits: digits,
  }).formatToParts(amount / BigInt(100))
    .map(part => part.type === "fraction" ? fraction : part.value).join("");
}

export function parseCheckoutQuote(
  value: unknown,
  request: CheckoutQuoteRequest,
  sellers: ReadonlyMap<number, number>,
): CheckoutQuote | null {
  if (!value || typeof value !== "object") return null;
  const response = value as Partial<CheckoutQuote>;
  const code = request.code?.trim().toUpperCase() ?? null;
  const discount = checkoutMinorUnits(response.discountAmount);
  if (response.code !== code || discount === null ||
    !isCheckoutQuoteHeader(response.quote) ||
    !Array.isArray(response.items) || response.items.length !== request.items.length) return null;

  const eligible = checkoutMinorUnits(response.eligibleGoodsAmount);
  if (code === null ? response.sellerId !== null || response.currency !== null ||
    response.eligibleGoodsAmount !== null || discount !== BigInt(0) :
    !positiveId(response.sellerId) || !isCurrency(response.currency) || eligible === null || discount <= BigInt(0)) return null;

  const remaining = new Map(request.items.map(item => [item.productId, item.count]));
  let shares = BigInt(0);
  let eligibleSum = BigInt(0);
  for (const line of response.items) {
    if (!line || !positiveId(line.productId) || !positiveId(line.count) ||
      remaining.get(line.productId) !== line.count || !isCurrency(line.currency)) return null;
    remaining.delete(line.productId);
    const original = checkoutMinorUnits(line.originalGoodsAmount);
    const share = checkoutMinorUnits(line.discountAmount);
    const goods = checkoutMinorUnits(line.goodsAmount);
    if (original === null || share === null || goods === null || original - share !== goods) return null;
    const applies = code !== null && sellers.get(line.productId) === response.sellerId && line.currency === response.currency;
    if (applies) eligibleSum += original;
    else if (share !== BigInt(0)) return null;
    shares += share;
  }
  if (remaining.size || shares !== discount || (code !== null && (eligible !== eligibleSum || discount >= eligibleSum))) return null;
  return response as CheckoutQuote;
}
