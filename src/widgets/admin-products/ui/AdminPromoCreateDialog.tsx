"use client";

import { useRef, useState } from "react";
import { Alert, Box, Button, Stack, TextField, Typography } from "@mui/material";
import { useForm, useWatch, type SubmitHandler } from "react-hook-form";
import { normalizePromoCode, parsePromoAmount, parsePromoExpiry, promoCurrencies, type CreatePromoCode, type PromoCurrency } from "@/entities/promo-code";
import { userApi, type UserFindModel } from "@/entities/user";
import { parsePositiveSafeInteger, useUnsavedChanges } from "@/shared/lib";
import { ApiError } from "@/shared/lib/errorHandler";
import { usePrivateScope } from "@/shared/lib/query";
import { PromoDrawer, PromoDrawerBody, PromoSection } from "./PromoDrawer";
import { formatPromoMoney } from "../model/formatPromoMoney";
import type { PromoCreationAttempt } from "../model/promoCreationRecovery";

type Fields = Omit<CreatePromoCode, "sellerId"> & { sellerId: string };
type Seller = Pick<UserFindModel, "id" | "login"> & { found: boolean };
type Outcome = { error: unknown; uncertain: boolean };

const defaults: Fields = { code: "", sellerId: "", currency: "RUB", minGoodsAmount: "", discountAmount: "", expiresAt: "" };

export function AdminPromoCreateDialog({ open, busy, onClose, onCreate, onInspect, recovery, onCheck, onCancelCheck, onFound }: {
  open: boolean;
  busy: boolean;
  onClose: () => void;
  onCreate: (input: CreatePromoCode, draft: Fields, seller: Seller) => Promise<Outcome | undefined>;
  onInspect: (sellerId: number) => void;
  recovery: PromoCreationAttempt | null;
  onCheck: () => void;
  onCancelCheck: () => void;
  onFound: () => boolean;
}) {
  const scope = usePrivateScope();
  const { control, register, handleSubmit, getValues, setError, clearErrors, reset, formState: { errors, isDirty, isSubmitting } } =
    useForm<Fields>({ defaultValues: recovery?.draft ?? defaults });
  const [seller, setSeller] = useState<Seller | null>(recovery?.seller ?? null);
  const [candidate, setCandidate] = useState<Seller | null>(null);
  const [searching, setSearching] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>();
  const searchAttempt = useRef(0);
  const submitLock = useRef(false);
  const saving = busy || isSubmitting;
  const guard = useUnsavedChanges(isDirty, saving && open);

  function clearForm() {
    searchAttempt.current++;
    setCandidate(null);
    setSeller(null);
    setSearching(false);
    setOutcome(undefined);
    reset(defaults);
    guard.markSaved();
  }

  function close() {
    if (saving) return;
    if (recovery) onCancelCheck();
    else {
      if (!guard.confirmLeave()) return;
      clearForm();
    }
    onClose();
  }

  async function findSeller() {
    const id = parsePositiveSafeInteger(getValues("sellerId").trim());
    if (id === null) {
      setError("sellerId", { message: "Введите положительный ID участника" });
      return;
    }
    const attempt = ++searchAttempt.current;
    const current = () => scope.isCurrent() && attempt === searchAttempt.current;
    clearErrors("sellerId");
    setSearching(true);
    setCandidate(null);
    setSeller(null);
    try {
      const matches = (await userApi.getUserByParams(id)).filter((record) => record.id === id);
      if (!current()) return;
      if (matches.length === 1 && typeof matches[0].login === "string") setCandidate({ id, login: matches[0].login, found: true });
      else if (matches.length === 0) setCandidate({ id, login: "", found: false });
      else setError("sellerId", { message: "Поиск вернул неоднозначные данные. Повторите поиск" });
    } catch {
      if (current()) setError("sellerId", { message: "Ошибка поиска. Попробуйте найти участника снова" });
    } finally {
      if (current()) setSearching(false);
    }
  }

  const create: SubmitHandler<Fields> = async (fields) => {
    if (submitLock.current || recovery || outcome?.uncertain) return;
    const code = normalizePromoCode(fields.code);
    const minGoodsAmount = parsePromoAmount(fields.minGoodsAmount, false);
    const discountAmount = parsePromoAmount(fields.discountAmount, true);
    const expiresAt = parsePromoExpiry(fields.expiresAt);
    if (!expiresAt) {
      setError("expiresAt", { message: "Укажите существующие дату и время в будущем" });
      return;
    }
    if (!seller || !code || minGoodsAmount === null || discountAmount === null) return;
    submitLock.current = true;
    try {
      const result = await onCreate({ code, sellerId: seller.id, currency: fields.currency, minGoodsAmount, discountAmount, expiresAt }, fields, seller);
      if (!scope.isCurrent()) return;
      if (!result) {
        clearForm();
        return;
      }
      const error = result.error;
      if (!result.uncertain && error instanceof ApiError) {
        if (error.isStatus(409) && error.isCode("PROMO_CODE_DUPLICATE")) {
          setError("code", { message: "Промокод с таким кодом уже существует" }, { shouldFocus: true });
          return;
        }
        if (error.isCode("PARTICIPANT_NOT_FOUND")) {
          setSeller(null);
          setCandidate(null);
          setError("sellerId", { message: "Продавец не найден. Проверьте ID" });
          return;
        }
      }
      setOutcome(result);
    } finally {
      submitLock.current = false;
    }
  };

  const code = register("code", { validate: (value) => !!normalizePromoCode(value) || "От 1 до 64 латинских букв, цифр, дефисов или подчёркиваний" });
  const sellerId = register("sellerId", {
    validate: (value) => (seller !== null && seller.id === parsePositiveSafeInteger(value.trim())) || "Найдите и выберите участника",
  });
  const currency = register("currency", { validate: (value) => promoCurrencies.includes(value as PromoCurrency) });
  const minimum = register("minGoodsAmount", { validate: (value) => parsePromoAmount(value, false) !== null || "От 0, до 17 цифр в целой части и 2 в дробной" });
  const discount = register("discountAmount", { validate: (value) => parsePromoAmount(value, true) !== null || "Больше 0, до 17 цифр в целой части и 2 в дробной" });
  const expiry = register("expiresAt", { validate: (value) => !!parsePromoExpiry(value) || "Укажите существующие дату и время в будущем" });
  const locked = saving || !!recovery || !!outcome?.uncertain;
  const [previewCurrency, previewDiscount, previewMinimum] = useWatch({ control, name: ["currency", "discountAmount", "minGoodsAmount"] });
  const validDiscount = parsePromoAmount(previewDiscount ?? "", true);
  const validMinimum = parsePromoAmount(previewMinimum ?? "", false);
  const preview = validDiscount !== null && validMinimum !== null && promoCurrencies.includes(previewCurrency);
  const result = recovery?.result;

  return <PromoDrawer open={open} title="Создать промокод" onClose={close} busy={saving}>
    <Box component="form" sx={{ display: "flex", flexDirection: "column", flex: "1 1 0", minHeight: 0 }} onSubmit={(event) => {
      if (locked) { event.preventDefault(); return; }
      setOutcome(undefined);
      void handleSubmit(create)(event);
    }} noValidate>
      <PromoDrawerBody>
          {recovery && !saving && <Alert severity="warning" sx={{ overflowWrap: "anywhere" }}>
            Результат создания неизвестен. Повторная отправка заблокирована.
            <Typography fontSize={13} fontWeight={600}>{recovery.input.code} · продавец #{recovery.input.sellerId}</Typography>
            <Stack spacing={0.75} sx={{ mt: 1 }}>
              <Button variant="outlined" disabled={recovery.busy} onClick={onCheck}>{recovery.busy ? "Проверяем…" : "Проверить создание"}</Button>
              {recovery.busy && <Button onClick={onCancelCheck}>Отменить проверку</Button>}
              <Button disabled={recovery.busy} onClick={() => onInspect(recovery.input.sellerId)}>Проверить список</Button>
            </Stack>
          </Alert>}
          {result && <Alert severity={result.kind === "found" ? "success" : "warning"} sx={{ overflowWrap: "anywhere" }}>
            {result.kind === "found" ? <>
              Найден промокод {result.promo.code} (ID #{result.promo.id}) с совпадающими условиями. Связь с исходным POST не подтверждена.
              <Button fullWidth onClick={() => { if (onFound()) clearForm(); }}>Открыть найденный промокод</Button>
            </> : result.kind === "conflict" ? "Найдена конфликтующая запись. Повторное создание заблокировано."
              : result.kind === "missing" ? "Промокод не найден. Результат создания остаётся неизвестным."
              : result.kind === "incomplete" ? "Выборка неполная или неоднозначная. Повторите контрольное чтение."
              : "Контрольное чтение не завершено. Повторите проверку."}
          </Alert>}
          {outcome && !outcome.uncertain && <Alert severity="error">
            {outcome.error instanceof ApiError && outcome.error.isCode("PROMO_CODE_INVALID")
                ? "Сервер отклонил условия промокода. Проверьте введённые значения."
                : "Не удалось создать промокод. Проверьте введённые данные или попробуйте позже."}
          </Alert>}
          <PromoSection title="Основная информация">
          <TextField size="small" id="promo-code" label="Код" {...code} inputRef={code.ref} error={!!errors.code} helperText={errors.code?.message} disabled={locked} />
          <Stack direction="row" spacing={1} alignItems="flex-start">
            <TextField id="promo-seller" label="ID продавца" {...sellerId} inputRef={sellerId.ref} error={!!errors.sellerId}
              onChange={(event) => {
                void sellerId.onChange(event);
                searchAttempt.current++;
                setSearching(false);
                setSeller(null);
                setCandidate(null);
              }}
              size="small" helperText={errors.sellerId?.message} disabled={locked} fullWidth inputProps={{ inputMode: "numeric" }} />
            <Button variant="contained" aria-label="Найти продавца" onClick={() => void findSeller()} disabled={locked || searching} sx={{ flexShrink: 0 }}>{searching ? "Ищем…" : "Найти"}</Button>
          </Stack>
          {candidate && !seller && <Stack spacing={1}>
            {!candidate.found && <Typography color="text.secondary">В поиске активных участников этот ID не найден. Сервер проверит его при создании.</Typography>}
            <Button variant="outlined" disabled={locked} onClick={() => { setSeller(candidate); clearErrors("sellerId"); }}>
              {candidate.found ? `Выбрать ${candidate.login || "участника"} (ID ${candidate.id})` : `Использовать ID ${candidate.id}`}
            </Button>
          </Stack>}
          {seller && <Typography fontSize={13} fontWeight={600} sx={{ bgcolor: "#f4f4f7", borderRadius: 1, p: 1, overflowWrap: "anywhere" }}>
            {seller.login ? `Выбран продавец ${seller.login} (ID ${seller.id})` : `Выбран продавец с ID ${seller.id}`}
          </Typography>}
          </PromoSection>
          <PromoSection title="Условия применения">
          <TextField size="small" id="promo-currency" label="Валюта" select SelectProps={{ native: true }} defaultValue={recovery?.input.currency ?? "RUB"}
            {...currency} inputRef={currency.ref} disabled={locked} InputLabelProps={{ shrink: true }}>
            {promoCurrencies.map((value) => <option key={value} value={value} aria-label={value}>{value}</option>)}
          </TextField>
          <TextField size="small" id="promo-discount" label="Фиксированная скидка" {...discount} inputRef={discount.ref}
            error={!!errors.discountAmount} helperText={errors.discountAmount?.message} inputProps={{ inputMode: "decimal" }} disabled={locked} />
          <TextField size="small" id="promo-minimum" label="Минимальная сумма товаров" {...minimum} inputRef={minimum.ref}
            error={!!errors.minGoodsAmount} helperText={errors.minGoodsAmount?.message} inputProps={{ inputMode: "decimal" }} disabled={locked} />
          </PromoSection>
          <PromoSection title="Срок действия">
          <TextField size="small" id="promo-expiry" label="Окончание действия (МСК, UTC+03:00)" type="datetime-local" {...expiry} inputRef={expiry.ref}
            error={!!errors.expiresAt} helperText={errors.expiresAt?.message} InputLabelProps={{ shrink: true }} disabled={locked} />
          </PromoSection>
          {preview && <Typography fontSize={13} fontWeight={600} sx={{ bgcolor: "#fce4f1", borderRadius: 1.5, p: 1.25, overflowWrap: "anywhere" }}>
            Скидка {formatPromoMoney(validDiscount, previewCurrency)} {/[1-9]/.test(validMinimum)
              ? `при сумме товаров от ${formatPromoMoney(validMinimum, previewCurrency)}`
              : "без минимального порога"}
          </Typography>}
      </PromoDrawerBody>
      <Stack direction="row" gap={1} justifyContent="flex-end" sx={{ p: 1.5, borderTop: 1, borderColor: "divider", flexShrink: 0 }}>
        <Button variant="outlined" color="inherit" onClick={close} disabled={saving}>{recovery ? "Закрыть форму" : "Отмена"}</Button>
        <Button type="submit" variant="contained" disabled={locked}>{saving ? "Создаём…" : "Создать промокод"}</Button>
      </Stack>
    </Box>
  </PromoDrawer>;
}
