import { checkoutMinorUnits, formatCheckoutMoney, type CheckoutQuoteLine } from "@/entities/order";
import type { Currency } from "@/shared/types";
import type { SelectedSellerDelivery } from "./types";

function add(totals: Map<Currency, bigint>, currency: Currency, amount: bigint) {
  totals.set(currency, (totals.get(currency) ?? BigInt(0)) + amount);
}

export function deliveryMinorUnits(price: number): bigint | null {
  if (!Number.isFinite(price) || price < 0 || !Number.isSafeInteger(Math.round(price * 100))) return null;
  return checkoutMinorUnits(price.toFixed(2));
}

export function calculateCheckoutTotals(lines: readonly CheckoutQuoteLine[], deliveries: readonly SelectedSellerDelivery[]) {
  const original = new Map<Currency, bigint>();
  const discounts = new Map<Currency, bigint>();
  const goods = new Map<Currency, bigint>();
  const delivery = new Map<Currency, bigint>();
  for (const line of lines) {
    add(original, line.currency, checkoutMinorUnits(line.originalGoodsAmount)!);
    add(goods, line.currency, checkoutMinorUnits(line.goodsAmount)!);
    const discount = checkoutMinorUnits(line.discountAmount)!;
    if (discount > BigInt(0)) add(discounts, line.currency, discount);
  }
  const total = new Map(goods);
  for (const { transfer } of deliveries) {
    const amount = deliveryMinorUnits(transfer.price);
    if (amount === null) continue;
    add(delivery, transfer.currency, amount);
    add(total, transfer.currency, amount);
  }
  return { original, discounts, goods, delivery, total };
}

export function formatCheckoutTotals(totals: ReadonlyMap<Currency, bigint>) {
  return [...totals].map(([currency, value]) => formatCheckoutMoney(value, currency)).join(" · ") || "—";
}
