import type { PromoCurrency } from "@/entities/promo-code";

export function formatPromoMoney(amount: string, currency: PromoCurrency) {
  if (!/^\d+(?:\.\d+)?$/.test(amount)) return `${amount} ${currency}`;
  const [integer, rawFraction = ""] = amount.split(".");
  const fraction = rawFraction.replace(/0+$/, "");
  if (fraction.length > 20) return `${amount} ${currency}`;
  // Format the integer exactly, then insert the original significant fractional digits.
  const formatter = new Intl.NumberFormat("ru-RU", {
    style: "currency", currency, minimumFractionDigits: fraction.length, maximumFractionDigits: fraction.length,
  });
  return formatter.formatToParts(BigInt(integer)).map(part => part.type === "fraction" ? fraction : part.type === "group" ? " " : part.value).join("");
}
