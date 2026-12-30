"use client";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { Alert, Button, Checkbox, FormControlLabel, MenuItem, Stack, TextField, Typography } from "@mui/material";
import {
  deliveryCarrierLabels, editableDeliveryStatus, getDeliveryFieldErrors, hasTermsVersion, normalizeDeliveryAmount,
  type DeliveryCarrier, type TermsOrder,
} from "@/entities/order";
import { allowsDeliveryCost, deliveryBlock, deliveryFingerprint } from "../model/deliveryTermsAttempt";
import { useDeliveryTermsEditor, type EditorProps } from "../model/useDeliveryTermsEditor";

interface Fields { carrier: DeliveryCarrier | ""; address: string; amount: string; unknown: boolean; reason: string }

export function DeliveryTermsEditor(props: EditorProps & { onEditing?: (editing: boolean) => void; participantReadState?: "checking" | "error" | "open" | "unavailable" }) {
  const { order, available, onEditing } = props;
  const { state, check, submit, knownCaseId, pendingReview } = useDeliveryTermsEditor(props);
  const [baseline, setBaseline] = useState<TermsOrder | null>(null);
  const { register, reset, control, handleSubmit, formState: { errors } } = useForm<Fields>({
    defaultValues: { carrier: "", address: "", amount: "", unknown: false, reason: "" },
  });
  const unknown = useWatch({ control, name: "unknown" });
  const selectedCarrier = useWatch({ control, name: "carrier" });
  const stale = baseline && deliveryFingerprint(baseline) !== deliveryFingerprint(order);
  const blocked = deliveryBlock(order);
  const locked = !!state && (state.busy || state.phase !== "idle");
  const participant = props.context.role === "seller";
  const editable = editableDeliveryStatus(order.actualStatus);
  const readState = props.participantReadState;
  const needsCheck = !!state?.readError || !!state && state.phase !== "idle" && state.phase !== "pending" ||
    editable && (!!blocked || readState === "error" || readState === "unavailable");
  const checkLabel = state?.phase === "unknown" || state?.phase === "accepted" ? "Проверить результат изменения" :
    state?.readError || readState === "error" ? "Повторить загрузку" : "Обновить данные";
  const canStart = available && !blocked && !knownCaseId && !locked && (!participant || readState !== "checking");
  const canSave = (unknownCost: boolean) => canStart && !pendingReview && !stale && allowsDeliveryCost(order, unknownCost);
  function start() {
    setBaseline(order);
    onEditing?.(true);
    reset({ carrier: order.deliveryCarrier ?? "", address: order.deliveryAddress ?? "",
      amount: order.calculation?.deliveryAmount ?? "", unknown: order.calculation?.deliveryAmount === null, reason: "" });
  }
  const save = handleSubmit(async fields => {
    if (!baseline || !canSave(fields.unknown) || !hasTermsVersion(baseline.termsVersion) || !fields.carrier) return;
    const amount = fields.unknown ? null : normalizeDeliveryAmount(fields.amount);
    if (amount === undefined) return;
    const saved = await submit(baseline, { expectedVersion: baseline.termsVersion, carrier: fields.carrier, address: fields.address.trim(),
      deliveryAmount: amount, ...(fields.reason.trim() && { reason: fields.reason.trim() }) });
    if (saved) { setBaseline(null); onEditing?.(false); }
  });
  if (participant && !editable && !baseline && !state?.message && !state?.busy && !needsCheck) return null;
  if (!participant && !editable && !baseline && available && !state?.message && !state?.busy && !needsCheck && !knownCaseId && !pendingReview) return null;
  return <Stack spacing={1} sx={{ "& .MuiButton-root": { minHeight: 44 } }}>
    {!participant && (baseline || state?.message || needsCheck) && <Typography variant="caption" color="text.secondary">Версия условий: {hasTermsVersion(order.termsVersion) ? order.termsVersion : "не получена"}</Typography>}
    {pendingReview && (!participant || editable || baseline || locked) && <Alert severity="info">Проверка платежа ещё не завершена. После сверки можно сохранить условия доставки.</Alert>}
    {knownCaseId && <Typography>По заказу открыто обращение #{knownCaseId}</Typography>}
    {!participant && blocked && <Typography variant="body2">{blocked}</Typography>}
    {participant && editable && readState === "checking" && <Typography variant="body2" role="status">Проверяем актуальные условия доставки…</Typography>}
    {participant && editable && readState === "open" && <Typography variant="body2">Изменение доставки недоступно, пока открыто обращение.</Typography>}
    {participant && state?.busy && <Typography variant="body2" role="status">{state.phase === "pending" ? "Изменяем условия доставки…" : "Проверяем результат изменения…"}</Typography>}
    {state?.message && <Alert severity={state.phase === "idle" && state.message === "Условия доставки обновлены" ? "success" : "info"}>{state.message}</Alert>}
    {!participant && state?.readError && <Alert severity="warning">Не удалось подтвердить актуальные условия. {state.readError}</Alert>}
    {!participant && (locked || knownCaseId || needsCheck || !available) && <Button disabled={state?.busy} onClick={() => void check()}>Проверить актуальные условия</Button>}
    {participant && needsCheck && !state?.busy && <Alert severity="warning" sx={{ "& .MuiAlert-message": { minWidth: 0 } }}>
      <Stack spacing={0.75} alignItems="flex-start">
        {state?.readError ? `Не удалось подтвердить актуальные условия. ${state.readError}` :
          blocked && editable ? (!hasTermsVersion(order.termsVersion) ? "Актуальные условия доставки не подтверждены." : blocked) :
            "Необходимо проверить актуальные условия доставки."}
        <Button color="inherit" variant="outlined" disabled={state?.busy} onClick={() => void check()}>{checkLabel}</Button>
      </Stack>
    </Alert>}
    {!baseline && (participant ? canStart : editable) && <Button disabled={!canStart} onClick={start} variant="outlined" sx={{ alignSelf: { sm: "flex-start" } }}>Изменить условия доставки</Button>}
    {baseline && <Stack component="form" onSubmit={save} noValidate sx={{ gap: 1.25, display: "grid",
      gridTemplateColumns: { xs: "minmax(0, 1fr)", sm: "repeat(2, minmax(0, 1fr))" }, "& .MuiInputBase-root": { minHeight: 44 } }}>
      {!participant && <Typography variant="caption" color="text.secondary" sx={{ gridColumn: "1 / -1" }}>Редактируется версия {baseline.termsVersion}</Typography>}
      {stale && <Alert severity="warning" sx={{ gridColumn: "1 / -1" }}>Условия изменились. Ваш черновик сохранён. Актуальные условия показаны в деталях заказа.</Alert>}
      <TextField select size="small" sx={{ gridColumn: "1 / -1" }} label="Служба доставки" value={selectedCarrier} {...register("carrier", {
        validate: value => getDeliveryFieldErrors(value, "адрес").carrier ?? true,
      })} error={!!errors.carrier} helperText={errors.carrier?.message}>
        {Object.entries(deliveryCarrierLabels).map(([id, label]) => <MenuItem key={id} value={id}>{label}</MenuItem>)}
      </TextField>
      <TextField size="small" sx={{ gridColumn: "1 / -1" }} label="Адрес или ПВЗ" multiline {...register("address", { validate: value => getDeliveryFieldErrors("YANDEX", value).address ?? true })}
        error={!!errors.address} helperText={errors.address?.message}/>
      <FormControlLabel sx={{ minHeight: 44 }} control={<Checkbox {...register("unknown")} checked={unknown}/>} label="Стоимость уточняется"/>
      <TextField size="small" label={`Стоимость доставки (${baseline.calculation?.currency ?? ""})`} disabled={unknown}
        inputProps={{ inputMode: "decimal" }} {...register("amount", { validate: value => unknown || normalizeDeliveryAmount(value) !== undefined || "Введите неотрицательную сумму с точностью до двух знаков" })}
        error={!!errors.amount} helperText={errors.amount?.message}/>
      <TextField size="small" sx={{ gridColumn: "1 / -1" }} label="Причина изменения" multiline {...register("reason")}/>
      {!allowsDeliveryCost(order, unknown) && <Typography role="status" sx={{ gridColumn: "1 / -1" }}>{order.calculation?.confirmedPaidAmount == null
        ? "Подтверждённая сумма оплаты неизвестна. Укажите стоимость доставки."
        : "После частичной оплаты укажите стоимость доставки"}</Typography>}
      <Stack direction="row" flexWrap="wrap" gap={1} sx={{ gridColumn: "1 / -1" }}>
        <Button type="submit" variant="contained" disabled={!canSave(unknown)}>Сохранить условия</Button>
        {stale && <Button disabled={!canStart} onClick={start}>Начать с актуальных условий</Button>}
        <Button onClick={() => { setBaseline(null); onEditing?.(false); }}>Закрыть форму</Button>
      </Stack>
    </Stack>}
  </Stack>;
}
