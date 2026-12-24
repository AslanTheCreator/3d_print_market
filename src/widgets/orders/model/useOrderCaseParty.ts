import type { ListOrdersModel, OrderCaseParty, OrderUserRole } from "@/entities/order";
import { useProfileUser } from "@/entities/user";
import { usePrivateScope } from "@/shared/lib/query";

export function useOrderCaseParty(order: ListOrdersModel | null, role: OrderUserRole): OrderCaseParty | undefined {
  const profile = useProfileUser();
  const scope = usePrivateScope();
  if (!order) return;
  return {
    orderId: order.orderId,
    buyerId: scope.isCurrent() && profile.isSuccess ? (role === "customer" ? profile.data?.id : order.userInfo.id) : undefined,
    sellerId: order.product.sellerId,
  };
}
