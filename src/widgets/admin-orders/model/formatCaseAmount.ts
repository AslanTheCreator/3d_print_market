import type { OrderCaseDetail } from "@/entities/order";

const supportedCurrencies = new Set(["USD", "EUR", "GBP", "JPY", "CNY", "RUB"]);

export function formatCaseAmount(value: number | null | undefined, currency: OrderCaseDetail["currency"]) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "Не указана";
  if (!currency) return `${value} (валюта не указана)`;
  if (typeof currency !== "string") return `${value} (неизвестная валюта)`;
  if (currency === "CREATE") return `${value} (техническая валюта CREATE)`;
  if (!supportedCurrencies.has(currency)) return `${value} (неизвестная валюта ${currency})`;
  const raw = String(value);
  const fraction = raw.split(".")[1]?.length ?? 0;
  const formatter = new Intl.NumberFormat("ru-RU", { style: "currency", currency });
  const scale = Math.max(formatter.resolvedOptions().maximumFractionDigits ?? 0, fraction);
  // Не округляем legacy-число при отображении. Экспоненциальная запись уже сохраняет точность исходного number.
  if (raw.includes("e") || scale > 20) return `${raw} ${currency}`;
  return new Intl.NumberFormat("ru-RU", { style: "currency", currency, minimumFractionDigits: scale, maximumFractionDigits: scale }).format(value);
}
