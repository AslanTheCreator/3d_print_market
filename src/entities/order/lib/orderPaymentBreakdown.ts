import type { ListOrdersDto } from "../model/types";

type Terms = Pick<ListOrdersDto, "calculation" | "termsVersion">;
const currencies = new Set(["USD", "EUR", "GBP", "JPY", "CNY", "RUB"]);
const fields = ["goodsAmount", "deliveryAmount", "totalAmount", "confirmedPaidAmount", "remainingAmount"] as const;
type Amounts = Record<(typeof fields)[number], string | null>;
const emptyAmounts: Amounts = {
  goodsAmount: null,
  deliveryAmount: null,
  totalAmount: null,
  confirmedPaidAmount: null,
  remainingAmount: null,
};

function decimal(value: unknown, scale: number): string | null {
  if (typeof value !== "string" || !/^\d+(?:\.\d+)?$/.test(value)) return null;
  const [integer, fraction = ""] = value.split(".");
  if (/[1-9]/.test(fraction.slice(scale))) return null;
  const digits = fraction.slice(0, scale).padEnd(scale, "0");
  return integer.replace(/^0+(?=\d)/, "") + (digits ? "." + digits : "");
}

function validMoneyFormat(calculation: NonNullable<Terms["calculation"]>) {
  return calculation.known === true && !!calculation.currency && currencies.has(calculation.currency) &&
    Number.isInteger(calculation.scale) && calculation.scale >= 0 && calculation.scale <= 20;
}

function moneyFormatter(calculation: NonNullable<Terms["calculation"]>) {
  return new Intl.NumberFormat("ru-RU", {
    style: "currency",
    currency: calculation.currency!,
    minimumFractionDigits: calculation.scale,
    maximumFractionDigits: calculation.scale,
  });
}

function formatDecimal(value: string, formatter: Intl.NumberFormat) {
  // BigInt сохраняет целую часть во всех движках, дробь уже проверена по scale.
  const [integer, fraction] = value.split(".");
  return formatter.formatToParts(BigInt(integer)).map(part => part.type === "fraction" ? fraction : part.value).join("");
}

// The legacy planned amount is informational; the current calculation has no such field.
export function formatLegacyPrepayment(order: Pick<ListOrdersDto, "prepaymentAmount"> & { product: Pick<ListOrdersDto["product"], "currency"> }) {
  const value = order.prepaymentAmount;
  const currency = order.product.currency;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || !currencies.has(currency)) return null;
  const raw = String(value);
  const scale = Math.max(new Intl.NumberFormat("ru-RU", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 0, raw.split(".")[1]?.length ?? 0);
  const normalized = decimal(raw, scale);
  if (normalized === null || scale > 20) return null;
  return formatDecimal(normalized, new Intl.NumberFormat("ru-RU", { style: "currency", currency, minimumFractionDigits: scale, maximumFractionDigits: scale }));
}

export function orderMoneyUnits(value: unknown, calculation: Terms["calculation"]) {
  if (!calculation || !validMoneyFormat(calculation)) return null;
  const amount = decimal(value, calculation.scale);
  return amount === null ? null : BigInt(amount.replace(".", ""));
}

export function getOrderPromotion({ promotion, calculation }: Pick<ListOrdersDto, "promotion" | "calculation">) {
  if (!promotion || typeof promotion.code !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(promotion.code)) return null;
  const code = promotion.code;
  const unavailable = { code, originalLabel: null, discountLabel: null };
  if (!calculation || !validMoneyFormat(calculation)) return unavailable;

  const original = decimal(promotion.originalGoodsAmount, calculation.scale);
  const discount = decimal(promotion.discountAmount, calculation.scale);
  const goods = orderMoneyUnits(calculation.goodsAmount, calculation);
  if (original === null || discount === null || goods === null ||
      BigInt(original.replace(".", "")) - BigInt(discount.replace(".", "")) !== goods) return unavailable;

  const formatter = moneyFormatter(calculation);
  return {
    code,
    originalLabel: formatDecimal(original, formatter),
    discountLabel: formatDecimal(discount, formatter),
  };
}

// Признак предусмотренной предоплаты нужен для этапов, а не для вычисления суммы.
export function hasOrderPrepayment(order: Pick<ListOrdersDto, "prepaymentAmount">) {
  return (order.prepaymentAmount ?? 0) > 0;
}

export function getOrderPaymentBreakdown({ calculation, termsVersion }: Terms) {
  const amounts = { ...emptyAmounts };
  const version = typeof termsVersion === "number" && Number.isSafeInteger(termsVersion) && termsVersion >= 0 ? termsVersion : null;
  let message: string | null = null;
  let formatter: Intl.NumberFormat | undefined;
  if (calculation == null) message = "Актуальный расчёт не получен";
  else if (calculation.known === false) message = "Для оплаты нужна сверка администратором";
  else if (!calculation.currency || !validMoneyFormat(calculation)) {
    message = "Некорректный формат расчёта";
  } else {
    formatter = moneyFormatter(calculation);
    for (const field of fields) {
      amounts[field] = decimal(calculation[field], calculation.scale);
      if (calculation[field] !== null && amounts[field] === null) message = "Некорректный формат расчёта";
    }
    if (amounts.deliveryAmount === null && amounts.totalAmount !== null) {
      message = "Несогласованные суммы расчёта";
      amounts.totalAmount = null;
    }
    if (!message && (amounts.totalAmount !== null) !== (amounts.goodsAmount !== null && amounts.deliveryAmount !== null)) {
      message = "Несогласованные суммы расчёта. Обновите расчёт.";
    }
    if (!message && amounts.totalAmount !== null && amounts.confirmedPaidAmount !== null && amounts.remainingAmount === null) {
      message = "Несогласованные суммы оплаты. Обновите расчёт.";
    }
    if ((amounts.totalAmount === null || amounts.confirmedPaidAmount === null) && amounts.remainingAmount !== null) {
      message = "Несогласованные суммы расчёта";
      amounts.remainingAmount = null;
    }
    if (amounts.totalAmount !== null) {
      // Все строки уже приведены к одному scale. Сравниваем целые минимальные единицы.
      const minorUnits = (amount: string) => BigInt(amount.replace(".", ""));
      const total = minorUnits(amounts.totalAmount);
      if (amounts.goodsAmount !== null && amounts.deliveryAmount !== null &&
          minorUnits(amounts.goodsAmount) + minorUnits(amounts.deliveryAmount) !== total) {
        message = "Несогласованные суммы расчёта. Обновите расчёт.";
      }
      const paid = amounts.confirmedPaidAmount === null ? null : minorUnits(amounts.confirmedPaidAmount);
      const remaining = amounts.remainingAmount === null ? null : minorUnits(amounts.remainingAmount);
      if ((paid !== null && paid > total) ||
          (remaining !== null && paid !== null && paid + remaining > total)) {
        message = "Сумма оплаты превышает итог заказа. Обновите расчёт.";
        amounts.remainingAmount = null;
      } else if (paid !== null && remaining !== null && paid + remaining !== total) {
        message = "Несогласованные суммы оплаты. Обновите расчёт.";
      }
    }
  }
  function format(field: keyof Amounts) {
    const value = amounts[field];
    if (value === null || !formatter) return null;
    return formatDecimal(value, formatter);
  }
  const prepaymentBlock = message ?? (version === null ? "Версия условий не получена" : null);
  const fullyCovered = prepaymentBlock === null && amounts.goodsAmount !== null &&
    amounts.deliveryAmount !== null && amounts.totalAmount !== null &&
    amounts.confirmedPaidAmount !== null && amounts.remainingAmount !== null &&
    !/[1-9]/.test(amounts.remainingAmount);
  const freeOrder = fullyCovered && !/[1-9]/.test(amounts.totalAmount!);
  const prepaymentSubmitBlock = prepaymentBlock ?? (fullyCovered ? "Доплата не требуется" : null);
  let paymentBlock = prepaymentBlock;
  if (!paymentBlock && amounts.remainingAmount === null) paymentBlock = "Остаток пока неизвестен";
  if (!paymentBlock && !/[1-9]/.test(amounts.remainingAmount ?? "")) paymentBlock = "Доплата не требуется";
  const delivery = format("deliveryAmount");
  const deliveryLabel = delivery === null
    ? (calculation?.deliveryAmount === null ? "Стоимость доставки уточнит продавец" : "Нет данных")
    : /[1-9]/.test(amounts.deliveryAmount ?? "") ? delivery : "Бесплатно";
  return {
    format, amounts, message, prepaymentBlock, prepaymentSubmitBlock, paymentBlock, deliveryLabel, fullyCovered, freeOrder,
    legacy: calculation == null,
    showAmounts: calculation?.known === true,
    totalLabel: format("totalAmount") ?? message ?? "Пока неизвестно",
    fingerprint: JSON.stringify([version, calculation?.currency, calculation?.scale, ...fields.map(field => amounts[field]), message]),
  };
}
export type OrderPaymentBreakdown = ReturnType<typeof getOrderPaymentBreakdown>;
