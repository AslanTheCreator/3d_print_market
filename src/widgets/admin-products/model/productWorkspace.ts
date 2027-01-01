import { isEqual } from "lodash";
import { productCurrencies, type AdminProductDto } from "@/entities/product";
import { formatDateTime, parsePositiveSafeInteger } from "@/shared/lib";

export const productStatuses = {
  ACTIVE: "Активные", AWAITING_GIVEAWAY: "Запланированные розыгрыши",
  BLOCKED: "Заблокированные", TIME_EXPIRED: "Истёкшие", DELETED: "Удалённые",
};

export function productPublicHref(product: AdminProductDto) {
  const id = parsePositiveSafeInteger(product.id);
  if (id === null) return undefined;
  if (product.availability === "GIVEAWAY") {
    return product.giveawayEnabled !== false && (product.status === "ACTIVE" || product.status === "AWAITING_GIVEAWAY") ? `/giveaways/${id}` : undefined;
  }
  return ["PURCHASABLE", "PREORDER", "EXTERNAL_PRODUCT"].includes(product.availability) && product.status === "ACTIVE"
    ? `/catalog/${id}/detail` : undefined;
}

export function productPrice(product: AdminProductDto) {
  if (product.availability === "GIVEAWAY") return "Розыгрыш";
  const { price, currency } = product;
  if (typeof price !== "number" || !Number.isFinite(price)) return "Не указана";
  if (!productCurrencies.some(item => item.code === currency)) return `${price}${currency ? ` ${currency}` : " (валюта не указана)"}`;
  const raw = String(price);
  const fraction = raw.split(".")[1]?.length ?? 0;
  const formatter = new Intl.NumberFormat("ru-RU", { style: "currency", currency });
  const scale = Math.max(formatter.resolvedOptions().maximumFractionDigits ?? 0, fraction);
  if (raw.includes("e") || scale > 20) return `${raw} ${currency}`;
  return new Intl.NumberFormat("ru-RU", { style: "currency", currency, minimumFractionDigits: scale, maximumFractionDigits: scale }).format(price);
}

export function productStock(product: AdminProductDto) {
  if (product.availability === "GIVEAWAY") return "—";
  if (product.count === null && ["EXTERNAL_PRODUCT", "PREORDER", "PURCHASABLE"].includes(product.availability)) return "Без ограничения";
  return typeof product.count === "number" && Number.isFinite(product.count) ? String(product.count) : "Не указан";
}

export function productCreated(value: string) {
  if (typeof value !== "string" || !value.trim()) return "Не указана";
  return formatDateTime(value).replace(/(\d{2}:\d{2}):\d{2}$/, "$1");
}

type ProductListRead = { data?: AdminProductDto[]; isSuccess: boolean };

// Build one owner-verified catalogue before applying any local filters.
export function collectAdminProducts(ids: number[], lists: ProductListRead[], agentsConfirmed: boolean) {
  const candidates = new Map<number, { product: AdminProductDto; listIndex: number; confirmed: boolean }>();
  const problemLists = new Set<number>();
  const conflictedIds = new Set<number>();
  lists.forEach((list, listIndex) => {
    for (const product of list.data ?? []) {
      if (product.participantId !== ids[listIndex] || !Number.isSafeInteger(product.id) || product.id <= 0) {
        problemLists.add(listIndex);
        continue;
      }
      const previous = candidates.get(product.id);
      if (conflictedIds.has(product.id)) {
        problemLists.add(listIndex);
      } else if (!previous) {
        candidates.set(product.id, { product, listIndex, confirmed: agentsConfirmed && list.isSuccess });
      } else if (!isEqual(previous.product, product)) {
        conflictedIds.add(product.id);
        problemLists.add(previous.listIndex);
        problemLists.add(listIndex);
        candidates.delete(product.id);
      } else if (agentsConfirmed && list.isSuccess) {
        previous.confirmed = true;
      }
    }
  });
  const retained = [...candidates.values()];
  return {
    products: retained.map(item => item.product),
    confirmed: new Set(retained.filter(item => item.confirmed).map(({ product }) => `${product.participantId}:${product.id}`)),
    problemLists,
    conflictedIds,
  };
}
