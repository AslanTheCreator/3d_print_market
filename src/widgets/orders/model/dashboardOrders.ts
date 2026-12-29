import {
  ORDER_ASSEMBLING_STATUSES,
  ORDER_COMPLETED_STATUSES,
  ORDER_CANCELLED_STATUSES,
  ORDER_DISPUTED_STATUSES,
  ORDER_NEW_STATUSES,
  ORDER_PAYMENT_STATUSES,
  ORDER_PROCESSING_STATUSES,
  ORDER_SHIPPING_STATUSES,
  getOrderPaymentBreakdown,
  hasOrderPrepayment,
  getOrderStatusActionHint,
  isActiveOrderStatus,
  orderNeedsAttention,
  type ListOrdersModel,
  type OrderStatus,
} from "@/entities/order";
import { parseOrderDateTimestamp } from "./orderDate";

export type OrdersUserRole = "seller" | "customer";

export type OrdersFilterId =
  | "all"
  | "attention"
  | "active"
  | "confirmation"
  | "new"
  | "payment"
  | "paymentApproval"
  | "processing"
  | "assembling"
  | "shipping"
  | "completed"
  | "cancelled"
  | "disputed";

export type OrdersSortId = "attention" | "newest" | "oldest";

export interface OrdersFilterOption {
  id: OrdersFilterId;
  label: string;
}

export interface OrderListSignal {
  openCase: boolean;
  recovery: boolean;
  pending: boolean;
  blocked: boolean;
  reviewAvailable: boolean;
  operation: boolean;
  caseAction: boolean;
}

export type OrderListSignals = Readonly<Record<number, OrderListSignal>>;
export const ORDERS_PAGE_SIZE = 20;

export const MAIN_ORDERS_FILTERS: readonly OrdersFilterOption[] = [
  { id: "all", label: "Все" },
  { id: "attention", label: "Требуют действия" },
  { id: "active", label: "Активные" },
  { id: "completed", label: "Завершённые" },
  { id: "cancelled", label: "Отменённые" },
  { id: "disputed", label: "Спорные" },
];

const SELLER_FILTERS: readonly OrdersFilterOption[] = [
  ...MAIN_ORDERS_FILTERS,
  { id: "confirmation", label: "Нужно подтвердить" },
  { id: "new", label: "Новые" },
  { id: "payment", label: "Ожидают оплату" },
  { id: "paymentApproval", label: "На проверке оплаты" },
  { id: "assembling", label: "Собрать" },
  { id: "shipping", label: "В пути" },
];

const CUSTOMER_FILTERS: readonly OrdersFilterOption[] = [
  ...MAIN_ORDERS_FILTERS,
  { id: "payment", label: "К оплате" },
  { id: "processing", label: "В обработке" },
  { id: "shipping", label: "В пути" },
];

const SELLER_FILTER_STATUSES: Record<
  OrdersFilterId,
  readonly OrderStatus[] | undefined
> = {
  all: undefined,
  attention: undefined,
  active: undefined,
  confirmation: ["BOOKED", "AWAITING_PREPAYMENT_APPROVAL", "AWAITING_PAYMENT_APPROVAL"],
  new: ORDER_NEW_STATUSES,
  payment: ORDER_PAYMENT_STATUSES,
  paymentApproval: ["AWAITING_PAYMENT_APPROVAL"],
  processing: ORDER_PROCESSING_STATUSES,
  assembling: ORDER_ASSEMBLING_STATUSES,
  shipping: ORDER_SHIPPING_STATUSES,
  completed: ORDER_COMPLETED_STATUSES,
  cancelled: ORDER_CANCELLED_STATUSES,
  disputed: ORDER_DISPUTED_STATUSES,
};

const CUSTOMER_FILTER_STATUSES: Record<
  OrdersFilterId,
  readonly OrderStatus[] | undefined
> = {
  all: undefined,
  attention: undefined,
  active: undefined,
  confirmation: ["BOOKED", "AWAITING_PREPAYMENT_APPROVAL", "AWAITING_PAYMENT_APPROVAL"],
  new: ORDER_NEW_STATUSES,
  payment: ORDER_PAYMENT_STATUSES,
  paymentApproval: ["AWAITING_PAYMENT_APPROVAL"],
  processing: ORDER_PROCESSING_STATUSES,
  assembling: ORDER_ASSEMBLING_STATUSES,
  shipping: ORDER_SHIPPING_STATUSES,
  completed: ORDER_COMPLETED_STATUSES,
  cancelled: ORDER_CANCELLED_STATUSES,
  disputed: ORDER_DISPUTED_STATUSES,
};

export const getOrdersTitle = (userRole: OrdersUserRole) =>
  userRole === "seller" ? "Продажи" : "Покупки";

const dateTimeFormatter = new Intl.DateTimeFormat("ru-RU", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

export function getOrderActionHint(order: ListOrdersModel, role: OrdersUserRole) {
  const calculation = getOrderPaymentBreakdown(order);
  if (calculation.fullyCovered && ["AWAITING_PAYMENT", "AWAITING_PREPAYMENT"].includes(order.actualStatus)) return "Доплата не требуется. Обновите заказ.";
  if (calculation.fullyCovered && order.actualStatus === "BOOKED" && role === "seller") return "Подтвердите заказ для перехода к сборке";
  if (role === "customer" && order.actualStatus === "AWAITING_PAYMENT" && calculation.paymentBlock) return calculation.paymentBlock;
  const prepaymentAction = role === "customer" ? "AWAITING_PREPAYMENT" : "AWAITING_PREPAYMENT_APPROVAL";
  if (order.actualStatus === prepaymentAction && calculation.prepaymentBlock) return calculation.prepaymentBlock;
  if (role === "customer" && (order.actualStatus === "AWAITING_PAYMENT" || order.actualStatus === "AWAITING_PREPAYMENT")) return "Проверьте условия и подтверждение оплаты";
  return getOrderStatusActionHint(order.actualStatus, role, hasOrderPrepayment(order));
}

export const formatOrderDate = (date: string) => {
  const timestamp = parseOrderDateTimestamp(date);

  if (timestamp === null) {
    return "Дата неизвестна";
  }

  return dateTimeFormatter.format(new Date(timestamp));
};

export const getOrderPeerLabel = (userRole: OrdersUserRole) =>
  userRole === "seller" ? "Покупатель" : "Продавец";

export const getOrdersFilters = (userRole: OrdersUserRole) =>
  userRole === "seller" ? SELLER_FILTERS : CUSTOMER_FILTERS;


export const filterOrdersByStatus = (
  orders: readonly ListOrdersModel[],
  filterId: OrdersFilterId,
  userRole: OrdersUserRole,
  signals?: OrderListSignals,
) => {
  if (filterId === "attention") return orders.filter(order => needsListAction(order, userRole, signals?.[order.orderId]));
  if (filterId === "active") return orders.filter(order => isActiveOrderStatus(order.actualStatus));
  if (filterId === "disputed") return orders.filter(order => ORDER_DISPUTED_STATUSES.includes(order.actualStatus) || signals?.[order.orderId]?.openCase);
  const statuses =
    userRole === "seller"
      ? SELLER_FILTER_STATUSES[filterId]
      : CUSTOMER_FILTER_STATUSES[filterId];

  if (!statuses) {
    return [...orders];
  }

  return orders.filter((order) => statuses.includes(order.actualStatus));
};

export const sortOrders = (
  orders: readonly ListOrdersModel[],
  sortId: OrdersSortId,
  userRole: OrdersUserRole,
  signals?: OrderListSignals,
) => {
  const priorities = sortId === "attention" ? new Map(orders.map(order => [order.orderId,
    needsListAction(order, userRole, signals?.[order.orderId]) ? 0 : signals?.[order.orderId]?.openCase ? 1 : isActiveOrderStatus(order.actualStatus) ? 2 : 3])) : undefined;
  const dates = new Map(orders.map(order => [order.orderId, parseOrderDateTimestamp(order.createdAt)]));
  return [...orders].sort((first, second) => {
    if (priorities) {
      const difference = priorities.get(first.orderId)! - priorities.get(second.orderId)!;
      if (difference) return difference;
    }

    const firstCreatedAt = dates.get(first.orderId) ?? null;
    const secondCreatedAt = dates.get(second.orderId) ?? null;

    if (firstCreatedAt === null || secondCreatedAt === null) {
      if (firstCreatedAt === secondCreatedAt) {
        return first.orderId - second.orderId;
      }

      return firstCreatedAt === null ? 1 : -1;
    }

    if (sortId === "oldest") {
      return firstCreatedAt - secondCreatedAt || first.orderId - second.orderId;
    }

    return secondCreatedAt - firstCreatedAt || first.orderId - second.orderId;
  });
};

export const getOrdersFilterCount = (
  orders: readonly ListOrdersModel[],
  filterId: OrdersFilterId,
  userRole: OrdersUserRole,
  signals?: OrderListSignals,
) => filterOrdersByStatus(orders, filterId, userRole, signals).length;

export function needsListAction(order: ListOrdersModel, role: OrdersUserRole, signal?: OrderListSignal) {
  if (signal?.recovery) return true;
  if (signal?.caseAction && !signal.pending) return true;
  if (signal?.openCase || signal?.blocked || signal?.pending) return false;
  if (role === "customer" && signal?.reviewAvailable) return true;
  if (!orderNeedsAttention(order.actualStatus, role)) return false;
  // A list observation without a scope snapshot is only a status hint.
  if (!signal) return true;
  const calculation = getOrderPaymentBreakdown(order);
  if (role === "customer" && order.actualStatus === "AWAITING_PAYMENT") return calculation.fullyCovered || !calculation.paymentBlock;
  if (role === "customer" && order.actualStatus === "AWAITING_PREPAYMENT") return calculation.fullyCovered || !calculation.prepaymentSubmitBlock;
  if (role === "seller" && (order.actualStatus === "AWAITING_PAYMENT_APPROVAL" || order.actualStatus === "AWAITING_PREPAYMENT_APPROVAL")) return !!order.calculation?.known;
  return true;
}

export function getOrdersPage(orders: readonly ListOrdersModel[], requestedPage: number) {
  const pageCount = Math.max(1, Math.ceil(orders.length / ORDERS_PAGE_SIZE));
  const page = Math.max(1, Math.min(requestedPage, pageCount));
  const start = (page - 1) * ORDERS_PAGE_SIZE;
  return { page, pageCount, orders: orders.slice(start, start + ORDERS_PAGE_SIZE) };
}
