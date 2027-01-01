"use client";

import { useRef, useState } from "react";
import { useQueries } from "@tanstack/react-query";
import { Add, Close, ImageNotSupportedOutlined } from "@mui/icons-material";
import { Box, Button, ButtonBase, CircularProgress, IconButton, Stack, Typography } from "@mui/material";
import { adminImageApi } from "../api/adminImageApi";
import { toOrderImageDataUrl } from "../lib/orderImageDataUrl";
import { readWithAccess, useAccessScope } from "@/shared/lib/query";
import { FullscreenImageViewer, type ImageGalleryImage } from "@/shared/ui/image-gallery";

type PhotoProps = {
  ids: number[];
  session: number | null;
  enabled: boolean;
  disabled: boolean;
  onRemove?: (id: number, index: number) => void;
  onUpload?: (file: File) => Promise<void>;
};

export function AdminScopedPhotoGallery(props: PhotoProps) {
  const scope = useAccessScope();
  const allowed = props.enabled && props.session !== null && scope.id === props.session && scope.ready && scope.isCurrent();
  return <PhotoGallery key={`${props.session}:${scope.id}:${allowed}`} {...props} allowed={allowed} />;
}

function PhotoGallery({ ids, session, allowed, disabled, onRemove, onUpload }: PhotoProps & { allowed: boolean }) {
  const scope = useAccessScope();
  const uniqueIds = [...new Set(ids)];
  const queries = useQueries({ queries: uniqueIds.map(id => ({
    queryKey: ["admin", session, "images", [id]],
    queryFn: ({ signal }: { signal: AbortSignal }) => readWithAccess(scope, signal, (authenticated, requestSignal) => {
      if (!authenticated || !allowed) throw new Error("Сессия администратора завершена");
      return adminImageApi.read([id], requestSignal);
    }),
    enabled: allowed, retry: false, staleTime: 0, gcTime: 0,
  })) });
  const [decoded, setDecoded] = useState<Record<number, string>>({});
  const [failed, setFailed] = useState<Record<number, string>>({});
  const [viewer, setViewer] = useState<{ index: number; images: ImageGalleryImage[] } | null>(null);
  const [uploading, setUploading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const photos = ids.map((id, index) => {
    const query = queries[uniqueIds.indexOf(id)];
    const source = allowed && query.isSuccess && query.isFetchedAfterMount && query.data.length === 1
      ? toOrderImageDataUrl(query.data[0]) : null;
    return { id, index, query, source };
  });
  const items = photos.map(({ id, source, query }) => ({ id, source, readVersion: query.dataUpdatedAt }));
  const [snapshot, setSnapshot] = useState(items);
  const changed = items.length !== snapshot.length || items.some((item, index) => item.id !== snapshot[index]?.id || item.source !== snapshot[index]?.source);
  const readChanged = items.some((item, index) => item.readVersion !== snapshot[index]?.readVersion);
  // Reconcile before rendering. Equal bytes retain decode and viewer state, including during a background read.
  if (changed || readChanged) {
    setSnapshot(items);
    if (changed) {
      setViewer(null);
      setDecoded(previous => Object.fromEntries(items.filter(item => item.source && previous[item.id] === item.source).map(item => [item.id, item.source!])));
    }
    setFailed(previous => Object.fromEntries(items.filter(item => item.source && previous[item.id] === item.source &&
      snapshot.some(old => old.id === item.id && old.source === item.source && old.readVersion === item.readVersion)).map(item => [item.id, item.source!])));
  }
  function open(index: number) {
    const available = photos.filter(photo => photo.source && decoded[photo.id] === photo.source && failed[photo.id] !== photo.source);
    const initial = available.findIndex(photo => photo.index === index);
    if (initial < 0) return;
    setViewer({ index: initial, images: available.map(({ source }) => ({ originalSrc: source!, previewSrc: source!, thumbnailSrc: source!, unoptimized: true })) });
  }
  const tile = { width: "100%", aspectRatio: "1", borderRadius: 2, border: 1, borderColor: "divider", overflow: "hidden" } as const;

  return <Stack spacing={1}>
    <Box sx={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 116px), 1fr))", gap: 1, minWidth: 0 }}>
      {photos.map(({ id, index, query, source }) => <Box key={`${id}:${index}`} sx={{ position: "relative", minWidth: 0, maxWidth: 144 }}>
        <ButtonBase aria-label={`Открыть фотографию ${index + 1}`} disabled={!source || decoded[id] !== source || failed[id] === source} onClick={event => {
          event.currentTarget.focus();
          open(index);
        }} sx={{ ...tile, display: "flex", bgcolor: "grey.100", "&.Mui-focusVisible": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: 2 } }}>
          {source && failed[id] !== source ? <Box component="img" key={source} src={source} alt={`Фотография товара ${index + 1}`} sx={{ width: "100%", height: "100%", objectFit: "cover" }}
            onLoad={event => { if (event.currentTarget.naturalWidth > 0) setDecoded(previous => ({ ...previous, [id]: source })); }}
            onError={() => {
              setDecoded(previous => Object.fromEntries(Object.entries(previous).filter(([key, value]) => Number(key) !== id || value !== source)));
              setFailed(previous => ({ ...previous, [id]: source }));
              setViewer(previous => previous?.images.some(image => image.originalSrc === source) ? null : previous);
            }} /> : <Stack alignItems="center" spacing={0.5} sx={{ px: 0.5, color: "text.secondary" }}>
            {allowed && (query.isPending || query.isFetching) ? <CircularProgress size={24} aria-label="Загрузка фотографии" /> : <><ImageNotSupportedOutlined fontSize="small" /><Typography variant="caption" textAlign="center">Фото недоступно</Typography></>}
          </Stack>}
        </ButtonBase>
        {onRemove && <IconButton aria-label={`Убрать фото #${id}`} disabled={disabled} onClick={() => onRemove(id, index)} sx={{ position: "absolute", top: 0, right: 0, color: "text.primary", "& .MuiSvgIcon-root": { bgcolor: "background.paper", borderRadius: "50%", p: 0.25, boxShadow: 1 } }}><Close /></IconButton>}
        {allowed && (!source || failed[id] === source) && !query.isPending && !query.isFetching && <Button fullWidth size="small" disabled={query.isFetching} onClick={() => void query.refetch()}>Повторить</Button>}
      </Box>)}
      {onUpload && <><ButtonBase disabled={disabled || uploading} aria-label="Добавить изображение" onClick={() => inputRef.current?.click()} sx={{ ...tile, maxWidth: 144, borderStyle: "dashed", flexDirection: "column", gap: 0.5, color: "primary.main", "&.Mui-focusVisible": { outline: "2px solid", outlineColor: "primary.main" } }}>
        {uploading ? <CircularProgress size={24} /> : <Add fontSize="large" />}
        <Typography variant="caption" textAlign="center">{uploading ? "Загрузка фото…" : "Добавить фото"}</Typography>
      </ButtonBase>
      <input ref={inputRef} hidden type="file" accept="image/*" disabled={disabled || uploading} onChange={async event => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (!file) return;
        setUploading(true);
        try { await onUpload(file); } finally { setUploading(false); }
      }} /></>}
    </Box>
    {viewer && <FullscreenImageViewer open initialIndex={viewer.index} onClose={() => setViewer(null)}
      images={viewer.images}
      alt="Фотография товара" dialogLabel="Полноэкранный просмотр фотографий товара" orderControls />}
  </Stack>;
}
