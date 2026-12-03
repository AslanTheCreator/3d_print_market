import { exactInteger } from "../lib/exactInteger";
import type { OrderCaseDetail, OrderCaseSummary } from "../model/orderCase";
import { orderTextResponse } from "./orderTextResponse";

const invalid = Symbol("invalid case identity");
const identifiers = new Set(["id", "caseId", "orderId", "buyerId", "sellerId", "openedBy", "resolvedBy", "productId", "version", "paymentProofImageId"]);

function decode(raw: unknown): unknown {
  if (typeof raw !== "string") throw new Error("Некорректный ответ API обращений");
  return JSON.parse(raw, function (key, value: unknown, context?: { source?: string }) {
    if (value === null) return null;
    if (identifiers.has(key) || (Array.isArray(this) && typeof value === "number")) {
      return exactInteger(value, context?.source, key === "version" ? 0 : 1) ?? invalid;
    }
    if (key === "caseImages" || key === "orderImages") {
      return Array.isArray(value) && value.every(id => typeof id === "number") ? value : invalid;
    }
    if (value && typeof value === "object" && !Array.isArray(value) && Object.values(value).includes(invalid)) return invalid;
    return value;
  });
}

export function decodeCaseList<T extends OrderCaseSummary | OrderCaseDetail>(raw: unknown): T[] {
  const rows = decode(raw);
  if (!Array.isArray(rows)) throw new Error("Некорректный ответ списка обращений");
  // Пустая запись сохраняет неполноту страницы и не позволяет использовать её для записи.
  return rows.map(row => row && typeof row === "object" && !Array.isArray(row) ? row : {});
}

export function decodeAdminCase(raw: unknown, caseId: number): OrderCaseDetail {
  const detail = decode(raw) as OrderCaseDetail | null;
  if (detail?.orderCase?.id !== caseId) throw new Error("Ответ относится к другому обращению или не содержит его ID");
  // decode уже проверил тип, диапазон и исходную лексему каждого непустого ID и версии.
  if (detail.orderCase.orderId == null || detail.orderCase.version == null) {
    throw new Error("В деталях обращения отсутствует ID заказа или версия");
  }
  const kind = detail.orderCase.kind;
  if (kind != null && (typeof kind !== "string" || !kind.trim())) throw new Error("Некорректный вид обращения");
  return detail;
}

export const caseWriteConfig = { ...orderTextResponse, replayAfterRefresh: false };

export class InvalidCaseReceipt extends Error {
  constructor() { super("Ответ записи не подтверждает ID обращения. Требуется сверка."); }
}

export function readCaseReceipt(response: { data: unknown; status: number }, expectedId?: number): number {
  const token = typeof response.data === "string" ? /^[ \t\r\n]*([1-9]\d*)[ \t\r\n]*$/.exec(response.data)?.[1] : undefined;
  const id = exactInteger(Number(token), token, 1);
  if (response.status !== 200 || id === undefined || (expectedId !== undefined && id !== expectedId)) throw new InvalidCaseReceipt();
  return id;
}
