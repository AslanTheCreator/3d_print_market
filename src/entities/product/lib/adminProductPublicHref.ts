import { parsePositiveSafeInteger } from "@/shared/lib";
import type { AdminProductDto } from "../model/admin";

export function productPublicHref(product: AdminProductDto) {
  const id = parsePositiveSafeInteger(product.id);
  if (id === null) return undefined;
  if (product.availability === "GIVEAWAY") {
    return product.giveawayEnabled !== false && (product.status === "ACTIVE" || product.status === "AWAITING_GIVEAWAY") ? `/giveaways/${id}` : undefined;
  }
  return ["PURCHASABLE", "PREORDER", "EXTERNAL_PRODUCT"].includes(product.availability) && product.status === "ACTIVE"
    ? `/catalog/${id}/detail` : undefined;
}
