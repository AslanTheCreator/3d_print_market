import { isAxiosError } from "axios";
import { ApiError } from "@/shared/lib/errorHandler";

const promoMessages: Readonly<Record<string, string>> = {
  PROMO_CODE_INVALID: "Проверьте формат промокода.",
  PROMO_CODE_NOT_FOUND: "Промокод не найден.",
  PROMO_CODE_DISABLED: "Промокод отключён.",
  PROMO_CODE_EXPIRED: "Срок действия промокода истёк.",
  PROMO_CODE_NOT_APPLICABLE: "Среди выбранных товаров нет подходящих для промокода.",
  PROMO_CODE_MINIMUM_NOT_MET: "Стоимость подходящих товаров ниже минимальной.",
  PROMO_CODE_DISCOUNT_TOO_HIGH: "Измените состав покупки или уберите промокод.",
};

const expectedStatuses: Readonly<Record<string, number>> = {
  CHECKOUT_QUOTE_REQUIRED: 400,
  CHECKOUT_QUOTE_STALE: 409,
  CHECKOUT_REQUEST_KEY_REQUIRED: 400,
  CHECKOUT_REQUEST_KEY_CONFLICT: 409,
  COUNT_INVALID: 400,
  PRODUCT_NOT_FOUND: 404,
  PRODUCT_NOT_PURCHASABLE: 400,
  OUT_OF_STOCK: 400,
  NOT_ENOUGH_STOCK: 400,
  INVALID_ADDRESS: 400,
  INVALID_TRANSFER: 400,
  TRANSFER_NOT_FOUND: 404,
  OWN_PRODUCT_ORDER_FORBIDDEN: 400,
  OWN_PRODUCT_PURCHASE_FORBIDDEN: 400,
  ORDER_PAYMENT_INVALID: 400,
  PROMO_CODE_INVALID: 400,
  PROMO_CODE_NOT_FOUND: 404,
  PROMO_CODE_DISABLED: 400,
  PROMO_CODE_EXPIRED: 400,
  PROMO_CODE_NOT_APPLICABLE: 400,
  PROMO_CODE_MINIMUM_NOT_MET: 400,
  PROMO_CODE_DISCOUNT_TOO_HIGH: 400,
};

export function confirmedCheckoutError(error: unknown): error is ApiError & { code: string } {
  return error instanceof ApiError && typeof error.code === "string" &&
    error.statusCode !== undefined && expectedStatuses[error.code] === error.statusCode &&
    (!isAxiosError(error.originalError) || error.originalError.response?.status === error.statusCode);
}

export const isPromoError = (code: string) => Object.hasOwn(promoMessages, code);

export function checkoutErrorMessage(error: ApiError & { code: string }) {
  if (error.code === "PROMO_CODE_MINIMUM_NOT_MET") return error.message || promoMessages[error.code];
  if (error.code === "CHECKOUT_REQUEST_KEY_REQUIRED") {
    return "Сервер отклонил запрос без обязательного ключа оформления. Обновите страницу. Если ошибка повторится, сообщите о ней в поддержку.";
  }
  if (error.code === "PRODUCT_NOT_PURCHASABLE" || error.code === "PRODUCT_NOT_FOUND") {
    return "Этот товар сейчас недоступен для покупки.";
  }
  return isPromoError(error.code) ? promoMessages[error.code] : error.message;
}
