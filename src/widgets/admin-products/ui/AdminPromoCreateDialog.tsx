"use client";

import { useRef, useState } from "react";
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField, Typography } from "@mui/material";
import { useForm, type SubmitHandler } from "react-hook-form";
import { normalizePromoCode, parsePromoAmount, parsePromoExpiry, promoCurrencies, type CreatePromoCode, type PromoCurrency } from "@/entities/promo-code";
import { userApi, type UserFindModel } from "@/entities/user";
import { parsePositiveSafeInteger, useUnsavedChanges } from "@/shared/lib";
import { ApiError } from "@/shared/lib/errorHandler";
import { usePrivateScope } from "@/shared/lib/query";

type Fields = Omit<CreatePromoCode, "sellerId"> & { sellerId: string };
type Seller = Pick<UserFindModel, "id" | "login"> & { found: boolean };
type Outcome = { error: unknown; uncertain: boolean };

const defaults: Fields = { code: "", sellerId: "", currency: "RUB", minGoodsAmount: "", discountAmount: "", expiresAt: "" };

export function AdminPromoCreateDialog({ open, busy, onClose, onCreate, onInspect }: {
  open: boolean;
  busy: boolean;
  onClose: () => void;
  onCreate: (input: CreatePromoCode) => Promise<Outcome | undefined>;
  onInspect: (sellerId: number) => void;
}) {
  const scope = usePrivateScope();
  const { register, handleSubmit, getValues, setError, clearErrors, reset, formState: { errors, isDirty, isSubmitting } } =
    useForm<Fields>({ defaultValues: defaults });
  const [seller, setSeller] = useState<Seller | null>(null);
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
    reset();
    guard.markSaved();
  }

  function close() {
    if (saving || !guard.confirmLeave()) return;
    clearForm();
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
      if (matches.length === 1) setCandidate({ id, login: matches[0].login, found: true });
      else if (matches.length === 0) setCandidate({ id, login: "", found: false });
      else setError("sellerId", { message: "Поиск вернул несколько участников с таким ID. Повторите поиск" });
    } catch {
      if (current()) setError("sellerId", { message: "Ошибка поиска. Попробуйте найти участника снова" });
    } finally {
      if (current()) setSearching(false);
    }
  }

  const create: SubmitHandler<Fields> = async (fields) => {
    if (submitLock.current || outcome?.uncertain) return;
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
      const result = await onCreate({ code, sellerId: seller.id, currency: fields.currency, minGoodsAmount, discountAmount, expiresAt });
      if (!scope.isCurrent()) return;
      if (!result) {
        clearForm();
        return;
      }
      const error = result.error;
      if (error instanceof ApiError) {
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
  const locked = saving || !!outcome?.uncertain;

  return <Dialog open={open} onClose={close} fullWidth maxWidth="sm" aria-labelledby="promo-create-title"
    sx={{ "& .MuiButton-root": { minHeight: 44, overflowWrap: "anywhere" } }}>
    <form onSubmit={(event) => {
      if (locked) { event.preventDefault(); return; }
      setOutcome(undefined);
      void handleSubmit(create)(event);
    }} noValidate>
      <DialogTitle id="promo-create-title">Создать промокод</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          {outcome && <Alert severity={outcome.uncertain ? "warning" : "error"}>
            {outcome.uncertain ? "Результат создания неизвестен. Проверьте список промокодов этого продавца перед новой попыткой."
              : outcome.error instanceof ApiError && outcome.error.isCode("PROMO_CODE_INVALID")
                ? "Сервер отклонил условия промокода. Проверьте введённые значения."
                : "Не удалось создать промокод. Проверьте введённые данные или попробуйте позже."}
          </Alert>}
          <TextField id="promo-code" label="Код" {...code} inputRef={code.ref} error={!!errors.code} helperText={errors.code?.message} disabled={locked} />
          <Stack direction={{ xs: "column", sm: "row" }} spacing={1} alignItems={{ sm: "flex-start" }}>
            <TextField id="promo-seller" label="ID продавца" {...sellerId} inputRef={sellerId.ref} error={!!errors.sellerId}
              onChange={(event) => {
                void sellerId.onChange(event);
                searchAttempt.current++;
                setSearching(false);
                setSeller(null);
                setCandidate(null);
              }}
              helperText={errors.sellerId?.message} disabled={locked} fullWidth inputProps={{ inputMode: "numeric" }} />
            <Button onClick={() => void findSeller()} disabled={locked || searching} sx={{ flexShrink: 0 }}>{searching ? "Ищем…" : "Найти продавца"}</Button>
          </Stack>
          {candidate && !seller && <Stack spacing={1}>
            {!candidate.found && <Typography color="text.secondary">В поиске активных участников этот ID не найден. Сервер проверит его при создании.</Typography>}
            <Button variant="outlined" disabled={locked} onClick={() => { setSeller(candidate); clearErrors("sellerId"); }}>
              {candidate.found ? `Выбрать ${candidate.login || "участника"} (ID ${candidate.id})` : `Использовать ID ${candidate.id}`}
            </Button>
          </Stack>}
          {seller && <Typography color="text.secondary">
            {seller.login ? `Выбран продавец ${seller.login} (ID ${seller.id})` : `Выбран продавец с ID ${seller.id}`}
          </Typography>}
          <TextField id="promo-currency" label="Валюта" select SelectProps={{ native: true }} defaultValue="RUB"
            {...currency} inputRef={currency.ref} disabled={locked} InputLabelProps={{ shrink: true }}>
            {promoCurrencies.map((value) => <option key={value} value={value} aria-label={value}>{value}</option>)}
          </TextField>
          <TextField id="promo-minimum" label="Минимальная сумма товаров" {...minimum} inputRef={minimum.ref}
            error={!!errors.minGoodsAmount} helperText={errors.minGoodsAmount?.message} inputProps={{ inputMode: "decimal" }} disabled={locked} />
          <TextField id="promo-discount" label="Фиксированная скидка" {...discount} inputRef={discount.ref}
            error={!!errors.discountAmount} helperText={errors.discountAmount?.message} inputProps={{ inputMode: "decimal" }} disabled={locked} />
          <TextField id="promo-expiry" label="Окончание действия (МСК, UTC+03:00)" type="datetime-local" {...expiry} inputRef={expiry.ref}
            error={!!errors.expiresAt} helperText={errors.expiresAt?.message} InputLabelProps={{ shrink: true }} disabled={locked} />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2, flexWrap: "wrap" }}>
        <Button onClick={close} disabled={saving}>Отмена</Button>
        {outcome?.uncertain && seller ? <>
          <Button onClick={() => onInspect(seller.id)}>Проверить список</Button>
          <Button onClick={() => setOutcome(undefined)}>Продолжить редактирование</Button>
        </> : <Button type="submit" variant="contained" disabled={locked}>{saving ? "Создаём…" : "Создать"}</Button>}
      </DialogActions>
    </form>
  </Dialog>;
}
