import { useCallback, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ContentCopy } from "@mui/icons-material";
import { Alert, Box, Button, Chip, IconButton, Stack, Typography } from "@mui/material";
import type { PromoCode, PromoStatus } from "@/entities/promo-code";
import { userApi } from "@/entities/user";
import { ApiError } from "@/shared/lib/errorHandler";
import { usePrivateScope } from "@/shared/lib/query";
import { RequestFeedback } from "@/shared/ui/request-feedback";
import { usePromoExpiry } from "../model/usePromoExpiry";
import { formatPromoMoney } from "../model/formatPromoMoney";
import { PromoDrawer, PromoDrawerBody, PromoSection } from "./PromoDrawer";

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

export function AdminPromoDetails({ visible, promo, pending, fetching, busy, issue, readError, onRefresh, onExpiry, onClose, onStatus, onDelete, onCopy }: {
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
  onCopy: (code: string) => void;
}) {
  const scope = usePrivateScope();
  const [confirming, setConfirming] = useState(false);
  const [expired, setExpired] = useState(false);
  const sellerId = promo?.sellerId;
  const seller = useQuery({
    queryKey: scope.key(["admin-promo-seller", sellerId]),
    queryFn: async ({ signal }) => {
      const identity = await userApi.findPublicIdentity(sellerId!, AbortSignal.any([signal, scope.signal]));
      if (!scope.isCurrent()) throw new Error("Сессия изменена");
      return identity;
    },
    enabled: visible && !!sellerId && scope.isCurrent(), retry: false, staleTime: 60_000,
  });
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
  const blocked = busy || fetching || !!issue?.uncertain;
  const title = confirming && promo ? `Удалить промокод ${promo.code}?` : promo?.code ?? "Промокод";
  return <PromoDrawer open={visible} title={title} onClose={close} busy={busy}>
    <PromoDrawerBody>
      {issue && <Alert severity={issue.uncertain ? "warning" : "error"}>
        {issue.text}
        {issue.uncertain && <Button fullWidth disabled={fetching || busy} onClick={onRefresh}>Проверить данные</Button>}
      </Alert>}
      {missing ? <Alert severity="info">Промокод не найден.</Alert>
        : <RequestFeedback pending={pending} error={readError} retry={onRefresh} />}
      {promo && (confirming ? <Stack spacing={1.5}>
        <Alert severity="warning">Подтвердите удаление промокода {promo.code}.</Alert>
        <Button color="error" variant="contained" disabled={blocked} onClick={() => { setConfirming(false); onDelete(); }}>Подтвердить удаление</Button>
        <Button variant="outlined" onClick={close}>Отмена</Button>
      </Stack> : <>
        <Stack direction="row" justifyContent="space-between" alignItems="center" gap={1}>
          <Typography color="text.secondary" fontWeight={600}>ID #{promo.id}</Typography>
          <Stack direction="row" alignItems="center" gap={1}>
            <PromoStatusChip status={promo.status} />
            <IconButton aria-label={`Копировать промокод ${promo.code}`} onClick={() => onCopy(promo.code)} sx={{ border: 1, borderColor: "divider", borderRadius: 1.25 }}><ContentCopy fontSize="small" /></IconButton>
          </Stack>
        </Stack>
        <PromoSection title="Условия применения">
          <Box component="dl" sx={{ m: 0, "& > div": { display: "grid", gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)", alignItems: "start", gap: 1, py: 0.75, borderBottom: 1, borderColor: "divider" }, "& > div:last-of-type": { borderBottom: 0 }, "& dt": { color: "text.secondary", fontSize: 13 }, "& dd": { m: 0, textAlign: "right", fontWeight: 600, fontSize: 14, overflowWrap: "anywhere" } }}>
            <div><dt>Фиксированная скидка</dt><dd>{formatPromoMoney(promo.discountAmount, promo.currency)}</dd></div>
            <div><dt>Минимальная сумма товаров</dt><dd>{formatPromoMoney(promo.minGoodsAmount, promo.currency)}</dd></div>
            <div><dt>Валюта</dt><dd>{promo.currency}</dd></div>
            <div><dt>Продавец</dt><dd>{seller.isSuccess && seller.data?.id === promo.sellerId && seller.data.login ? `${seller.data.login} ` : ""}#{promo.sellerId}</dd></div>
            <div><dt>Действует до (МСК)</dt><dd>{formatPromoExpiry(promo.expiresAt)}</dd></div>
          </Box>
        </PromoSection>
        <PromoSection title="Управление">
          {(promo.status === "ACTIVE" || (promo.status === "DISABLED" && !expired)) && <Button variant="outlined" color="inherit" disabled={blocked}
            onClick={() => onStatus(promo.status === "DISABLED")}>{promo.status === "ACTIVE" ? "Отключить" : "Включить"}</Button>}
          <Button variant="outlined" color="error" disabled={blocked} onClick={() => setConfirming(true)}>Удалить</Button>
        </PromoSection>
      </>)}
    </PromoDrawerBody>
  </PromoDrawer>;
}
