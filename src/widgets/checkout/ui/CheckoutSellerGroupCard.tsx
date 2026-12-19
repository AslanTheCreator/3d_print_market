"use client";

import { useCallback } from "react";
import { Box, Divider, Paper, Stack, Typography, alpha, useTheme } from "@mui/material";
import { StorefrontOutlined } from "@mui/icons-material";
import { useAuth } from "@/entities/session";
import {
  CheckoutCartItemCard,
  useCartQuantity,
  type ProductBasket,
  type CheckoutAmountState,
} from "@/entities/cart";
import type { Transfer } from "@/entities/transfer";
import { checkoutMinorUnits, formatCheckoutMoney, type CheckoutQuoteLine } from "@/entities/order";
import { useNotification } from "@/shared/ui/notification";
import type { SellerCheckoutGroup } from "../model/types";
import { SellerDeliverySelector } from "./SellerDeliverySelector";

interface CheckoutSellerGroupCardProps {
  quoteLines?: readonly CheckoutQuoteLine[];
  amountState: CheckoutAmountState;
  showSellerDelivery: boolean;
  group: SellerCheckoutGroup;
  selectedProductIds: Set<number>;
  onToggleProductSelection: (productId: number, selected: boolean) => void;
  onRemove: (productId: number) => void;
  removingItemIds: number[];
  onTransferSelect: (sellerId: number, transfer: Transfer) => void;
  onRetryDelivery: (sellerId: number) => void;
}

const CheckoutQuantityCartItem = ({
  item,
  line,
  amountState,
  isSelected,
  onSelectChange,
  onRemove,
  isRemoving,
}: {
  item: ProductBasket;
  line?: CheckoutQuoteLine;
  amountState: CheckoutAmountState;
  isSelected: boolean;
  onSelectChange: (id: number, selected: boolean) => void;
  onRemove: (id: number) => void;
  isRemoving: boolean;
}) => {
  const { isAuthenticated } = useAuth();
  const { showNotification } = useNotification();
  const handleSyncError = useCallback(() => {
    showNotification(
      "Не удалось сохранить количество. Восстановлено предыдущее значение",
      "error",
    );
  }, [showNotification]);
  const { quantity, handleIncrement, handleDecrement, handleSetQuantity, maxQuantity } =
    useCartQuantity(item.product.id, isAuthenticated, {
      maxQuantity: item.availableCount,
      onSyncError: handleSyncError,
    });

  const amounts = line ? {
    amount: formatCheckoutMoney(checkoutMinorUnits(line.goodsAmount)!, line.currency),
    original: formatCheckoutMoney(checkoutMinorUnits(line.originalGoodsAmount)!, line.currency),
    discount: checkoutMinorUnits(line.discountAmount) === BigInt(0) ? undefined :
      formatCheckoutMoney(checkoutMinorUnits(line.discountAmount)!, line.currency),
  } : undefined;
  return (
    <CheckoutCartItemCard
      amounts={amounts}
      amountState={amountState}
      item={item}
      isSelected={isSelected}
      onSelectChange={onSelectChange}
      quantity={quantity}
      onQuantityIncrement={handleIncrement}
      onQuantityDecrement={handleDecrement}
      onQuantitySet={handleSetQuantity}
      onRemove={onRemove}
      isRemoving={isRemoving}
      maxQuantity={maxQuantity ?? undefined}
    />
  );
};

export const CheckoutSellerGroupCard = ({
  quoteLines,
  amountState,
  showSellerDelivery,
  group,
  selectedProductIds,
  onToggleProductSelection,
  onRemove,
  removingItemIds,
  onTransferSelect,
  onRetryDelivery,
}: CheckoutSellerGroupCardProps) => {
  const theme = useTheme();
  const selectedItemsCount = group.items.filter((item) =>
    selectedProductIds.has(item.product.id),
  ).length;

  return (
    <Paper
      data-testid={`checkout-seller-${group.sellerId}`}
      variant="outlined"
      sx={{
        p: { xs: 1.5, sm: 2 },
        borderRadius: 2,
        borderColor: alpha(theme.palette.divider, 0.9),
      }}
    >
      <Stack
        direction="row"
        alignItems="center"
        justifyContent="space-between"
        gap={1}
        flexWrap="wrap"
        sx={{ pb: 1.5 }}
      >
        <Box sx={{ display: "flex", alignItems: "center", gap: 1, minWidth: 0 }}>
          <StorefrontOutlined color="primary" />
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="subtitle1" fontWeight={600} sx={{ overflowWrap: "anywhere" }}>
              {group.sellerLogin}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              Продавец
            </Typography>
          </Box>
        </Box>
        <Typography variant="caption" color="text.secondary" sx={{ flexShrink: 0 }}>
          Выбрано {selectedItemsCount} из {group.items.length}
        </Typography>
      </Stack>

      <Divider />

      <Box>
        {group.items.map((item) => (
          <CheckoutQuantityCartItem
            line={quoteLines?.find(line => line.productId === item.product.id)}
            amountState={amountState}
            key={item.product.id}
            item={item}
            isSelected={selectedProductIds.has(item.product.id)}
            onSelectChange={onToggleProductSelection}
            onRemove={onRemove}
            isRemoving={removingItemIds.includes(item.product.id)}
          />
        ))}
      </Box>

      {showSellerDelivery && <Box sx={{ pt: 2 }}>
        <SellerDeliverySelector
          group={group}
          onSelect={onTransferSelect}
          onRetry={onRetryDelivery}
        />
      </Box>}
    </Paper>
  );
};
