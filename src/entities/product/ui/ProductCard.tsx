"use client";

import { useImageSource } from "@/shared/lib/image";
import React, { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import {
  Card,
  CardContent,
  Box,
  Typography,
  Stack,
  useTheme,
  alpha,
  Chip,
} from "@mui/material";
import { Schedule } from "@mui/icons-material";
import type { Product } from "../model/types";
import { getImageUrl } from "@/shared/lib";
import { ApiImageWithFallback, ImageFallback } from "@/shared/ui/image-fallback";
import { ProductPriceDisplay } from "./ProductPriceDisplay";
import { PRODUCT_CARD_IMAGE_SIZES } from "../lib/productCardImageSizes";
import { getProductPublicPath } from "../lib/productPublicPath";

interface ProductCardProps extends Product {
  actions?: React.ReactNode;
  onCardClick?: (id: string) => void;
}

export const ProductCard: React.FC<ProductCardProps> = ({
  id,
  name,
  price,
  currency,
  prepaymentAmount,
  categories,
  image,
  availability,
  actions,
  sellerRating,
  totalReviews,
}) => {
  const [loadedSrc, setLoadedSrc] = useState<string>();
  const [failedSrc, setFailedSrc] = useState<string>();
  const theme = useTheme();

  const isPreorder = availability === "PREORDER";
  const productImage = image?.[0] ?? null;
  const { src: productImageSrc, unoptimized, isLoading } = useImageSource(getImageUrl(productImage, "medium"));
  const imageSrc = productImageSrc && failedSrc !== productImageSrc ? productImageSrc : null;
  const isImageLoaded = loadedSrc === imageSrc;

  return (
    <Card
      sx={{
        maxWidth: "100%",
        width: "100%",
        borderRadius: { xs: 2, sm: 2.5 },
        border: "1px solid",
        borderColor: "divider",
        boxShadow: "0 2px 10px rgba(15, 23, 42, 0.04)",
        overflow: "hidden",
        position: "relative",
        display: "flex",
        flexDirection: "column",
        height: "100%",
        transition:
          "transform 0.2s ease, box-shadow 0.2s ease, border-color 0.2s ease",
        "&:hover": {
          transform: { xs: "none", sm: "translateY(-4px)" },
          boxShadow: {
            xs: "0 2px 10px rgba(15, 23, 42, 0.04)",
            sm: "0 12px 24px rgba(15, 23, 42, 0.08)",
          },
          borderColor: alpha(theme.palette.primary.main, 0.18),
          "& .product-card-image": {
            transform: "scale(1.03)",
          },
        },
        bgcolor: "background.paper",
      }}
    >
      <Link
        href={getProductPublicPath(id, availability)}
        prefetch={false}
        style={{
          textDecoration: "none",
          color: "inherit",
          height: "100%",
          display: "flex",
          flexDirection: "column",
        }}
      >
        {/* Блок с изображением */}
        <Box
          sx={{
            position: "relative",
            width: "100%",
            aspectRatio: { xs: "1/1.2", sm: "1/1.33" },
            overflow: "hidden",
            backgroundColor: alpha(theme.palette.primary.main, 0.04),
          }}
        >
          {unoptimized ? (
            <ApiImageWithFallback src={productImageSrc} loading={isLoading} alt={name}
              sizes={PRODUCT_CARD_IMAGE_SIZES} className="product-card-image" style={{ transition: "transform 0.25s ease" }} />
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
                sizes={PRODUCT_CARD_IMAGE_SIZES}
                loading="lazy"
                className="product-card-image"
                style={{
                  objectFit: "cover",
                  opacity: isImageLoaded ? 1 : 0,
                  transition: "opacity 0.3s ease, transform 0.25s ease",
                }}
                onLoad={() => setLoadedSrc(imageSrc)}
                onError={() => setFailedSrc(imageSrc)}
              />
            </>
          ) : (
            <ImageFallback loading={isLoading} />
          )}

          {/* Бейдж предзаказа */}
          {isPreorder && (
            <Chip
              icon={<Schedule sx={{ fontSize: 14 }} />}
              label="Предзаказ"
              color="preorder"
              size="small"
              sx={{
                position: "absolute",
                top: { xs: "auto", sm: 10 },
                bottom: { xs: 10, sm: "auto" },
                left: 10,
                fontWeight: 700,
                fontSize: { xs: "0.65rem", sm: "0.7rem" },
                height: { xs: 22, sm: 24 },
                borderRadius: 1.5,
                backdropFilter: "blur(4px)",
                boxShadow: "0 4px 12px rgba(15, 23, 42, 0.12)",
              }}
            />
          )}
        </Box>

        {/* Контент карточки */}
        <CardContent
          sx={{
            p: { xs: 1.25, sm: 1.5 },
            "&:last-child": { pb: { xs: 1.5, sm: 1.75 } },
            flexGrow: 1,
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
          }}
        >
          <Stack spacing={0.75}>
            {categories?.[0]?.name && (
              <Typography
                variant="caption"
                color="text.secondary"
                noWrap
                sx={{
                  textOverflow: "ellipsis",
                  overflow: "hidden",
                  whiteSpace: "nowrap",
                  fontSize: { xs: "0.625rem", sm: "0.7rem" },
                  fontWeight: 500,
                  letterSpacing: "0.02em",
                }}
              >
                {categories[0].name}
              </Typography>
            )}

            <Typography
              fontWeight={500}
              color="text.primary"
              noWrap
              sx={{
                fontSize: { xs: "0.82rem", sm: "0.92rem" },
                lineHeight: 1.3,
              }}
            >
              {name}
            </Typography>
          </Stack>

          <Box sx={{ mt: 0.75 }}>
            <ProductPriceDisplay
              price={price}
              currency={currency}
              prepaymentAmount={prepaymentAmount}
              availability={availability}
              rating={sellerRating}
              reviewCount={totalReviews}
            />
          </Box>
        </CardContent>
      </Link>

      {/* Кнопка добавления в корзину */}
      {actions && (
        <Box
          sx={{
            px: { xs: 1.25, sm: 1.5 },
            pb: { xs: 1.5, sm: 1.75 },
          }}
          onClick={(e) => e.preventDefault()}
        >
          {actions}
        </Box>
      )}
    </Card>
  );
};
