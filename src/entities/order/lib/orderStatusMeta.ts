import type { ListOrdersDto, OrderStatus } from "../model/types";
import { getOrderPaymentBreakdown } from "./orderPaymentBreakdown";

export type OrderUserRole = "seller" | "customer";

export type OrderStatusChipColor =
  | "default"
  | "primary"
  | "secondary"
  | "error"
  | "info"
  | "success"
  | "warning";

export interface OrderProgressStep {
  key: OrderStatus;
  label: string;
  sellerAction?: boolean;
  customerAction?: boolean;
}

interface OrderStatusMeta {
  label: string;
  chipColor: OrderStatusChipColor;
  isActive: boolean;
}

const ORDER_STATUS_META: Record<OrderStatus, OrderStatusMeta> = {
  BOOKED: {
    label: "Забронирован",
    chipColor: "warning",
    isActive: true,
  },
  AWAITING_PREPAYMENT: {
    label: "Ожидает предоплату",
    chipColor: "info",
    isActive: true,
  },
  AWAITING_PREPAYMENT_APPROVAL: {
    label: "Ожидает подтверждение предоплаты",
    chipColor: "info",
    isActive: true,
  },
  AWAITING_PAYMENT: {
    label: "Ожидает оплату",
    chipColor: "info",
    isActive: true,
  },
  AWAITING_PAYMENT_APPROVAL: {
    label: "Ожидает подтверждения полной оплаты",
    chipColor: "info",
    isActive: true,
  },
  ASSEMBLING: {
    label: "Собирается",
    chipColor: "primary",
    isActive: true,
  },
  ON_THE_WAY: {
    label: "В пути",
    chipColor: "primary",
    isActive: true,
  },
  DISPUTED: {
    label: "На рассмотрении",
    chipColor: "error",
    isActive: false,
  },
  COMPLETED: {
    label: "Завершен",
    chipColor: "success",
    isActive: false,
  },
  CANCELLED: {
    label: "Отменён",
    chipColor: "default",
    isActive: false,
  },
  FAILED: {
    label: "Спор решён в пользу покупателя",
    chipColor: "error",
    isActive: false,
  },
};

export const SELLER_ORDER_ACTION_STATUSES: readonly OrderStatus[] = [
  "BOOKED",
  "AWAITING_PREPAYMENT_APPROVAL",
  "AWAITING_PAYMENT_APPROVAL",
  "ASSEMBLING",
];

export const CUSTOMER_ORDER_ACTION_STATUSES: readonly OrderStatus[] = [
  "AWAITING_PREPAYMENT",
  "AWAITING_PAYMENT",
  "ON_THE_WAY",
];

export const ORDER_NEW_STATUSES: readonly OrderStatus[] = ["BOOKED"];
export const ORDER_PAYMENT_STATUSES: readonly OrderStatus[] = [
  "AWAITING_PREPAYMENT",
  "AWAITING_PAYMENT",
];
export const ORDER_PROCESSING_STATUSES: readonly OrderStatus[] = [
  "BOOKED",
  "AWAITING_PREPAYMENT_APPROVAL",
  "AWAITING_PAYMENT_APPROVAL",
  "ASSEMBLING",
];
export const ORDER_ASSEMBLING_STATUSES: readonly OrderStatus[] = [
  "ASSEMBLING",
];
export const ORDER_SHIPPING_STATUSES: readonly OrderStatus[] = [
  "ON_THE_WAY",
];
export const ORDER_COMPLETED_STATUSES: readonly OrderStatus[] = [
  "COMPLETED",
];
export const ORDER_DISPUTED_STATUSES: readonly OrderStatus[] = [
  "DISPUTED",
  "FAILED",
];
export const ORDER_CANCELLED_STATUSES: readonly OrderStatus[] = ["CANCELLED"];

const CUSTOMER_STATUSES_WITH_TRACKING: readonly OrderStatus[] = [
  "ON_THE_WAY",
  "COMPLETED",
];

const SELLER_STATUSES_WITH_PAYMENT_PROOF: readonly OrderStatus[] = [
  "AWAITING_PREPAYMENT_APPROVAL",
  "AWAITING_PAYMENT",
  "AWAITING_PAYMENT_APPROVAL",
  "ASSEMBLING",
  "ON_THE_WAY",
  "COMPLETED",
  "DISPUTED",
];

const REGULAR_PROGRESS_STEPS: readonly OrderProgressStep[] = [
  { key: "BOOKED", label: "Забронирован", sellerAction: true },
  { key: "AWAITING_PAYMENT", label: "Оплата", customerAction: true },
  { key: "AWAITING_PAYMENT_APPROVAL", label: "Проверка оплаты", sellerAction: true },
  { key: "ASSEMBLING", label: "Сборка", sellerAction: true },
  { key: "ON_THE_WAY", label: "В пути", customerAction: true },
  { key: "COMPLETED", label: "Завершен" },
];

const PREPAYMENT_PROGRESS_STEPS: readonly OrderProgressStep[] = [
  { key: "BOOKED", label: "Забронирован", sellerAction: true },
  { key: "AWAITING_PREPAYMENT", label: "Предоплата", customerAction: true },
  {
    key: "AWAITING_PREPAYMENT_APPROVAL",
    label: "Подтверждение",
    sellerAction: true,
  },
  { key: "AWAITING_PAYMENT", label: "Оплата", customerAction: true },
  { key: "AWAITING_PAYMENT_APPROVAL", label: "Проверка оплаты", sellerAction: true },
  { key: "ASSEMBLING", label: "Сборка", sellerAction: true },
  { key: "ON_THE_WAY", label: "В пути", customerAction: true },
  { key: "COMPLETED", label: "Завершен" },
];

export const getOrderStatusMeta = (status: OrderStatus) => {
  return ORDER_STATUS_META[status];
};

export const orderNeedsAttention = (
  status: OrderStatus,
  userRole: OrderUserRole,
) => {
  return userRole === "seller"
    ? SELLER_ORDER_ACTION_STATUSES.includes(status)
    : CUSTOMER_ORDER_ACTION_STATUSES.includes(status);
};

export const isActiveOrderStatus = (status: OrderStatus) => {
  return ORDER_STATUS_META[status].isActive;
};

export const shouldShowPaymentProofForRole = (
  status: OrderStatus,
  userRole: OrderUserRole,
) => {
  return (
    userRole === "seller" &&
    SELLER_STATUSES_WITH_PAYMENT_PROOF.includes(status)
  );
};

export const shouldShowTrackingForRole = (
  status: OrderStatus,
  userRole: OrderUserRole,
) => {
  return (
    userRole === "customer" && CUSTOMER_STATUSES_WITH_TRACKING.includes(status)
  );
};

export const shouldShowOrderProgress = (
  status: OrderStatus,
  hasPrepayment: boolean,
) => {
  if (["CANCELLED", "FAILED", "DISPUTED"].includes(status)) return false;
  if (hasPrepayment) {
    return true;
  }

  return !["AWAITING_PREPAYMENT", "AWAITING_PREPAYMENT_APPROVAL"].includes(
    status,
  );
};

export const getOrderProgressSteps = (hasPrepayment: boolean,
  order?: Pick<ListOrdersDto, "actualStatus" | "calculation" | "termsVersion" | "histories">) => {
  const steps = hasPrepayment ? PREPAYMENT_PROGRESS_STEPS : REGULAR_PROGRESS_STEPS;
  if (!order || !["ASSEMBLING", "ON_THE_WAY", "COMPLETED"].includes(order.actualStatus)) return steps;
  const calculation = getOrderPaymentBreakdown(order);
  if (!calculation.fullyCovered) return steps;
  if (calculation.freeOrder) return steps.filter(step => !step.key.startsWith("AWAITING_"));
  const visited = new Set(order.histories?.map(event => event.status));
  return steps.filter(step => {
    if (step.key === "AWAITING_PREPAYMENT" || step.key === "AWAITING_PREPAYMENT_APPROVAL") return visited.has("AWAITING_PREPAYMENT_APPROVAL");
    if (step.key === "AWAITING_PAYMENT" || step.key === "AWAITING_PAYMENT_APPROVAL") return visited.has("AWAITING_PAYMENT_APPROVAL");
    return true;
  });
};

export const getOrderStatusActionHint = (
  status: OrderStatus,
  userRole: OrderUserRole,
  hasPrepayment = false,
) => {
  switch (status) {
    case "BOOKED":
      if (hasPrepayment) {
        return userRole === "seller"
          ? "Подтвердите заказ, чтобы покупатель смог перейти к предоплате"
          : "Ожидайте подтверждения заказа продавцом";
      }

      return userRole === "seller"
        ? "Подтвердите заказ, чтобы покупатель смог перейти к оплате"
        : "Ожидайте подтверждения заказа продавцом";
    case "AWAITING_PREPAYMENT":
      return userRole === "customer"
        ? "Подтвердите предоплату, чтобы продавец начал обработку"
        : "Ожидайте предоплату от покупателя";
    case "AWAITING_PREPAYMENT_APPROVAL":
      return userRole === "seller"
        ? "Проверьте и подтвердите предоплату, чтобы покупатель оплатил остаток"
        : "Ожидайте подтверждения предоплаты продавцом";
    case "AWAITING_PAYMENT":
      return userRole === "customer"
        ? "Предъявите чек полной оплаты для проверки продавцом"
        : "Ожидайте оплату от покупателя";
    case "AWAITING_PAYMENT_APPROVAL":
      return userRole === "customer"
        ? "Дождитесь проверки оплаты продавцом"
        : "Покупатель предъявил подтверждение полной оплаты";
    case "ASSEMBLING":
      return userRole === "seller"
        ? "Отправьте товар после завершения сборки"
        : "Продавец готовит заказ к отправке";
    case "ON_THE_WAY":
      return userRole === "customer"
        ? "Подтвердите получение после доставки заказа"
        : "Заказ в пути, ожидайте подтверждения получения";
    case "COMPLETED":
      return userRole === "customer"
        ? "Заказ завершён, при необходимости можно оставить отзыв"
        : "Заказ завершён";
    case "CANCELLED":
      return "Заказ отменён";
    case "FAILED":
      return "Спор решён в пользу покупателя";
    case "DISPUTED":
      return "Заказ на рассмотрении";
    default:
      return undefined;
  }
};

export const getCustomerOrderActionFlags = (status: OrderStatus) => {
  return {
    canPay: status === "AWAITING_PAYMENT",
    canPrePay: status === "AWAITING_PREPAYMENT",
    canConfirmReceipt: status === "ON_THE_WAY",
    canCancel: status === "BOOKED",
  };
};

export const getSellerOrderActionFlags = (status: OrderStatus) => {
  return {
    canConfirmOrder: status === "BOOKED",
    canConfirmPreOrder: status === "AWAITING_PREPAYMENT_APPROVAL",
    canShipOrder: status === "ASSEMBLING",
    canCancel: status === "BOOKED",
  };
};

// B4: административный CANCEL разрешён только для BOOKED -> CANCELLED.
export const getAdminOrderActionFlags = (status: OrderStatus) => ({
  canConfirmOrder: status === "BOOKED",
  canConfirmPreOrder: status === "AWAITING_PREPAYMENT_APPROVAL",
  canShipOrder: status === "ASSEMBLING",
  canCancel: status === "BOOKED",
});
