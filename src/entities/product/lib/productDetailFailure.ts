import { ApiError } from "@/shared/lib/errorHandler";
import { ProductNotFoundError } from "./ProductNotFoundError";

export type ProductDetailFailure =
  | "restricted"
  | "unauthorized"
  | "forbidden"
  | "notFound"
  | "network"
  | "unavailable";

export function getProductDetailFailure(error: unknown): ProductDetailFailure {
  if (error instanceof ProductNotFoundError) return "notFound";
  if (error instanceof ApiError) {
    if (error.statusCode === 403) {
      return error.code === "ADULT_CONTENT_RESTRICTED" ? "restricted" : "forbidden";
    }
    if (error.statusCode === 401) return "unauthorized";
    if (error.code === "NETWORK_ERROR" || error.code === "TIMEOUT" || error.code === "REFRESH_TIMEOUT") {
      return "network";
    }
  }
  return "unavailable";
}
