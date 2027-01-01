"use client";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Box, Button, ButtonBase, Stack, Typography } from "@mui/material";
import { CompactImageGallery, FullscreenImageViewer } from "@/shared/ui/image-gallery";
import { RequestFeedback } from "@/shared/ui/request-feedback";
import { readWithAccess, useAccessScope } from "@/shared/lib/query";
import { adminImageApi } from "../api/adminImageApi";
import { toOrderImageDataUrl } from "../lib/orderImageDataUrl";
import { AdminEvidenceGallery } from "./AdminEvidenceGallery";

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

export function AdminImages({ ids, session, viewerLabel, compact = false, compactEvidence = false, singleKnownFile = false, onIssueChange }: {
  ids: number[]; session: number | null; viewerLabel?: string; compact?: boolean; compactEvidence?: boolean; singleKnownFile?: boolean; onIssueChange?: (issue: boolean) => void;
}) {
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
    ...(compact && { staleTime: 0, gcTime: 0 }),
  });
  const images = query.isSuccess ? query.data : undefined;
  const ambiguous = singleKnownFile && (ids.length !== 1 || (images?.length ?? 0) > 1);
  const gallery = (compact && !ambiguous ? images ?? [] : []).flatMap(image => {
    const source = toOrderImageDataUrl(image);
    return source ? [{ previewSrc: source, thumbnailSrc: source, originalSrc: source, unoptimized: true }] : [];
  });
  const [decodeIssue, setDecodeIssue] = useState(false);
  const evidenceMismatch = compactEvidence && query.isSuccess && (images?.length ?? 0) !== ids.length;
  const issue = allowed && (query.isError || compact && query.isSuccess && gallery.length < ids.length || evidenceMismatch || decodeIssue);
  useEffect(() => { onIssueChange?.(issue); }, [issue, onIssueChange]);
  if (!ids.length || !allowed) return null;
  if (compactEvidence) {
    const label = viewerLabel ?? "Файлы заказа";
    const unambiguous = !ambiguous && (images?.length ?? 0) <= ids.length;
    return <Stack spacing={0.75}>
      <RequestFeedback pending={query.isPending} error={query.error} retry={() => void query.refetch()} />
      {query.isSuccess && unambiguous && !!images?.length && <AdminEvidenceGallery key={`${session}:${ids.join(",")}`} images={images} readVersion={query.dataUpdatedAt} label={label} retry={() => void query.refetch()} pending={query.isFetching} onIssueChange={setDecodeIssue} />}
      {evidenceMismatch && <Alert severity="warning" action={<Button onClick={() => void query.refetch()}>Повторить</Button>}>
        {unambiguous ? "Часть запрошенных файлов недоступна." : "Не удалось однозначно определить полученные файлы."}
      </Alert>}
    </Stack>;
  }
  if (compact) {
    const label = viewerLabel ?? "Файлы заказа";
    return <Stack spacing={0.75}>
      <RequestFeedback pending={query.isPending} error={query.error} retry={() => void query.refetch()} />
      {gallery.length > 0 && <CompactImageGallery key={ids.join(",")} images={gallery} alt={label} dialogLabel={`Полноэкранный просмотр — ${label}`}
        onRetry={() => void query.refetch()} retryPending={query.isFetching} onDecodeIssueChange={onIssueChange ? setDecodeIssue : undefined} />}
      {query.isSuccess && gallery.length < ids.length && <Alert severity="warning" action={<Button onClick={() => void query.refetch()}>Повторить</Button>}>
        {ambiguous ? "Не удалось однозначно определить файл подтверждения оплаты." : "Часть запрошенных файлов недоступна."}
      </Alert>}
    </Stack>;
  }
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
