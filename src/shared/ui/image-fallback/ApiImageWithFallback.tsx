"use client";

import { useState, type CSSProperties } from "react";
import { ImageFallback } from "./ImageFallback";

interface ApiImageWithFallbackProps {
  src?: string;
  loading: boolean;
  alt: string;
  sizes: string;
  className?: string;
  compact?: boolean;
  fallbackLabel?: string;
  style?: CSSProperties;
}

// The protected variant is fetched and authorized by useImageSource. During a
// recheck the native image has no src and is hidden, but its DOM node and the
// loading placeholder can survive until the newly authorized bytes are decoded.
export function ApiImageWithFallback({ src, loading, alt, sizes, className, compact, fallbackLabel, style }: ApiImageWithFallbackProps) {
  const [loadedSrc, setLoadedSrc] = useState<string>();
  const [failedSrc, setFailedSrc] = useState<string>();
  const imageSrc = src && failedSrc !== src ? src : undefined;
  const loaded = !!imageSrc && loadedSrc === imageSrc;
  const waiting = loading || (!!imageSrc && !loaded);

  return <>
    {!loaded && <ImageFallback compact={compact} label={fallbackLabel} loading={waiting}
      sx={{ position: "absolute", inset: 0 }} />}
    {/* eslint-disable-next-line @next/next/no-img-element -- protected Blob variants bypass image optimization */}
    <img
      src={imageSrc}
      alt={alt}
      hidden={!imageSrc}
      aria-hidden={!imageSrc || undefined}
      sizes={sizes}
      loading="lazy"
      decoding="async"
      className={className}
      style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover",
        ...style, opacity: loaded ? 1 : 0 }}
      onLoad={event => {
        if (imageSrc && event.currentTarget.currentSrc === imageSrc) setLoadedSrc(imageSrc);
      }}
      onError={event => {
        if (imageSrc && event.currentTarget.currentSrc === imageSrc) setFailedSrc(imageSrc);
      }}
    />
  </>;
}
