"use client";

import { useCallback, useRef, useState } from "react";
import { Alert, Box, Button, Divider, Stack, TextField } from "@mui/material";
import { Add, Refresh } from "@mui/icons-material";
import { promoStatuses, type CreatePromoCode, type PromoStatus } from "@/entities/promo-code";
import { parsePositiveSafeInteger, useUnsavedChanges } from "@/shared/lib";
import { AdminPageHeader, AdminPagination, AdminWorkspaceFilters, AdminWorkspaceSurface } from "@/shared/ui/admin-workspace";
import { usePrivateScope } from "@/shared/lib/query";
import { ApiError } from "@/shared/lib/errorHandler";
import { RequestFeedback } from "@/shared/ui/request-feedback";
import { useNotification } from "@/shared/ui/notification";
import { useAdminPromoCodes } from "../model/useAdminPromoCodes";
import { usePromoExpiry } from "../model/usePromoExpiry";
import type { PromoCreationAttempt } from "../model/promoCreationRecovery";
import { AdminPromoCreateDialog } from "./AdminPromoCreateDialog";
import { AdminPromoList } from "./AdminPromoList";
import { AdminPromoDetails, promoStatusLabel } from "./AdminPromoDetails";

const pageSize = 20;
const narrow = "@container (max-width: 700px)";
const queues: ReadonlyArray<{ label: string; status?: PromoStatus }> = [
  { label: "Все" }, { label: "Активные", status: "ACTIVE" },
  { label: "Отключённые", status: "DISABLED" }, { label: "Истёкшие", status: "EXPIRED" },
];

export function AdminPromoCodes() {
  const scope = usePrivateScope();
  const workspace = useRef<HTMLDivElement>(null);
  const { showNotification } = useNotification();
  const [filters, setFilters] = useState<{ sellerId?: number; status?: PromoStatus; page: number; size: number }>({ page: 0, size: pageSize });
  const [sellerInput, setSellerInput] = useState("");
  const [invalidSeller, setInvalidSeller] = useState(false);
  const [id, setId] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [issues, setIssues] = useState<Record<number, { text: string; uncertain: boolean }>>({});
  const issue = id === null ? null : issues[id] ?? null;
  const { list, detail, run, allowed, forbidden, refreshLists, retryAccess, creation, checkCreation, cancelCreationRead, acknowledgeCreation } = useAdminPromoCodes(filters, id);
  function setIssue(value: { text: string; uncertain: boolean } | null) {
    if (id === null || !scope.isCurrent()) return;
    setIssues(previous => {
      const next = { ...previous };
      if (value) next[id] = value;
      else delete next[id];
      return next;
    });
  }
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

  function statusFilter(status?: PromoStatus) {
    setFilters(current => ({ ...current, status, page: 0 }));
  }

  function closeDetails() {
    const detailId = id;
    setId(null);
    requestAnimationFrame(() => {
      if (!scope.isCurrent()) return;
      const trigger = workspace.current?.querySelector<HTMLButtonElement>(`[data-admin-promo-open="${detailId}"]`);
      (trigger ?? workspace.current)?.focus({ preventScroll: true });
    });
  }

  async function copyCode(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      if (scope.isCurrent()) showNotification("Код промокода скопирован", "success");
    } catch {
      if (scope.isCurrent()) showNotification("Не удалось скопировать код промокода", "error");
    }
  }

  async function create(input: CreatePromoCode, draft: PromoCreationAttempt["draft"], seller: PromoCreationAttempt["seller"]) {
    if (creation) return { error: new Error("Создание ожидает проверки"), uncertain: true };
    setBusy(true);
    setNotice("");
    try {
      const result = await run({ kind: "create", input, draft, seller });
      if (!result.ok) return result;
      if (!scope.isCurrent()) return undefined;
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
        closeDetails();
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
  const filtered = !!filters.sellerId || !!filters.status || !!sellerInput;
  return <Stack ref={workspace} tabIndex={-1} spacing={1.5} minWidth={0} sx={{ containerType: "inline-size" }}>
    <Box sx={{ [narrow]: { "& > .MuiStack-root": { flexDirection: "column", alignItems: "stretch" } } }}>
      <AdminPageHeader title="Промокоды" action={visible && <Stack direction="row" gap={1} flexWrap="wrap" sx={{ "& .MuiButton-root": { minHeight: 44, px: 1.25, fontSize: { xs: 12, sm: 14 } } }}>
        <Button variant="outlined" color="inherit" startIcon={<Refresh />} aria-label="Обновить список" disabled={list.isFetching || busy} onClick={() => void list.refetch()}>Обновить</Button>
        <Button variant="contained" startIcon={<Add />} disabled={busy} onClick={() => setCreating(true)}>Создать промокод</Button>
      </Stack>} />
    </Box>
    {forbidden && <Alert severity="error" action={<Button onClick={() => void retryAccess()} color="inherit">Проверить доступ</Button>}>
      Доступ к промокодам запрещён.
    </Alert>}
    {!visible && !forbidden && <RequestFeedback pending />}
    {visible && <AdminWorkspaceSurface>
      <AdminWorkspaceFilters>
        <Box role="group" aria-label="Быстрые очереди" sx={{ display: "flex", flexWrap: "wrap", gap: 0.75,
          [narrow]: { display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))" } }}>
          {queues.map(queue => <Button key={queue.label} variant={filters.status === queue.status ? "contained" : "outlined"}
            color={filters.status === queue.status ? "primary" : "inherit"} aria-pressed={filters.status === queue.status}
            onClick={() => statusFilter(queue.status)} sx={{ borderColor: "divider", minHeight: 44, minWidth: 0, px: 1.5 }}>{queue.label}</Button>)}
        </Box>
        <Divider />
        <Box sx={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) minmax(160px, .7fr) auto", gap: 1, alignItems: "start",
          [narrow]: { gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)", "& > form": { display: "contents" }, "& .seller-field": { gridColumn: "1 / -1" } },
          "& .MuiInputBase-root": { minHeight: 44, minWidth: 0 } }}>
          <Stack component="form" direction="row" gap={1} onSubmit={(event) => {
            event.preventDefault();
            const value = sellerInput.trim();
            const sellerId = parsePositiveSafeInteger(value);
            if (value && sellerId === null) { setInvalidSeller(true); return; }
            sellerFilter(sellerId ?? undefined);
          }}>
            <TextField className="seller-field" label="ID продавца" value={sellerInput} onChange={(event) => { setSellerInput(event.target.value); setInvalidSeller(false); }}
              error={invalidSeller} helperText={invalidSeller ? "Введите положительный ID" : null} inputProps={{ inputMode: "numeric" }} size="small" fullWidth />
            <Button type="submit" variant="contained" aria-label="Применить продавца" sx={{ flexShrink: 0, minHeight: 44 }}>Применить</Button>
          </Stack>
          <TextField label="Статус" value={filters.status ?? ""} select SelectProps={{ native: true }} InputLabelProps={{ shrink: true }}
            size="small" fullWidth onChange={event => statusFilter((event.target.value || undefined) as PromoStatus | undefined)}>
            <option value="" aria-label="Все статусы">Все статусы</option>
            {promoStatuses.map(status => <option key={status} value={status} aria-label={promoStatusLabel[status]}>{promoStatusLabel[status]}</option>)}
          </TextField>
          {filtered && <Button onClick={() => { sellerFilter(); setFilters({ page: 0, size: pageSize }); }}
            sx={{ [narrow]: { gridColumn: "1 / -1", justifySelf: "start" } }}>Сбросить фильтры</Button>}
        </Box>
      </AdminWorkspaceFilters>
      {notice && <Alert severity="success">{notice}</Alert>}
      {creation && !creating && <Alert severity="warning" action={<Button color="inherit" onClick={() => setCreating(true)}>Открыть форму</Button>}>
        Сохранена операция создания промокода {creation.input.code}. Проверьте результат.
      </Alert>}
      <RequestFeedback pending={list.isPending} error={list.error} retry={() => void list.refetch()} />
      {list.isSuccess && rows.length === 0 && <Alert severity="info">
        {filters.page === 0 ? "Промокоды не найдены." : "На этой странице промокодов нет. Вернитесь на предыдущую."}
      </Alert>}
      {rows.length > 0 && <AdminPromoList rows={rows} onOpen={setId} onCopy={code => void copyCode(code)} />}
      <Divider />
      <AdminPagination page={filters.page} previousDisabled={filters.page === 0} nextDisabled={list.isFetching || rows.length < pageSize} onPageChange={pageTo} />
    </AdminWorkspaceSurface>}
    <AdminPromoCreateDialog open={visible && creating} busy={busy} onClose={() => setCreating(false)} onCreate={create}
      recovery={visible ? creation : null} onCheck={() => void checkCreation()} onCancelCheck={cancelCreationRead} onFound={() => {
        const foundId = acknowledgeCreation();
        if (foundId === undefined) return false;
        setCreating(false);
        setId(foundId);
        void refreshLists();
        return true;
      }} onInspect={(sellerId) => {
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
      onExpiry={refreshExpiry} onClose={closeDetails}
      onStatus={(enabled) => void change(enabled)} onDelete={() => void change()} onCopy={code => void copyCode(code)} />}
  </Stack>;
}
