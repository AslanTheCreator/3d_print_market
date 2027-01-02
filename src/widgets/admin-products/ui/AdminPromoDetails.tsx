import { useCallback, useState } from "react";
import { Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Typography, useMediaQuery, useTheme } from "@mui/material";
import type { PromoCode, PromoStatus } from "@/entities/promo-code";
import { ApiError } from "@/shared/lib/errorHandler";
import { RequestFeedback } from "@/shared/ui/request-feedback";
import { usePromoExpiry } from "../model/usePromoExpiry";

export const promoStatusLabel: Record<PromoStatus, string> = { ACTIVE: "Активен", DISABLED: "Отключён", EXPIRED: "Истёк" };
const moscowDate = new Intl.DateTimeFormat("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Moscow" });
export function formatPromoExpiry(value: string) {
  const instant = Date.parse(value);
  return Number.isFinite(instant) ? moscowDate.format(instant) : "—";
}

export function PromoStatusChip({ status }: { status: PromoStatus }) {
  const colors = { ACTIVE: { bgcolor: "#e1f3e5", color: "#12682e" }, DISABLED: { bgcolor: "#eceef2", color: "#494d58" }, EXPIRED: { bgcolor: "#fff1dc", color: "#985100" } };
  return <Chip size="small" label={promoStatusLabel[status]} sx={{ ...colors[status], height: "auto", minHeight: 26, maxWidth: "100%", "& .MuiChip-label": { whiteSpace: "normal", textOverflow: "clip", px: 0.75, py: 0.5, fontSize: 12, lineHeight: 1.3 } }} />;
}

export function AdminPromoDetails({ visible, promo, pending, fetching, busy, issue, readError, onRefresh, onExpiry, onClose, onStatus, onDelete }: {
  visible: boolean;
  promo: PromoCode | undefined;
  pending: boolean;
  fetching: boolean;
  busy: boolean;
  issue: { text: string; uncertain: boolean } | null;
  readError: unknown;
  onRefresh: () => void;
  onExpiry: () => void;
  onClose: () => void;
  onStatus: (enabled: boolean) => void;
  onDelete: () => void;
}) {
  const theme = useTheme();
  const fullScreen = useMediaQuery(theme.breakpoints.down("sm"));
  const [confirming, setConfirming] = useState(false);
  const [expired, setExpired] = useState(false);
  const markExpired = useCallback(() => {
    setExpired(true);
    onExpiry();
  }, [onExpiry]);
  usePromoExpiry(visible && promo && promo.status !== "EXPIRED" ? Date.parse(promo.expiresAt) : undefined, markExpired);

  function close() {
    if (busy) return;
    if (confirming) setConfirming(false);
    else onClose();
  }

  const missing = readError instanceof ApiError && (readError.isCode("PROMO_CODE_NOT_FOUND") || readError.isStatus(404));
  return <Dialog open={visible} onClose={close} fullScreen={fullScreen} fullWidth maxWidth="sm" aria-labelledby="promo-details-title"
    sx={{ "& .MuiButton-root": { minHeight: 44 }, "& .MuiDialogTitle-root": { overflowWrap: "anywhere" } }}>
    <DialogTitle id="promo-details-title">{confirming && promo ? `Удалить промокод ${promo.code}?` : promo?.code ?? "Промокод"}</DialogTitle>
    <DialogContent>
      {issue && <Alert severity={issue.uncertain ? "warning" : "error"} sx={{ mb: 2 }}>{issue.text}</Alert>}
      {missing ? <Alert severity="info">Промокод не найден.</Alert>
        : <RequestFeedback pending={pending} error={readError} retry={onRefresh} />}
      {promo && (confirming ? <Typography>Подтвердите удаление промокода.</Typography> : <Stack spacing={2}>
        <Box><PromoStatusChip status={promo.status} /></Box>
        <Box component="dl" sx={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)", gap: 1.5, m: 0,
          "& dd": { m: 0, overflowWrap: "anywhere" }, "& dt": { color: "text.secondary" } }}>
          <dt>Продавец</dt><dd>ID {promo.sellerId}</dd>
          <dt>Валюта</dt><dd>{promo.currency}</dd>
          <dt>Минимальная сумма товаров</dt><dd>{promo.minGoodsAmount}</dd>
          <dt>Фиксированная скидка</dt><dd>{promo.discountAmount}</dd>
          <dt>Окончание действия (МСК)</dt><dd>{formatPromoExpiry(promo.expiresAt)}</dd>
          <dt>Включён</dt><dd>{promo.enabled ? "Да" : "Нет"}</dd>
        </Box>
      </Stack>)}
    </DialogContent>
    <DialogActions sx={{ flexWrap: "wrap", gap: 1, px: 3, pb: 2 }}>
      <Button onClick={close} disabled={busy}>{confirming ? "Отмена" : "Закрыть"}</Button>
      {issue?.uncertain && <Button disabled={fetching || busy} onClick={onRefresh}>Проверить данные</Button>}
      {promo && (confirming
        ? <Button color="error" variant="contained" disabled={busy || fetching || !!issue?.uncertain} onClick={() => {
          setConfirming(false);
          onDelete();
        }}>Подтвердить удаление</Button>
        : <>
          {(promo.status === "ACTIVE" || (promo.status === "DISABLED" && !expired)) && <Button variant="outlined"
            disabled={busy || fetching || !!issue?.uncertain}
            onClick={() => onStatus(promo.status === "DISABLED")}>{promo.status === "ACTIVE" ? "Отключить" : "Включить"}</Button>}
          <Button color="error" disabled={busy || fetching || !!issue?.uncertain} onClick={() => setConfirming(true)}>Удалить</Button>
        </>)}
    </DialogActions>
  </Dialog>;
}
