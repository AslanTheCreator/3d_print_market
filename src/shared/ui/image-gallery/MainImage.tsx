"use client";

import { useImageSource } from "@/shared/lib/image";
import { useEffect, useState } from "react";
import { Box } from "@mui/material";
import Image from "next/image";
import { ImageFallback } from "@/shared/ui/image-fallback";

interface MainImageProps {
  src?: string;
  alt: string;
  priority?: boolean;
  sizes?: string;
  unoptimized?: boolean;
}

export function MainImage({
  src,
  alt,
  priority = false,
  unoptimized: overrideOptimization,
  sizes = "(max-width: 600px) 100vw, (max-width: 900px) 50vw, 33vw",
}: MainImageProps) {
  const { src: resolvedSrc, unoptimized: apiImage } = useImageSource(src);
  const unoptimized = overrideOptimization || apiImage;
  const [hasImageError, setHasImageError] = useState(false);

  useEffect(() => {
    setHasImageError(false);
  }, [resolvedSrc]);

  const imageSrc = resolvedSrc && !hasImageError ? resolvedSrc : null;

  return (
    <Box
      sx={{
        width: "100%",
        position: "relative",
        overflow: "hidden",
        aspectRatio: "4/3",
        borderRadius: 1,
        bgcolor: "grey.100",
      }}
    >
      {imageSrc ? (
        <Image
          src={imageSrc}
          alt={alt}
          fill
          priority={priority && !unoptimized}
          loading={priority && unoptimized ? "eager" : undefined}
          unoptimized={unoptimized}
          sizes={sizes}
          style={{
            objectFit: "contain",
            transition: "transform 0.3s cubic-bezier(0.4, 0, 0.2, 1)",
          }}
          onError={() => setHasImageError(true)}
        />
      ) : (
        <ImageFallback />
      )}
    </Box>
  );
}
