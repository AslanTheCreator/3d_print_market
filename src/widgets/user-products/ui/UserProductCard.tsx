"use client";

import { useImageSource } from "@/shared/lib/image";
import React, { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import {
  Card,
  CardContent,
  Box,
  Button,
  Typography,
  Stack,
  useTheme,
  alpha,
  Chip,
  Tooltip,
  IconButton,
  Menu,
  MenuItem,
  ListItemIcon,
  ListItemText,
} from "@mui/material";
import {
  MoreVert,
  Edit,
  Delete,
  CalendarMonth,
  Info,
} from "@mui/icons-material";
import { Product } from "@/entities/product";
import { ExtendProductButton } from "./ExtendProductButton";
import {
  getExpirationStatus,
  formatExpirationDate,
  isEditableAvailability,
  ProductPriceDisplay,
  getProductPublicPath,
} from "@/entities/product";
import { getImageUrl } from "@/shared/lib";
import { ApiImageWithFallback, ImageFallback } from "@/shared/ui/image-fallback";

interface DeleteProductPayload {
  id: number;
  name: string;
}

interface UserProductCardProps extends Product {
  onDeleteClick?: (product: DeleteProductPayload) => void;
  imageMetadataLoading?: boolean;
}

export const UserProductCard: React.FC<UserProductCardProps> = ({
  id,
  name,
  price,
  currency,
  prepaymentAmount,
  categories,
  image,
  availability,
  count,
  expirationDate,
  sellerRating,
  totalReviews,
  onDeleteClick,
  imageMetadataLoading,
}) => {
  const [loadedSrc, setLoadedSrc] = useState<string>();
  const [failedSrc, setFailedSrc] = useState<string>();
  const [anchorEl, setAnchorEl] = useState<null | HTMLElement>(null);
  const theme = useTheme();

  const expirationStatus = getExpirationStatus(expirationDate);
  const expiredPublication = availability !== "GIVEAWAY" && expirationStatus.isExpired;
  const isExternallyManaged = !isEditableAvailability(availability);
  const productImage = image?.[0] ?? null;
  const { src: productImageSrc, unoptimized, isLoading } = useImageSource(getImageUrl(productImage, "medium"));
  const imageSrc = productImageSrc && failedSrc !== productImageSrc ? productImageSrc : null;
  const isImageLoaded = loadedSrc === imageSrc;

  const handleMenuOpen = (event: React.MouseEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setAnchorEl(event.currentTarget);
  };

  const handleMenuClose = () => {
    setAnchorEl(null);
  };

  const handleDeleteClick = () => {
    handleMenuClose();
    onDeleteClick?.({ id, name });
  };

  const getAvailabilityConfig = () => {
    switch (availability) {
      case "GIVEAWAY":
        return { color: "info", label: "Розыгрыш" } as const;
      case "PURCHASABLE":
        return {
          color: "success",
          label: "В наличии",
        } as const;
      case "PREORDER":
        return {
          color: "preorder",
          label: "Предзаказ",
        } as const;
      default:
        return {
          color: "info",
          label: "Внешний товар",
        } as const;
    }
  };

  const availabilityConfig = getAvailabilityConfig();

  return (
    <Card
      sx={{
        maxWidth: "100%",
        width: "100%",
        borderRadius: { xs: 1.5, sm: 2 },
        boxShadow: expiredPublication
          ? `0 0 0 2px ${theme.palette.error.main}`
          : "0 2px 8px rgba(0, 0, 0, 0.06)",
        overflow: "hidden",
        position: "relative",
        display: "flex",
        flexDirection: "column",
        height: "100%",
        transition: "transform 0.2s, box-shadow 0.2s",
        "&:hover": {
          transform: { sm: "translateY(-4px)" },
          boxShadow: {
            sm: expiredPublication
              ? `0 0 0 2px ${theme.palette.error.main}, 0 8px 16px rgba(0, 0, 0, 0.1)`
              : "0 8px 16px rgba(0, 0, 0, 0.1)",
          },
        },
        bgcolor: "background.paper",
        opacity: expiredPublication ? 0.7 : 1,
      }}
    >
      <Link
        href={getProductPublicPath(id, availability)}
        style={{
          textDecoration: "none",
          color: "inherit",
          display: "flex",
          flexDirection: "column",
          flexGrow: 1,
        }}
      >
        <Box
          sx={{
            position: "relative",
            width: "100%",
            aspectRatio: "1/1.2",
            overflow: "hidden",
            backgroundColor: alpha(theme.palette.primary.main, 0.05),
          }}
        >
          {unoptimized ? (
            <ApiImageWithFallback src={productImageSrc} loading={isLoading || !!imageMetadataLoading} alt={name}
              sizes="(max-width: 600px) 50vw, 33vw" />
          ) : imageSrc ? (
            <>
              {!isImageLoaded && (
                <ImageFallback loading sx={{ position: "absolute", inset: 0 }} />
              )}
              <Image
                key={imageSrc}
                alt={name}
                src={imageSrc} unoptimized={unoptimized}
                fill
                sizes="(max-width: 600px) 50vw, 33vw"
                loading="lazy"
                style={{
                  objectFit: "cover",
                  opacity: isImageLoaded ? 1 : 0,
                  transition: unoptimized ? undefined : "opacity 0.3s",
                }}
                onLoad={() => setLoadedSrc(imageSrc)}
                onError={() => setFailedSrc(imageSrc)}
              />
            </>
          ) : (
            <ImageFallback loading={isLoading || imageMetadataLoading} />
          )}

          <Stack
            direction="row"
            spacing={0.5}
            sx={{
              position: "absolute",
              top: 8,
              left: 8,
              zIndex: 2,
            }}
          >
            <Tooltip
              title={
                availability === "GIVEAWAY" ? "Розыгрыш управляется администратором" : isExternallyManaged
                  ? "Товар управляется внешним источником и доступен только для просмотра"
                  : ""
              }
              arrow
            >
              <Chip
                label={availabilityConfig.label}
                color={availabilityConfig.color}
                size="small"
                sx={{
                  fontSize: "0.625rem",
                  height: "20px",
                  fontWeight: 600,
                }}
              />
            </Tooltip>
          </Stack>
        </Box>

        <CardContent
          sx={{
            p: { xs: "8px", sm: "12px" },
            "&:last-child": { pb: { xs: 1.5, sm: 2 } },
            flexGrow: 1,
            display: "flex",
            gap: 1,
            flexDirection: "column",
            justifyContent: "space-between",
          }}
        >
          <Stack spacing={0.5}>
            {categories?.[0]?.name && (
              <Typography
                variant="caption"
                color="text.secondary"
                noWrap
                sx={{
                  textOverflow: "ellipsis",
                  overflow: "hidden",
                  whiteSpace: "nowrap",
                  fontSize: "0.625rem",
                  fontWeight: 500,
                }}
              >
                {categories[0].name}
              </Typography>
            )}

            <Typography
              fontSize="0.875rem"
              fontWeight={600}
              color="text.primary"
              noWrap
              sx={{ lineHeight: 1.3 }}
            >
              {name}
            </Typography>

            <ProductPriceDisplay
              price={price}
              currency={currency}
              prepaymentAmount={prepaymentAmount}
              availability={availability}
              rating={sellerRating}
              reviewCount={totalReviews}
            />

            {availability !== "GIVEAWAY" && <Chip
              label={count === null ? "Количество не ограничено" : count > 0 ? `${count} шт` : "Нет в наличии"}
              color={count === null || count > 0 ? "default" : "error"}
              size="small"
              sx={{
                height: 18,
                fontSize: "0.625rem",
                fontWeight: 600,
                width: "fit-content",
              }}
            />}

            {availability !== "GIVEAWAY" && <Tooltip
              title={`Истекает: ${formatExpirationDate(expirationDate)}`}
              arrow
            >
              <Stack direction="row" spacing={0.5} alignItems="center">
                <CalendarMonth sx={{ fontSize: 14, color: "text.secondary" }} />
                <Chip
                  label={expirationStatus.statusText}
                  size="small"
                  color={expirationStatus.statusColor}
                  icon={
                    expirationStatus.shouldShowWarning ? (
                      <Info sx={{ fontSize: 12 }} />
                    ) : undefined
                  }
                  sx={{
                    height: 20,
                    fontSize: "0.625rem",
                    fontWeight: 600,
                  }}
                />
              </Stack>
            </Tooltip>}
          </Stack>
        </CardContent>
      </Link>

      {expirationStatus.shouldShowExtendButton && !isExternallyManaged && (
        <Box sx={{ px: { xs: 1, sm: 1.5 }, pb: 1 }}>
          <ExtendProductButton
            productId={id}
            productName={name}
            currentExpirationDate={expirationDate}
            variant="icon"
            size="small"
          />
        </Box>
      )}

      {!isExternallyManaged && (
        <>
          <Box sx={{ px: { xs: 1, sm: 1.5 }, pb: { xs: 1.5, sm: 2 } }}>
            <Button
              component={Link}
              href={`/dashboard/products/${id}/edit`}
              variant="outlined"
              size="small"
              fullWidth
              startIcon={<Edit fontSize="small" />}
              aria-label={`Редактировать товар ${name}`}
              sx={{
                minHeight: 44,
                px: { xs: 0.75, sm: 1.5 },
                fontSize: { xs: "0.6875rem", sm: "0.8125rem" },
                fontWeight: 600,
                textTransform: "none",
                whiteSpace: "nowrap",
              }}
            >
              Редактировать
            </Button>
          </Box>

          <IconButton
            size="small"
            aria-label={`Действия с товаром ${name}`}
            onClick={handleMenuOpen}
            sx={{
              position: "absolute",
              top: 8,
              right: 8,
              zIndex: 2,
              bgcolor: alpha(theme.palette.background.paper, 0.9),
              "&:hover": {
                bgcolor: theme.palette.background.paper,
              },
            }}
          >
            <MoreVert fontSize="small" />
          </IconButton>

          <Menu
            anchorEl={anchorEl}
            open={Boolean(anchorEl)}
            onClose={handleMenuClose}
            transformOrigin={{ horizontal: "right", vertical: "top" }}
            anchorOrigin={{ horizontal: "right", vertical: "bottom" }}
          >
            <MenuItem onClick={handleDeleteClick} sx={{ color: "error.main" }}>
              <ListItemIcon>
                <Delete fontSize="small" color="error" />
              </ListItemIcon>
              <ListItemText>Удалить</ListItemText>
            </MenuItem>
          </Menu>
        </>
      )}
    </Card>
  );
};
