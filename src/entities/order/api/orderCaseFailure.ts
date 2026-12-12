import { isAxiosError } from "axios";
import { transformToApiError } from "@/shared/lib/errorHandler";
import type { OrderCaseKind } from "../model/orderCase";

type Operation = OrderCaseKind | "resolve" | "telegram" | "disputeEvidence";

export function caseRejectionCode(error: unknown, operation: Operation) {
  const api = transformToApiError(error);
  const source = api.originalError;
  if (!isAxiosError(source) || !source.response || source.response.status !== api.statusCode ||
      !api.code || source.response.data?.code !== api.code) return;
  const { code, statusCode } = api;
  if (statusCode === 401 && code === "TOKEN_INVALID_OR_EXPIRED" && source.config?.rejectedAfterRefresh) return code;
  if (operation === "disputeEvidence") {
    if ((statusCode === 409 && code === "ORDER_TERMS_STALE") || (statusCode === 400 && code === "ORDER_PAYMENT_INVALID") ||
        (statusCode === 404 && code === "IMAGE_NOT_FOUND")) return code;
    return;
  }
  if (statusCode === 403 && code === "ACCESS_DENIED") return code;
  if (statusCode === 400 && ["BAD_REQUEST", "INVALID_REQUEST", "ORDER_CASE_INVALID_TRANSITION"].includes(code)) return code;
  if (operation === "resolve" && statusCode === 400 && code === "ORDER_CASE_INVALID_OUTCOME") return code;
  if (statusCode !== 409) return;
  if (operation === "resolve" || operation === "telegram") return code === "ORDER_CASE_ALREADY_RESOLVED" ? code : undefined;
  if (code === "ORDER_CASE_ALREADY_OPEN" || (operation === "PAYMENT_APPEAL" && code === "PAYMENT_APPEAL_ALREADY_EXISTS")) return code;
}
