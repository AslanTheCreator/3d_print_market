import type { ListOrdersModel } from "../model/types";
import type { OrderCaseDetail } from "../model/orderCase";
import type { OrderTermsEvent } from "./orderTermsHistory";

export const uniqueOrderImageIds = (ids: readonly unknown[]) =>
  [...new Set(ids.filter((id): id is number => typeof id === "number" && Number.isSafeInteger(id) && id > 0))];

// ImageResponse не содержит ID: известный чек читается отдельным запросом одного ID.
export function getOrderCaseImageGroups(order: Pick<ListOrdersModel, "images" | "paymentProofImageId">, cases: readonly OrderCaseDetail[], events: readonly OrderTermsEvent[] = []) {
  const paymentEvents = events.filter(event => event.kind !== "DELIVERY_CHANGED");
  // Назначение файла подтверждается идентичностью платёжного события.
  // Повтор одной ссылки не определяет результат проверки, но сохраняет сам чек.
  const identified = paymentEvents.filter(event => event.id !== undefined && event.expectedVersion !== undefined &&
    event.imageId !== undefined && events.every(other =>
      (other.id !== event.id && other.expectedVersion !== event.expectedVersion) ||
      (other.kind !== "DELIVERY_CHANGED" && other.imageId === event.imageId)));
  const proofIds = uniqueOrderImageIds([order.paymentProofImageId, ...cases.map(detail => detail.paymentProofImageId), ...identified.map(event => event.imageId)]);
  const eventIds = events.map(event => event.id);
  const versions = events.map(event => event.expectedVersion);
  const proofEvents = identified.filter(event => !event.incomplete && !!event.actor &&
    eventIds.filter(id => id === event.id).length === 1 &&
    versions.filter(version => version === event.expectedVersion).length === 1).sort((a, b) => a.id! - b.id!);
  return {
    proofIds,
    proofEvents,
    orderImageIds: uniqueOrderImageIds([...(order.images ?? []), ...cases.flatMap(detail => detail.orderImages ?? [])]).filter(id => !proofIds.includes(id)),
    cases: cases.map(detail => ({
      imageIds: uniqueOrderImageIds(detail.caseImages ?? []).filter(id => !proofIds.includes(id)),
      proofIds: uniqueOrderImageIds([detail.paymentProofImageId, ...(detail.caseImages ?? []).filter(id => proofIds.includes(id))]),
    })),
  };
}
