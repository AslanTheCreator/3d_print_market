"use client";
import { Checkbox, FormControlLabel, Stack, Switch, TextField } from "@mui/material";
import type { UseFormReturn } from "react-hook-form";
import { Controller } from "react-hook-form";
import { validateGiveawaySettings, type GiveawaySettingsValues } from "../model/giveawaySettings";
import { formatGiveawayMoscowDate, parseGiveawayMoscowDate } from "../lib/giveawayTiming";

export function GiveawaySettingsFields({ form, disabled, windowError, group }: { form: UseFormReturn<GiveawaySettingsValues>; disabled: boolean; windowError?: string; group?: "conduct" | "appearance" | "publication" }) {
  const fields = [["telegramUrl", "Telegram-ссылка"], ["startAt", "Начало (МСК, UTC+03:00)"], ["endAt", "Окончание (МСК, UTC+03:00)"],
    ["winnersCount", "Число победителей"], ["rules", "Правила участия"], ["homeText", "Текст на главной"]] as const;
  const selected = group === "conduct" ? fields.slice(1, 4) : group === "appearance" ? [...fields.slice(4), fields[0]] : group === "publication" ? [] : fields;
  const Toggle = group ? Switch : Checkbox;
  return <Stack spacing={group ? 1.25 : 2}>
    {(!group || group === "publication") && <Controller name="enabled" control={form.control} render={({ field }) => <FormControlLabel label={group ? "Включить розыгрыш" : "Розыгрыш включён"} control={<Toggle checked={field.value} onChange={(_, checked) => field.onChange(checked)} disabled={disabled} />} />} />}
    {selected.map(([name, label]) => name === "startAt" || name === "endAt" ? <Controller key={name} name={name} control={form.control}
      rules={{ validate: () => validateGiveawaySettings(form.getValues())[name] ?? true }}
      render={({ field, fieldState }) => <TextField size={group ? "small" : undefined} label={label} type="datetime-local" fullWidth disabled={disabled}
        name={field.name} inputRef={field.ref} onBlur={field.onBlur}
        value={formatGiveawayMoscowDate(field.value)}
        onChange={event => field.onChange(parseGiveawayMoscowDate(event.target.value))}
        InputLabelProps={{ shrink: true }} inputProps={{ step: 0.001 }}
        error={!!fieldState.error || !!windowError} helperText={fieldState.error?.message ?? windowError} />} /> : <TextField key={name} size={group ? "small" : undefined} InputLabelProps={group ? { shrink: true } : undefined} label={label} disabled={disabled} fullWidth
      type={name === "winnersCount" ? "number" : "text"} multiline={name === "rules" || name === "homeText"}
      inputProps={name === "winnersCount" ? { step: "any" } : undefined}
      minRows={name === "rules" || name === "homeText" ? (group && name === "homeText" ? 2 : 3) : undefined}
      {...form.register(name, { valueAsNumber: name === "winnersCount", validate: () => validateGiveawaySettings(form.getValues())[name] ?? true })}
      error={!!form.formState.errors[name]}
      helperText={form.formState.errors[name]?.message} />)}
  </Stack>;
}
