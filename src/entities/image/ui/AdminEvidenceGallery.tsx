"use client";
import { useEffect, useState } from "react";
import { Alert, Box, Button, ButtonBase, Stack, Typography } from "@mui/material";
import { FullscreenImageViewer } from "@/shared/ui/image-gallery";
import type { ImageGalleryImage } from "@/shared/ui/image-gallery";
import type { ImageResponse } from "../model/types";
import { toOrderImageDataUrl } from "../lib/orderImageDataUrl";

export function AdminEvidenceGallery({ images, readVersion, label, retry, pending, onIssueChange }: {
  images: ImageResponse[]; readVersion: number; label: string; retry: () => void; pending: boolean; onIssueChange: (issue: boolean) => void;
}) {
  const [decoded, setDecoded] = useState<Set<number>>(new Set());
  const [failed, setFailed] = useState<Set<number>>(new Set());
  const [viewer, setViewer] = useState<{ images: ImageGalleryImage[]; index: number } | null>(null);
  const items = images.map((image, index) => ({ index, name: typeof image?.fileName === "string" && image.fileName ? image.fileName : `Изображение ${index + 1}`, src: toOrderImageDataUrl(image) }));
  const [snapshot, setSnapshot] = useState({ images, readVersion, sources: items.map(item => item.src) });
  // Reconcile before rendering: a changed file must never inherit an old decode or viewer.
  if (snapshot.images !== images || snapshot.readVersion !== readVersion) {
    const sources = items.map(item => item.src);
    const changed = sources.length !== snapshot.sources.length || sources.some((src, index) => src !== snapshot.sources[index]);
    setSnapshot({ images, readVersion, sources });
    if (changed) {
      setDecoded(previous => new Set([...previous].filter(index => sources[index] && sources[index] === snapshot.sources[index])));
      setViewer(null);
    }
    // A successful new read permits failed thumbnails to attempt decoding again.
    setFailed(new Set());
  }
  const issue = items.some(item => !item.src || failed.has(item.index));
  useEffect(() => { onIssueChange(issue); }, [issue, onIssueChange]);
  function open(index: number) {
    const available = items.filter(item => item.src && decoded.has(item.index) && !failed.has(item.index));
    const initial = available.findIndex(item => item.index === index);
    if (initial < 0) return;
    setViewer({ index: initial, images: available.map(item => ({ previewSrc: item.src!, thumbnailSrc: item.src!, originalSrc: item.src!, unoptimized: true })) });
  }
  return <Stack spacing={0.75} minWidth={0}>
    <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1, minWidth: 0 }}>
      {items.map(item => <ButtonBase key={item.index} aria-label={`Открыть изображение ${item.index + 1} — ${label}`} disabled={!item.src || !decoded.has(item.index) || failed.has(item.index)}
        onClick={event => { event.currentTarget.focus(); open(item.index); }} sx={{ width: 96, height: 96, maxWidth: "100%", flexShrink: 0, border: 1, borderColor: "divider", borderRadius: 1.5, bgcolor: "grey.100", overflow: "hidden", "&.Mui-focusVisible": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: 2 } }}>
        {item.src && !failed.has(item.index) ? <Box component="img" key={item.src} src={item.src} alt={item.name} sx={{ width: "100%", height: "100%", objectFit: "contain" }}
          onLoad={event => { if (event.currentTarget.naturalWidth > 0) setDecoded(previous => new Set([...previous, item.index])); }}
          onError={() => { setDecoded(previous => new Set([...previous].filter(index => index !== item.index))); setFailed(previous => new Set([...previous, item.index])); setViewer(previous => previous?.images.some(image => image.previewSrc === item.src) ? null : previous); }} /> : <Typography variant="caption" color="text.secondary" p={0.5}>Файл недоступен</Typography>}
      </ButtonBase>)}
    </Box>
    {issue && <Alert severity="warning" action={<Button disabled={pending} onClick={retry}>Повторить</Button>}>Изображение недоступно</Alert>}
    {viewer && <FullscreenImageViewer open images={viewer.images} initialIndex={viewer.index} onClose={() => setViewer(null)} alt={label} dialogLabel={`Полноэкранный просмотр — ${label}`} orderControls />}
  </Stack>;
}
