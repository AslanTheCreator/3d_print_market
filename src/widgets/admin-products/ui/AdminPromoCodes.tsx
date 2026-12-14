"use client";

import { useCallback, useState } from "react";
import { Alert, Box, Button, Paper, Stack, TextField, Typography } from "@mui/material";
import { promoStatuses, type CreatePromoCode, type PromoStatus } from "@/entities/promo-code";
import { parsePositiveSafeInteger, useUnsavedChanges } from "@/shared/lib";
import { ApiError } from "@/shared/lib/errorHandler";
import { RequestFeedback } from "@/shared/ui/request-feedback";
import { useAdminPromoCodes } from "../model/useAdminPromoCodes";
import { usePromoExpiry } from "../model/usePromoExpiry";
import { AdminPromoCreateDialog } from "./AdminPromoCreateDialog";
import { AdminPromoDetails, formatPromoExpiry, PromoStatusChip, promoStatusLabel } from "./AdminPromoDetails";

const pageSize = 20;
const columns = ["Код", "Продавец", "Валюта", "Минимум", "Скидка", "Окончание (МСК)", "Статус", "Действия"];
const grid = { gridTemplateColumns: { xs: "minmax(0, 1fr) minmax(0, 1fr)", lg: "1.3fr repeat(2, .65fr) repeat(3, 1fr) 1fr auto" },
  gap: 1.5, alignItems: "center", p: 2 };

export function AdminPromoCodes() {
  const [filters, setFilters] = useState<{ sellerId?: number; status?: PromoStatus; page: number; size: number }>({ page: 0, size: pageSize });
  const [sellerInput, setSellerInput] = useState("");
  const [invalidSeller, setInvalidSeller] = useState(false);
  const [id, setId] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [issue, setIssue] = useState<{ text: string; uncertain: boolean } | null>(null);
  const { list, detail, run, allowed, forbidden, refreshLists, retryAccess } = useAdminPromoCodes(filters, id);
  const { refetch: refetchDetail } = detail;
  const { refetch: refetchList } = list;
  const refreshExpiry = useCallback(() => { void refetchDetail(); }, [refetchDetail]);
  const refreshListExpiry = useCallback(() => { void refetchList(); }, [refetchList]);
  useUnsavedChanges(false, busy && !creating);

  function pageTo(page: number) {
    setFilters((current) => ({ ...current, page }));
  }

  function sellerFilter(sellerId?: number) {
    setSellerInput(sellerId ? String(sellerId) : "");
    setInvalidSeller(false);
    setFilters((current) => ({ ...current, sellerId, page: 0 }));
  }

  async function create(input: CreatePromoCode) {
    setBusy(true);
    setNotice("");
    try {
      const result = await run({ kind: "create", input });
      if (!result.ok) return result;
      setCreating(false);
      if (result.promo) setId(result.promo.id);
      void refreshLists();
      return undefined;
    } finally { setBusy(false); }
  }

  async function change(enabled?: boolean) {
    if (!detail.isSuccess || busy || issue?.uncertain) return;
    const promo = detail.data;
    setBusy(true);
    setIssue(null);
    setNotice("");
    try {
      const result = await run(enabled === undefined ? { kind: "delete", id: promo.id }
        : { kind: "status", id: promo.id, enabled, expiresAt: promo.expiresAt });
      if (!result.ok) {
        const error = result.error;
        setIssue({ uncertain: result.uncertain, text: result.uncertain
          ? "Результат операции неизвестен. Запросите актуальные данные перед повторной попыткой."
          : error instanceof ApiError && error.isCode("PROMO_CODE_EXPIRED") ? "Срок действия промокода истёк."
          : error instanceof ApiError && (error.isCode("PROMO_CODE_NOT_FOUND") || error.isStatus(404)) ? "Промокод не найден."
          : "Не удалось выполнить операцию. Попробуйте позже." });
        return;
      }
      if (enabled === undefined) {
        setId(null);
        setNotice(`Промокод ${promo.code} удалён.`);
      }
      if (result.pageEmptied && filters.page > 0) pageTo(filters.page - 1);
      void refreshLists();
    } finally { setBusy(false); }
  }

  const visible = allowed && !forbidden;
  const rows = list.isSuccess && visible ? list.data : [];
  const nextExpiry = rows.reduce<number | undefined>((earliest, promo) => {
    if (promo.status === "EXPIRED") return earliest;
    const expiry = Date.parse(promo.expiresAt);
    return earliest === undefined ? expiry : Math.min(earliest, expiry);
  }, undefined);
  usePromoExpiry(nextExpiry, refreshListExpiry);
  return <Stack spacing={2.5}>
    <Typography component="h1" variant="h4">Промокоды</Typography>
    {forbidden && <Alert severity="error" action={<Button onClick={() => void retryAccess()} color="inherit">Проверить доступ</Button>}>
      Доступ к промокодам запрещён.
    </Alert>}
    {visible && <>
      <Stack direction={{ xs: "column", sm: "row" }} gap={1} justifyContent="flex-end">
        <Button disabled={list.isFetching || busy} onClick={() => void list.refetch()}>Обновить список</Button>
        <Button variant="contained" disabled={busy} onClick={() => setCreating(true)}>Создать промокод</Button>
      </Stack>
      <Stack direction={{ xs: "column", md: "row" }} gap={1} alignItems={{ md: "flex-start" }}>
        <Stack component="form" direction={{ xs: "column", sm: "row" }} gap={1} onSubmit={(event) => {
          event.preventDefault();
          const value = sellerInput.trim();
          const sellerId = parsePositiveSafeInteger(value);
          if (value && sellerId === null) { setInvalidSeller(true); return; }
          sellerFilter(sellerId ?? undefined);
        }}>
          <TextField label="ID продавца" value={sellerInput} onChange={(event) => { setSellerInput(event.target.value); setInvalidSeller(false); }}
            error={invalidSeller} helperText={invalidSeller ? "Введите положительный ID" : null} inputProps={{ inputMode: "numeric" }}
            size="small" sx={{ "& .MuiInputBase-root": { minHeight: 44 } }} />
          <Button type="submit" variant="outlined">Применить продавца</Button>
        </Stack>
        <TextField label="Статус" value={filters.status ?? ""} select SelectProps={{ native: true }} InputLabelProps={{ shrink: true }}
          size="small" sx={{ "& .MuiInputBase-root": { minHeight: 44 } }}
          onChange={(event) => setFilters((current) => ({ ...current, status: (event.target.value || undefined) as PromoStatus | undefined, page: 0 }))}>
          <option value="" aria-label="Все статусы">Все статусы</option>
          {promoStatuses.map((status) => <option key={status} value={status} aria-label={promoStatusLabel[status]}>{promoStatusLabel[status]}</option>)}
        </TextField>
        <Button onClick={() => { sellerFilter(); setFilters({ page: 0, size: pageSize }); }}>Сбросить фильтры</Button>
      </Stack>
      {notice && <Alert severity="success">{notice}</Alert>}
      <RequestFeedback pending={list.isPending} error={list.error} retry={() => void list.refetch()} />
      {list.isSuccess && rows.length === 0 && <Alert severity="info">
        {filters.page === 0 ? "Промокоды не найдены." : "На этой странице промокодов нет. Вернитесь на предыдущую."}
      </Alert>}
      {rows.length > 0 && <Paper component="ul" aria-label="Список промокодов" variant="outlined" sx={{ listStyle: "none", m: 0, p: 0 }}>
        <Box component="li" aria-hidden="true" sx={{ ...grid, display: { xs: "none", lg: "grid" }, bgcolor: "action.hover", fontWeight: 700 }}>
          {columns.map((column) => <Box key={column}>{column}</Box>)}
        </Box>
        {rows.map((promo) => <Box component="li" key={promo.id} sx={{ ...grid, display: "grid", borderTop: 1, borderColor: "divider" }}>
          {[promo.code, `ID ${promo.sellerId}`, promo.currency, promo.minGoodsAmount, promo.discountAmount, formatPromoExpiry(promo.expiresAt),
            <PromoStatusChip key="status" status={promo.status} />].map((value, index) => <Box key={columns[index]} sx={{ minWidth: 0, overflowWrap: "anywhere" }}>
              <Typography component="span" variant="caption" color="text.secondary" sx={{ display: { xs: "block", lg: "none" } }}>{columns[index]}</Typography>
              {index === 0 ? <strong>{value}</strong> : value}
            </Box>)}
          <Button aria-label={`Открыть промокод ${promo.code}`} onClick={() => { setIssue(null); setId(promo.id); }}>Открыть</Button>
        </Box>)}
      </Paper>}
      <Stack aria-label="Страницы списка" direction="row" flexWrap="wrap" gap={1} alignItems="center" justifyContent="flex-end">
        <Button disabled={filters.page === 0} onClick={() => pageTo(filters.page - 1)}>Назад</Button>
        <Typography>Страница {filters.page + 1}</Typography>
        <Button disabled={list.isFetching || rows.length < pageSize} onClick={() => pageTo(filters.page + 1)}>Далее</Button>
      </Stack>
    </>}
    <AdminPromoCreateDialog open={visible && creating} busy={busy} onClose={() => setCreating(false)} onCreate={create} onInspect={(sellerId) => {
      sellerFilter(sellerId);
      setFilters((current) => ({ ...current, status: undefined }));
      setCreating(false);
      void refreshLists();
    }} />
    {id !== null && <AdminPromoDetails key={id} visible={visible && !creating} promo={detail.isSuccess ? detail.data : undefined}
      pending={detail.isPending} fetching={detail.isFetching} busy={busy} issue={issue} readError={detail.error}
      onRefresh={() => { void refetchDetail().then((result) => {
        if (result.isSuccess || (result.error instanceof ApiError && result.error.isStatus(404))) setIssue(null);
        void refreshLists();
      }); }}
      onExpiry={refreshExpiry} onClose={() => { setId(null); setIssue(null); }}
      onStatus={(enabled) => void change(enabled)} onDelete={() => void change()} />}
  </Stack>;
}
