"use client";

import { useImageSource } from "@/shared/lib/image";
import {
  Alert, Box, Button, Checkbox, Chip, FormControlLabel, IconButton,
  Stack, Typography, useTheme, alpha, Skeleton,
} from "@mui/material";
import Image from "next/image";
import Link from "next/link";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import { useEffect, useState } from "react";
import { ProductBasket } from "../model/types";
import { getImageUrl } from "@/shared/lib";
import { QuantityCounter } from "@/shared/ui/quantity-counter";
import { ApiImageWithFallback, ImageFallback } from "@/shared/ui/image-fallback";

export type CheckoutAmountState = "loading" | "needsApply" | "error" | "waiting";

interface CheckoutCartItemCardProps {
  amounts?: { amount: string; original: string; discount?: string };
  amountState: CheckoutAmountState;
  item: ProductBasket;
  isSelected: boolean;
  onSelectChange: (id: number, selected: boolean) => void;
  quantity: number;
  onQuantityIncrement: () => void;
  onQuantityDecrement: () => void;
  onQuantitySet?: (quantity: number) => void;
  onRemove: (id: number) => void;
  isRemoving?: boolean;
  maxQuantity?: number;
}

export const CheckoutCartItemCard = ({
  amounts,
  amountState,
  item, isSelected, onSelectChange, quantity, onQuantityIncrement,
  onQuantityDecrement, onQuantitySet, onRemove, isRemoving = false,
  maxQuantity,
}: CheckoutCartItemCardProps) => {
  const [isImageLoaded, setIsImageLoaded] = useState(false);
  const [hasImageError, setHasImageError] = useState(false);
  const theme = useTheme();

  // Деструктурируем product из ProductBasket
  const { product } = item;
  const { id, name, categories, image } = product;
  const isPreorder = product.availability === "PREORDER";
  const hasPrepayment = product.prepaymentAmount > 0;
  const isStockInsufficient = item.enoughStock === false;
  const productImage = image?.[0] ?? null;
  const { src: productImageSrc, unoptimized, isLoading: isImageLoading } = useImageSource(getImageUrl(productImage, "thumbnail"));
  const imageSrc = productImageSrc && !hasImageError ? productImageSrc : null;
  const availableCount = item.availableCount;

  useEffect(() => {
    setIsImageLoaded(false);
    setHasImageError(false);
  }, [productImageSrc]);

  const handleCheckboxChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    onSelectChange(id, event.target.checked);
  };

  const handleRemove = () => onRemove(id);
  const categoryName = categories?.[0]?.name;

  return (
    <Box
      data-testid={`checkout-cart-item-${id}`}
      data-stock-status={isStockInsufficient ? "insufficient" : "enough"}
      aria-busy={isRemoving}
      sx={{
        display: "grid",
        gridTemplateColumns: { xs: "80px minmax(0, 1fr)", sm: "100px minmax(0, 1fr)" },
        gap: 1.5,
        pt: 1,
        pb: 2.5,
        borderBottom: "1px solid",
        borderColor: "divider",
        opacity: isRemoving ? 0.5 : 1,
        pointerEvents: isRemoving ? "none" : "auto",
        transition: "opacity 0.2s ease-in-out",
        "& a:focus-visible": {
          outline: `2px solid ${theme.palette.primary.main}`,
          outlineOffset: 3,
          borderRadius: 1,
        },
      }}
    >
      <Stack direction="row" alignItems="center" gap={1} sx={{ gridColumn: "1 / -1" }}>
        {/* Checkbox */}
        <FormControlLabel
          sx={{ m: 0, minWidth: 0, "& .MuiFormControlLabel-label": { fontSize: "0.75rem" } }}
          label={isSelected ? "В заказе" : "Выбрать"}
          control={
            <Checkbox
              checked={isSelected}
              onChange={handleCheckboxChange}
              disabled={isRemoving}
              inputProps={{ "aria-label": `Выбрать товар ${name}` }}
              sx={{
                color: "text.secondary",
                "&.Mui-checked": { color: "success.main" },
                "&.Mui-focusVisible": { outline: "2px solid", outlineColor: "primary.main" },
              }}
            />
          }
        />
        {isPreorder && (
          <Chip
            data-testid={`checkout-preorder-badge-${id}`}
            label="Предзаказ"
            color="preorder"
            size="small"
            sx={{ fontWeight: 600, fontSize: "0.6875rem" }}
          />
        )}
        {/* Delete button */}
        <IconButton
          onClick={handleRemove}
          disabled={isRemoving}
          aria-label={`Удалить товар ${name} из корзины`}
          size="small"
          sx={{
            ml: "auto", flexShrink: 0, color: "text.secondary",
            "&:hover": {
              color: "error.main",
              backgroundColor: alpha(theme.palette.error.main, 0.08),
            },
          }}
        >
          <DeleteOutlineIcon fontSize="small" />
        </IconButton>
      </Stack>

      {/* Product Image */}
      <Link href={`/catalog/${id}/detail`} style={{ textDecoration: "none", alignSelf: "start" }}>
        <Box
          sx={{
            position: "relative",
            width: { xs: 80, sm: 100 },
            height: { xs: 80, sm: 100 },
            borderRadius: 2,
            overflow: "hidden",
            backgroundColor: alpha(theme.palette.grey[200], 0.5),
            "&:hover": { opacity: 0.85 },
          }}
        >
          {unoptimized ? (
            <ApiImageWithFallback src={productImageSrc} loading={isImageLoading} alt={name}
              sizes="(max-width: 599px) 80px, 100px" compact fallbackLabel="Нет фото" />
          ) : imageSrc ? (
            <>
              {!isImageLoaded && (
                <Skeleton
                  variant="rectangular" width="100%" height="100%" animation="wave"
                  sx={{ position: "absolute", top: 0, left: 0 }}
                />
              )}
              <Image
                src={imageSrc} unoptimized={unoptimized}
                alt={name}
                fill
                sizes="(max-width: 599px) 80px, 100px"
                style={{
                  objectFit: "cover", opacity: isImageLoaded ? 1 : 0,
                  transition: "opacity 0.3s ease",
                }}
                onLoad={() => setIsImageLoaded(true)}
                onError={() => setHasImageError(true)}
              />
            </>
          ) : (
            <ImageFallback compact label="Нет фото" loading={isImageLoading} />
          )}
        </Box>
      </Link>

      {/* Product Info */}
      <Box sx={{ minWidth: 0, overflowWrap: "anywhere" }}>
        {categoryName && (
          <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 0.5 }}>
            {categoryName}
          </Typography>
        )}
        <Link href={`/catalog/${id}/detail`} style={{ textDecoration: "none", color: "inherit" }}>
          <Typography
            variant="body1" fontWeight={600}
            sx={{
              fontSize: { xs: "0.875rem", sm: "1rem" }, lineHeight: 1.5,
              display: "-webkit-box", WebkitLineClamp: 3,
              WebkitBoxOrient: "vertical", overflow: "hidden",
              "&:hover": { color: "primary.main" },
            }}
          >
            {name}
          </Typography>
        </Link>
        <Typography
          data-testid={`checkout-stock-availability-${id}`}
          variant="caption"
          color={isStockInsufficient ? "error.main" : "text.secondary"}
          sx={{ display: "block", mt: 0.75 }}
        >
          {availableCount === null ? "Количество не ограничено" : `Доступно: ${availableCount} шт.`}
        </Typography>
      </Box>

      {/* Price and Quantity */}
      <Box sx={{ gridColumn: "1 / -1", display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", alignItems: "start", gap: 1 }}>
        <Box sx={{ minWidth: 0, minHeight: { xs: 88, sm: 64 }, overflowWrap: "anywhere" }}
          data-testid={amounts && hasPrepayment ? `checkout-preorder-total-${id}` : undefined}>
          {isSelected && amounts ? <>
            <Typography variant="h6" component="p" fontWeight={700} sx={{ fontSize: { xs: "1.125rem", sm: "1.25rem" } }}>
              {amounts.amount}
            </Typography>
            {amounts.discount && <Typography variant="caption" color="text.secondary">
              <Box component="s">{amounts.original}</Box> · Скидка {amounts.discount}
            </Typography>}
          </> : isSelected && amountState === "loading" ? (
            <Skeleton variant="text" width="85%" height={32} aria-label="Расчёт стоимости товара" />
          ) : <Typography variant="caption" color="text.secondary">
            {!isSelected ? "Исключён из заказа" : amountState === "needsApply" ? "Примените или уберите промокод"
              : amountState === "error" ? "Расчёт недоступен" : "Ожидаем расчёт"}
          </Typography>}
        </Box>
        <QuantityCounter
          value={quantity}
          onIncrement={onQuantityIncrement}
          onDecrement={onQuantityDecrement}
          disabled={isRemoving}
          min={1}
          max={maxQuantity ?? (isStockInsufficient ? quantity : undefined)}
          size="small"
          itemName={name}
        />
      </Box>

      {hasPrepayment && (
        <Stack
          data-testid={`checkout-preorder-finance-${id}`}
          spacing={0.75}
          sx={{ gridColumn: "1 / -1", p: 1.5, bgcolor: "action.hover", borderRadius: 1.5 }}
        >
          <Typography variant="caption" color="text.secondary">
            Размер предоплаты и остаток к оплате будут указаны в заказе.
          </Typography>
        </Stack>
      )}

      {isStockInsufficient && (
        <Alert severity="warning" sx={{ gridColumn: "1 / -1", "& .MuiAlert-message": { minWidth: 0, width: "100%" } }}>
          <Typography data-testid={`checkout-stock-error-${id}`} variant="body2" sx={{ overflowWrap: "anywhere" }}>
            {availableCount === null
              ? "Недостаточно товара для выбранного количества"
              : `Недостаточно товара: в корзине ${quantity} шт., доступно ${availableCount} шт.`}
          </Typography>
          {availableCount !== null && availableCount > 0 && availableCount < quantity && onQuantitySet ? (
            <Button color="inherit" size="small" disabled={isRemoving} onClick={() => onQuantitySet(availableCount)} sx={{ mt: 0.5 }}>
              Оставить {availableCount} шт.
            </Button>
          ) : availableCount === 0 && isSelected ? (
            <Button color="inherit" size="small" disabled={isRemoving} onClick={() => onSelectChange(id, false)} sx={{ mt: 0.5 }}>
              Исключить из заказа
            </Button>
          ) : null}
        </Alert>
      )}
    </Box>
  );
};
