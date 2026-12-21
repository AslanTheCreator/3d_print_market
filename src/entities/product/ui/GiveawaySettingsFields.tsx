"use client";
import { Checkbox, FormControlLabel, Stack, TextField } from "@mui/material";
import type { UseFormReturn } from "react-hook-form";
import { Controller } from "react-hook-form";
import { validateGiveawaySettings, type GiveawaySettingsValues } from "../model/giveawaySettings";
import { formatGiveawayMoscowDate, parseGiveawayMoscowDate } from "../lib/giveawayTiming";

export function GiveawaySettingsFields({ form, disabled, windowError }: { form: UseFormReturn<GiveawaySettingsValues>; disabled: boolean; windowError?: string }) {
  const fields = [["telegramUrl", "Telegram-ссылка"], ["startAt", "Начало (МСК, UTC+03:00)"], ["endAt", "Окончание (МСК, UTC+03:00)"],
    ["winnersCount", "Число победителей"], ["rules", "Правила участия"], ["homeText", "Текст на главной"]] as const;
  return <Stack spacing={2}>
    <Controller name="enabled" control={form.control} render={({ field }) => <FormControlLabel label="Розыгрыш включён" control={<Checkbox checked={field.value} onChange={(_, checked) => field.onChange(checked)} disabled={disabled} />} />} />
    {fields.map(([name, label]) => name === "startAt" || name === "endAt" ? <Controller key={name} name={name} control={form.control}
      rules={{ validate: () => validateGiveawaySettings(form.getValues())[name] ?? true }}
      render={({ field, fieldState }) => <TextField label={label} type="datetime-local" fullWidth disabled={disabled}
        name={field.name} inputRef={field.ref} onBlur={field.onBlur}
        value={formatGiveawayMoscowDate(field.value)}
        onChange={event => field.onChange(parseGiveawayMoscowDate(event.target.value))}
        InputLabelProps={{ shrink: true }} inputProps={{ step: 0.001 }}
        error={!!fieldState.error || !!windowError} helperText={fieldState.error?.message ?? windowError} />} /> : <TextField key={name} label={label} disabled={disabled} fullWidth
      type={name === "winnersCount" ? "number" : "text"} multiline={name === "rules" || name === "homeText"}
      inputProps={name === "winnersCount" ? { step: "any" } : undefined}
      minRows={name === "rules" || name === "homeText" ? 3 : undefined}
      {...form.register(name, { valueAsNumber: name === "winnersCount", validate: () => validateGiveawaySettings(form.getValues())[name] ?? true })}
      error={!!form.formState.errors[name]}
      helperText={form.formState.errors[name]?.message} />)}
  </Stack>;
}
