"use client";
import type { ReactNode } from "react";
import { Controller, useForm } from "react-hook-form";
import { Alert, Box, Button, FormControl, FormControlLabel, FormHelperText, Radio, RadioGroup, Stack, TextField, Typography } from "@mui/material";
import { Launch } from "@mui/icons-material";
import { getAdminOrderCaseOutcomes, getSafeCaseTelegramUrl, type OrderCaseResolutionOutcome } from "@/entities/order";
import { useUnsavedChanges } from "@/shared/lib";
import type { useAdminCaseManagement } from "../model/useAdminCaseManagement";

const labels: Record<OrderCaseResolutionOutcome, string> = { BUYER: "В пользу покупателя", SELLER: "В пользу продавца", CANCELLED: "Отменить заказ", REJECTED: "Отклонить запрос отмены" };

type Slots = { feedback: ReactNode; resolution: ReactNode; telegram: ReactNode; showResolution: boolean };

export function AdminOrderCaseForms({ action, children }: { action: ReturnType<typeof useAdminCaseManagement>; children: (slots: Slots) => ReactNode }) {
  const { state, detail } = action;
  const resolution = useForm({ values: { comment: state.comment, outcome: state.outcome } });
  const telegram = useForm({ values: { url: state.url } });
  useUnsavedChanges(action.dirty, state.busy);
  const outcomes = detail.data ? getAdminOrderCaseOutcomes(detail.data) : [];
  const item = detail.data?.orderCase;
  const terminal = item?.state === "RESOLVED" || item?.outcome === "LEGACY";
  const settledResolution = state.attempt?.kind === "resolve" && state.attempt.status === "accepted" && state.attempt.checked && state.attempt.synced && !state.busy;
  const retainedResolution = !settledResolution && (!!state.comment || !!state.outcome || state.attempt?.kind === "resolve");
  const showResolution = state.initialized && (!terminal || retainedResolution);
  const retainedTelegram = state.url !== state.baselineUrl || !!state.telegramAttempt || (state.attempt?.kind === "telegram" && (!state.attempt.checked || !state.attempt.synced));
  const showTelegram = state.initialized && (item?.state !== "RESOLVED" || retainedTelegram);
  const savedLink = getSafeCaseTelegramUrl(item?.telegramUrl ?? "");
  const message = state.message.replace(/Повторная отправка заблокирована\. (?=[\s\S]*повторная отправка заблокирована\.)/i, "");
  const feedback = <Stack spacing={0.75} minWidth={0}>
    {state.message && <Alert role="status" severity={state.attempt?.status === "accepted" && state.attempt.checked && state.attempt.synced ? "success" : "warning"}>{message}</Alert>}
    {state.attempt && (!state.attempt.checked || !state.attempt.synced) && <Button variant="outlined" disabled={state.busy} onClick={() => void action.checkResult()} sx={{ alignSelf: "flex-start", minHeight: 44 }}>Проверить результат операции</Button>}
    {action.canContinueAfterTelegram && <Button variant="outlined" onClick={action.continueAfterTelegram} sx={{ alignSelf: "flex-start", minHeight: 44 }}>Продолжить рассмотрение</Button>}
    {state.telegramAttempt && <Alert severity="warning">Предыдущая запись Telegram-ссылки не подтверждена текущим значением. Её повтор заблокирован; решение принимается отдельно по актуальным деталям обращения.</Alert>}
  </Stack>;

  const resolutionForm = showResolution && <Stack component="form" aria-label="Решение обращения" spacing={1.25} onSubmit={resolution.handleSubmit(() => action.submit("resolve"))}>
    {!outcomes.length && <Typography variant="body2" color="text.secondary">Новое решение недоступно для этого обращения.</Typography>}
    <FormControl error={!!resolution.formState.errors.outcome} disabled={!action.canEdit || !outcomes.length}>
      <Controller name="outcome" control={resolution.control} rules={{ validate: value => (!!value && outcomes.includes(value)) || "Выберите допустимый исход" }}
        render={({ field }) => <RadioGroup {...field} aria-label="Исход" value={state.outcome} onChange={(event, value) => {
          const outcome = value as OrderCaseResolutionOutcome;
          field.onChange(event); action.edit({ outcome });
        }}>
          {[...new Set([...outcomes, ...(state.outcome ? [state.outcome] : [])])].map(value => <FormControlLabel key={value} value={value}
            disabled={!action.canEdit || !outcomes.includes(value)} control={<Radio size="small" />} label={labels[value]} sx={{ minHeight: 44, m: 0, "& .MuiFormControlLabel-label": { fontSize: 14, overflowWrap: "anywhere" } }} />)}
        </RadioGroup>} />
      {resolution.formState.errors.outcome?.message && <FormHelperText>{resolution.formState.errors.outcome.message}</FormHelperText>}
    </FormControl>
    <TextField label="Обоснование решения" required multiline minRows={3} size="small" disabled={!action.canEdit} error={!!resolution.formState.errors.comment} helperText={resolution.formState.errors.comment?.message}
      placeholder="Введите обоснование решения…" {...resolution.register("comment", { validate: value => !!value.trim() || "Напишите непустой комментарий решения", onChange: event => action.edit({ comment: event.target.value }) })} />
    <Alert severity="warning">Возврат денежных средств проводится вручную. Решение обращения не подтверждает возврат денег.</Alert>
    <Button type="submit" variant="contained" disabled={!action.canEdit || !state.outcome || !outcomes.includes(state.outcome) || !state.comment.trim()} sx={{ minHeight: 44 }}>{state.busy ? "Обработка обращения…" : "Принять решение"}</Button>
  </Stack>;
  const telegramSection = (item || showTelegram) && <Stack spacing={1} minWidth={0}>
    {savedLink ? <Button component="a" href={savedLink} target="_blank" rel="noopener noreferrer" endIcon={<Launch fontSize="small" />} sx={{ minHeight: 44, alignSelf: "flex-start" }}>Обсуждение в Telegram</Button>
      : <Typography variant="body2" color="text.secondary">{item?.telegramUrl ? "Сохранённая ссылка недоступна: допустимы только HTTPS-ссылки t.me или telegram.me." : "Ссылка на обсуждение не указана в доступных данных"}</Typography>}
    {showTelegram && <Stack component="form" aria-label="Ссылка обсуждения" spacing={1} onSubmit={telegram.handleSubmit(() => action.submit("telegram"))}>
      <TextField label="Telegram-ссылка" size="small" placeholder="https://t.me/…" disabled={!action.canEdit || !action.canEditTelegram} error={!!telegram.formState.errors.url} helperText={telegram.formState.errors.url?.message}
        {...telegram.register("url", { validate: value => !!getSafeCaseTelegramUrl(value.trim()) || "Укажите HTTPS-ссылку t.me или telegram.me", onChange: event => action.edit({ url: event.target.value }) })} />
      <Button type="submit" variant="outlined" disabled={!action.canEdit || !action.canEditTelegram || state.url === state.baselineUrl} sx={{ minHeight: 44, alignSelf: "flex-start" }}>Сохранить ссылку обсуждения</Button>
    </Stack>}
  </Stack>;
  return <Box data-testid="admin-case-forms" sx={{ minWidth: 0 }}>{children({ feedback, resolution: resolutionForm, telegram: telegramSection, showResolution })}</Box>;
}
