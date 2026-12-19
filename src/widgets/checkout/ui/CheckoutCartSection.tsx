"use client";

import { useCallback } from "react";
import { Box, Checkbox, Paper, Stack, Typography, alpha, useTheme } from "@mui/material";
import { useCartItemRemoval, type CheckoutAmountState } from "@/entities/cart";
import { useNotification } from "@/shared/ui/notification";
import type { Transfer } from "@/entities/transfer";
import type { CheckoutQuoteLine } from "@/entities/order";
import type { SellerCheckoutGroup } from "../model/types";
import { CheckoutSellerGroupCard } from "./CheckoutSellerGroupCard";

interface CheckoutCartSectionProps {
  quoteLines?: readonly CheckoutQuoteLine[];
  amountState: CheckoutAmountState;
  showSellerDelivery: boolean;
  sellerGroups: SellerCheckoutGroup[];
  selectedProductIds: Set<number>;
  isAllSelected: boolean;
  selectedCount: number;
  onToggleProductSelection: (productId: number, selected: boolean) => void;
  onToggleSelectAll: (selected: boolean) => void;
  onTransferSelect: (sellerId: number, transfer: Transfer) => void;
  onRetryDelivery: (sellerId: number) => void;
}

export const CheckoutCartSection = ({
  quoteLines,
  amountState,
  showSellerDelivery,
  sellerGroups,
  selectedProductIds,
  isAllSelected,
  selectedCount,
  onToggleProductSelection,
  onToggleSelectAll,
  onTransferSelect,
  onRetryDelivery,
}: CheckoutCartSectionProps) => {
  const theme = useTheme();
  const { showNotification } = useNotification();
  const { handleRemoveItem, removingItemIds } = useCartItemRemoval({
    onError: (error) => showNotification(`Не удалось удалить товар из корзины: ${error.message}`, "error"),
  });
  const totalItemsCount = sellerGroups.reduce(
    (total, group) => total + group.items.length,
    0,
  );

  const handleSelectAll = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      onToggleSelectAll(event.target.checked);
    },
    [onToggleSelectAll],
  );

  return (
    <Paper
      elevation={0}
      sx={{
        p: { xs: 0, md: 3 },
        borderRadius: 2,
        border: { xs: "none", md: `1px solid ${alpha(theme.palette.divider, 0.8)}` },
        backgroundColor: { xs: "transparent", md: theme.palette.background.paper },
      }}
    >
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          gap: 1,
          pb: 1,
          mb: 2,
          borderBottom: { xs: "none", md: `1px solid ${alpha(theme.palette.divider, 0.8)}` },
        }}
      >
        <Checkbox
          checked={isAllSelected}
          indeterminate={selectedCount > 0 && !isAllSelected}
          onChange={handleSelectAll}
          inputProps={{ "aria-label": "Выбрать все товары" }}
          sx={{
            p: 0,
            color: theme.palette.grey[400],
            "&.Mui-focusVisible": {
              outline: "2px solid",
              outlineColor: "primary.main",
            },
            "&.Mui-checked, &.MuiCheckbox-indeterminate": {
              color: theme.palette.success.main,
            },
          }}
        />
        <Box>
          <Typography variant="h6" fontWeight={600}>
            Товары и доставка
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Выбрано {selectedCount} из {totalItemsCount}
          </Typography>
        </Box>
      </Box>

      <Stack spacing={2}>
        {sellerGroups.map((group) => (
          <CheckoutSellerGroupCard
            quoteLines={quoteLines}
            amountState={amountState}
            showSellerDelivery={showSellerDelivery}
            key={group.sellerId}
            group={group}
            selectedProductIds={selectedProductIds}
            onToggleProductSelection={onToggleProductSelection}
            onRemove={handleRemoveItem}
            removingItemIds={removingItemIds}
            onTransferSelect={onTransferSelect}
            onRetryDelivery={onRetryDelivery}
          />
        ))}
      </Stack>
    </Paper>
  );
};
