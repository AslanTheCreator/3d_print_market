"use client";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Box, ButtonBase, Stack, Typography } from "@mui/material";
import { FullscreenImageViewer } from "@/shared/ui/image-gallery";
import { RequestFeedback } from "@/shared/ui/request-feedback";
import { readWithAccess, useAccessScope } from "@/shared/lib/query";
import { adminImageApi } from "../api/adminImageApi";

const previewSx = { maxWidth: "100%", maxHeight: 360, objectFit: "contain", bgcolor: "grey.100", borderRadius: 2 } as const;

function AdminImagePreview({ src, alt, label, index }: { src: string; alt: string; label: string; index: number }) {
  const [loadedSource, setLoadedSource] = useState<string>();
  const [failedSource, setFailedSource] = useState<string>();
  const [openSource, setOpenSource] = useState<string>();
  const loaded = loadedSource === src;

  return <>
    <ButtonBase
      aria-label={`Открыть изображение ${index + 1} — ${label}`}
      disabled={!loaded}
      onClick={event => {
        event.currentTarget.focus();
        setOpenSource(src);
      }}
      sx={{
        alignSelf: "flex-start", minWidth: 44, minHeight: 44, maxWidth: "100%", borderRadius: 2,
        "&.Mui-focusVisible": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: 2 },
      }}
    >
      <Box component="img" src={src} alt={alt} sx={previewSx}
        onLoad={() => {
          setLoadedSource(src);
          setFailedSource(undefined);
        }}
        onError={() => {
          setLoadedSource(undefined);
          setOpenSource(undefined);
          setFailedSource(src);
        }}
      />
    </ButtonBase>
    {failedSource === src && <Typography role="status">Изображение недоступно</Typography>}
    {loaded && openSource === src && <FullscreenImageViewer
      open
      onClose={() => setOpenSource(undefined)}
      dialogLabel={`Полноэкранный просмотр — ${label}`}
      alt={alt}
      images={[{ originalSrc: src, previewSrc: src, thumbnailSrc: src }]}
    />}
  </>;
}

export function AdminImages({ ids, session, viewerLabel }: { ids: number[]; session: number | null; viewerLabel?: string }) {
  const scope = useAccessScope();
  const allowed = session !== null && scope.id === session && scope.isCurrent();
  const query = useQuery({
    queryKey: ["admin", session, "images", ids],
    queryFn: ({ signal }) => readWithAccess(scope, signal, (authenticated, requestSignal) => {
      if (!authenticated || !allowed) throw new Error("Сессия администратора завершена");
      return adminImageApi.read(ids, requestSignal);
    }),
    enabled: ids.length > 0 && allowed,
    retry: false,
  });
  if (!ids.length || !allowed) return null;
  const images = query.isSuccess ? query.data : undefined;
  return <Stack spacing={1}>
    <RequestFeedback pending={query.isPending} error={query.error} retry={() => void query.refetch()} />
    {images?.map((image, index) => {
      const src = `data:${image.contentType};base64,${image.imageData}`;
      const alt = image.fileName || `Изображение ${index + 1}`;
      return viewerLabel
        ? <AdminImagePreview key={index} src={src} alt={alt} label={viewerLabel} index={index} />
        : <Box component="img" key={index} src={src} alt={alt} sx={previewSx} />;
    })}
  </Stack>;
}
