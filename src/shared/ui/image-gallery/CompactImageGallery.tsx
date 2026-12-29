"use client";

import { useEffect, useState } from "react";
import { Alert, Box, Button, ButtonBase, Stack } from "@mui/material";
import { FullscreenImageViewer } from "./FullscreenImageViewer";
import type { ImageGalleryImage } from "./types";

export function CompactImageGallery({ images, alt, dialogLabel, onRetry, retryPending, onDecodeIssueChange }: {
  images: ImageGalleryImage[]; alt: string; dialogLabel: string; onRetry?: () => void; retryPending?: boolean;
  onDecodeIssueChange?: (failed: boolean) => void;
}) {
  const [selected, setSelected] = useState<number | null>(null);
  const [failed, setFailed] = useState<Set<string>>(new Set());
  const available = images.filter(image => !failed.has(image.previewSrc));
  const decodeIssue = available.length !== images.length;
  useEffect(() => { onDecodeIssueChange?.(decodeIssue); }, [decodeIssue, onDecodeIssueChange]);
  const retry = onRetry && <Button disabled={retryPending} onClick={() => { setFailed(new Set()); onRetry(); }} sx={{ minHeight: 44, ...(onDecodeIssueChange && { whiteSpace: "nowrap" }) }}>Повторить</Button>;

  return <Stack spacing={0.75} minWidth={0}>
    <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
      {available.map((image, index) => <ButtonBase key={`${image.previewSrc}-${index}`}
        aria-label={`Открыть ${alt} ${index + 1}`}
        onClick={event => { event.currentTarget.focus(); setSelected(index); }}
        sx={{ width: 96, height: 96, flexShrink: 0, border: 1, borderColor: "divider", borderRadius: 1.5,
          bgcolor: "grey.100", overflow: "hidden", "&.Mui-focusVisible": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: 2 } }}>
        <Box component="img" src={image.thumbnailSrc ?? image.previewSrc} alt={`${alt} ${index + 1}`}
          onError={() => { setSelected(null); setFailed(previous => new Set([...previous, image.previewSrc])); }}
          sx={{ width: "100%", height: "100%", objectFit: "contain" }} />
      </ButtonBase>)}
    </Box>
    {onDecodeIssueChange ? decodeIssue && <Alert severity="warning"><Stack alignItems="flex-start" spacing={0.75}>
      {available.length ? "Часть изображений недоступна." : "Не удалось открыть изображение."}
      {retry}
    </Stack></Alert> : failed.size > 0 && <Alert severity="warning" action={retry}>Часть изображений недоступна.</Alert>}
    {selected !== null && available.length > 0 && <FullscreenImageViewer open images={available}
      initialIndex={Math.min(selected, available.length - 1)} onClose={() => setSelected(null)} alt={alt} dialogLabel={dialogLabel} orderControls />}
  </Stack>;
}
