"use client";

import { useEffect, useMemo, useState } from "react";
import { Alert, Box, Button, Skeleton, Stack, Typography } from "@mui/material";
import { toOrderImageDataUrl, useOrderImagesQuery } from "@/entities/image";
import { CompactImageGallery, type ImageGalleryImage } from "@/shared/ui/image-gallery";

interface OrderImagesSectionProps {
  orderId: number;
  imageIds: readonly number[];
  kind?: "order" | "case" | "payment";
  id?: string;
  hideTitle?: boolean;
  onIssueChange?: (issue: boolean) => void;
}

const labels = {
  order: { title: "Дополнительные вложения", subject: "вложения заказа", testId: "order-images" },
  case: { title: "Доказательства обращения", subject: "изображения обращения", testId: "case-images" },
  payment: { title: "Подтверждение оплаты", subject: "подтверждение оплаты", testId: "payment-proof" },
};

export const OrderImagesSection = ({ orderId, imageIds, kind = "order", id, hideTitle, onIssueChange }: OrderImagesSectionProps) => {
  const label = labels[kind];
  const validImageIds = useMemo(() => [...new Set(imageIds.filter(imageId => Number.isSafeInteger(imageId) && imageId > 0))], [imageIds]);
  const { data: imageResponses, isPending, isError, isFetching, refetch } = useOrderImagesQuery(orderId, validImageIds);
  const ambiguousProof = kind === "payment" && (validImageIds.length !== 1 || (imageResponses?.length ?? 0) > 1);
  const galleryImages = useMemo<ImageGalleryImage[]>(() => (ambiguousProof ? [] : imageResponses ?? []).flatMap(image => {
    const source = toOrderImageDataUrl(image);
    return source ? [{ previewSrc: source, thumbnailSrc: source, originalSrc: source, unoptimized: true }] : [];
  }), [ambiguousProof, imageResponses]);
  const [decodeIssue, setDecodeIssue] = useState(false);
  const issue = validImageIds.length > 0 && (isError || !isPending && galleryImages.length < validImageIds.length || galleryImages.length > 0 && decodeIssue);
  useEffect(() => { onIssueChange?.(issue); }, [issue, onIssueChange]);

  if (!validImageIds.length) return null;
  const retry = <Button color="inherit" aria-label={`Повторить загрузку: ${label.subject}`} disabled={isFetching} onClick={() => void refetch()} sx={{ minHeight: 44, whiteSpace: "nowrap" }}>Повторить</Button>;

  return <Stack component="section" data-testid={label.testId} id={id} tabIndex={id ? -1 : undefined}
    spacing={0.75} sx={{ minWidth: 0, scrollMarginTop: 16 }}>
    {!hideTitle && <Typography component="h4" variant="body2" fontWeight={600}>{label.title}</Typography>}
    {isPending ? <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1 }} aria-label={`Загрузка: ${label.subject}`} aria-busy="true">
      {validImageIds.slice(0, 4).map(imageId => <Skeleton key={imageId} variant="rounded" width={96} height={96} />)}
    </Box> : isError ? <Alert severity="error"><Stack alignItems="flex-start" spacing={0.75}>Не удалось загрузить {label.subject}.{retry}</Stack></Alert> : <>
      {galleryImages.length > 0 && <CompactImageGallery key={validImageIds.join(",")} images={galleryImages}
        alt={`${label.title} #${orderId}`} dialogLabel={`Полноэкранный просмотр — ${label.title}`}
        onRetry={() => void refetch()} retryPending={isFetching} onDecodeIssueChange={setDecodeIssue} />}
      {galleryImages.length < validImageIds.length && <Alert severity="warning"><Stack alignItems="flex-start" spacing={0.75}>
        {ambiguousProof ? "Не удалось однозначно определить файл подтверждения оплаты." :
          galleryImages.length ? "Часть запрошенных файлов недоступна." : "В ответе сервера нет доступных файлов."}
        {retry}
      </Stack></Alert>}
    </>}
  </Stack>;
};
