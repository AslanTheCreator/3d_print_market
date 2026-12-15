"use client";

import { useImageSource } from "@/shared/lib/image";
import { Box, Paper, useTheme } from "@mui/material";
import Image from "next/image";
import { useCallback, useEffect, useState } from "react";
import { ImageFallback } from "@/shared/ui/image-fallback";
import type { ImageGalleryImage } from "./types";

interface ThumbnailListProps {
  images: ImageGalleryImage[];
  currentIndex: number;
  onImageSelect: (index: number) => void;
  alt: string;
}

export function ThumbnailList({
  images,
  currentIndex,
  onImageSelect,
  alt,
}: ThumbnailListProps) {
  const handleClick = useCallback(
    (index: number) => {
      onImageSelect(index);
    },
    [onImageSelect]
  );

  return (
    <Paper
      elevation={0}
      sx={{
        borderRadius: { xs: 2, sm: 2.5, md: 3 },
        p: { xs: 2, sm: 2.5, md: 3 },
      }}
    >
      <Box
        sx={{
          display: "flex",
          gap: { xs: 1, sm: 1.5, md: 2 },
          overflowX: "auto",
          pb: { xs: 1, sm: 1.5 },
          "&::-webkit-scrollbar": {
            height: { xs: 4, sm: 6, md: 8 },
          },
          "&::-webkit-scrollbar-track": {
            backgroundColor: "rgba(0,0,0,0.05)",
            borderRadius: 1,
          },
          "&::-webkit-scrollbar-thumb": {
            backgroundColor: "rgba(0,0,0,0.2)",
            borderRadius: 1,
            "&:hover": {
              backgroundColor: "rgba(0,0,0,0.3)",
            },
          },
          scrollbarWidth: "thin",
          scrollbarColor: "rgba(0,0,0,0.2) rgba(0,0,0,0.05)",
        }}
      >
        {images.map((image, index) => (
          <ThumbnailItem
            key={index}
            src={image.thumbnailSrc ?? image.previewSrc}
            unoptimized={image.unoptimized}
            alt={`${alt} миниатюра ${index + 1}`}
            isActive={currentIndex === index}
            onClick={() => handleClick(index)}
          />
        ))}
      </Box>
    </Paper>
  );
}

interface ThumbnailItemProps {
  src: string;
  unoptimized?: boolean;
  alt: string;
  isActive: boolean;
  onClick: () => void;
}

function ThumbnailItem({
  src,
  unoptimized: overrideOptimization,
  alt,
  isActive,
  onClick,
}: ThumbnailItemProps) {
  const theme = useTheme();
  const { src: resolvedSrc, unoptimized: apiImage } = useImageSource(src);
  const unoptimized = overrideOptimization || apiImage;
  const [hasImageError, setHasImageError] = useState(false);

  useEffect(() => {
    setHasImageError(false);
  }, [resolvedSrc]);

  const imageSrc = hasImageError ? null : resolvedSrc;

  return (
    <Box
      component="button"
      onClick={onClick}
      aria-pressed={isActive}
      sx={{
        flexShrink: 0,
        width: { xs: 60, sm: 80, md: 100 },
        height: { xs: 60, sm: 80, md: 100 },
        position: "relative",
        cursor: "pointer",
        borderRadius: { xs: 1, sm: 1.25, md: 1.5 },
        overflow: "hidden",
        transition: "all 0.3s cubic-bezier(0.4, 0, 0.2, 1)",
        border: 2,
        borderColor: isActive ? "primary.main" : "transparent",
        bgcolor: "transparent",
        p: 0,
        "&:hover": {
          transform: {
            xs: "scale(1.05)",
            md: "scale(1.08) translateY(-2px)",
          },
          boxShadow: isActive ? theme.shadows[8] : theme.shadows[4],
          borderColor: isActive ? "primary.dark" : "primary.light",
        },
        "&:active": {
          transform: "scale(0.95)",
        },
        "&:focus-visible": {
          outline: `2px solid ${theme.palette.primary.main}`,
          outlineOffset: 2,
        },
      }}
      aria-label={`Выбрать ${alt}`}
    >
      {imageSrc ? (
        <Image
          unoptimized={unoptimized}
          src={imageSrc}
          alt={alt}
          fill
          sizes="(max-width: 599px) 60px, (max-width: 899px) 80px, 100px"
          style={{
            objectFit: "cover",
          }}
          onError={() => setHasImageError(true)}
        />
      ) : (
        <ImageFallback compact label={alt} />
      )}
    </Box>
  );
}
