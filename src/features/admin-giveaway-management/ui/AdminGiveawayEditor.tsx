"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useForm } from "react-hook-form";
import { BoltOutlined, CalendarMonthOutlined, CardGiftcardOutlined, DescriptionOutlined, OpenInNew } from "@mui/icons-material";
import { Alert, Button, Stack, Typography, Box } from "@mui/material";
import { AdminScopedPhotoGallery } from "@/entities/image";
import { AdminProductStatus, GiveawayStage, GiveawayVisibility, GiveawaySettingsFields, validateGiveawaySettings, type GiveawaySettingsValues } from "@/entities/product";
import { useUnsavedChanges } from "@/shared/lib";
import { AdminEditorSection as Section, AdminEditorSections } from "@/shared/ui/admin-workspace";
import { RequestFeedback } from "@/shared/ui/request-feedback";
import { useAdminGiveawayManagement } from "../model/useAdminGiveawayManagement";
import { useGiveawayOwners } from "../model/useGiveawayOwners";
import { GiveawaySavePanel } from "./GiveawaySavePanel";

export function AdminGiveawayEditor({ session, id, returnTo }: { session: number | null; id: number; returnTo?: string }) {
  const operation = useAdminGiveawayManagement(session, id);
  return <Stack spacing={2} sx={{ minWidth: 0, containerType: "inline-size" }}>
    <Typography component="h1" fontSize={{ xs: 24, md: 28 }} fontWeight={700}>Настройки розыгрыша №{id}</Typography>
    <RequestFeedback pending={operation.detail.isPending} error={operation.detail.error || operation.agents.error} retry={() => void operation.check()} />
    {operation.allowed && operation.state.initialized && <SettingsForm key={`${session}:${id}`} operation={operation} session={session} id={id} returnTo={returnTo} />}
  </Stack>;
}
function SettingsForm({ operation, session, id, returnTo }: { operation: ReturnType<typeof useAdminGiveawayManagement>; session: number | null; id: number; returnTo?: string }) {
  const { state, detail, agents } = operation;
  const form = useForm<GiveawaySettingsValues>({ defaultValues: state.values });
  const { reset, watch } = form;
  const revision = useRef(state.revision);
  useEffect(() => {
    if (revision.current !== state.revision) { revision.current = state.revision; reset(state.values); }
  }, [state.revision, state.values, reset]);
  useEffect(() => { const subscription = watch(() => operation.edit(form.getValues())); return () => subscription.unsubscribe(); }, [watch, form, operation]);
  useUnsavedChanges(operation.dirty || !!state.attempt, state.busy);
  const blocked = state.busy || !!state.attempt;
  const confirmed = detail.isSuccess && detail.isFetchedAfterMount;
  const product = confirmed ? detail.data.product : undefined;
  const owner = useGiveawayOwners(session, agents.isSuccess ? agents.data : undefined, agents.isPending ? undefined : product?.participantId);
  const [now, setNow] = useState(Date.now);
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
  const canAdopt = !blocked && !state.readFailed && detail.isSuccess && !detail.isFetching;
  const overlap = state.overlap ? "Период пересекается с другим включённым розыгрышем" : undefined;
  return <Stack component="form" spacing={2} onSubmit={form.handleSubmit(async values => {
      const errors = validateGiveawaySettings(values);
      for (const [name, message] of Object.entries(errors)) form.setError(name as keyof GiveawaySettingsValues, { message });
      if (!Object.keys(errors).length) await operation.save();
    })}>
    {state.message && <Alert severity={state.attempt || state.conflict || state.readFailed || state.overlap ? "warning" : "info"}>{state.overlap && !state.attempt && !state.readFailed ? "Сервер отклонил настройки. Измените даты розыгрыша и сохраните настройки." : state.message}</Alert>}
    {operation.otherBlocked && <Alert severity="warning">Операция в редакторе товара ещё не завершена. Проверьте её результат перед новой записью.</Alert>}
    {product && typeof product.giveawayEnabled !== "boolean" && <Alert severity="warning">Включённость не подтверждена сервером. Сохранение недоступно до успешного чтения полных настроек.</Alert>}
    <AdminEditorSections>
      <Section title="Информация о призе" icon={<CardGiftcardOutlined fontSize="small" />} column={1}>
        {product ? <>
          <Typography variant="caption" color="text.secondary">Название приза</Typography>
          <Typography fontWeight={600} sx={{ overflowWrap: "anywhere" }}>{product.name?.trim() || `Розыгрыш #${id}`}</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{product.description?.trim() || "Описание не указано"}</Typography>
          <Typography variant="caption" color="text.secondary">Владелец · ID товара #{id}</Typography>
          <Typography color="primary.main" fontWeight={600} sx={{ overflowWrap: "anywhere" }}>{agents.isSuccess && agents.data.filter(agent => agent.id === product.participantId).length === 1 ? <Link prefetch={false} href={`/admin/agents/${product.participantId}`}>{owner(product.participantId)}</Link> : owner(product.participantId)}</Typography>
          {!!detail.data?.imageIds?.length && <AdminScopedPhotoGallery ids={detail.data.imageIds.filter(value => Number.isSafeInteger(value) && value > 0)} session={session} enabled={confirmed} disabled />}
          {agents.isSuccess && agents.data.filter(agent => agent.id === product.participantId).length === 1 && <Button variant="outlined" startIcon={<OpenInNew />} component={Link} prefetch={false} href={`/admin/products/${id}${returnTo ? `?returnTo=${encodeURIComponent(returnTo)}` : ""}`}>Редактор товара бота</Button>}
        </> : <Typography color="text.secondary">Данные приза недоступны</Typography>}
      </Section>
      <Section title="Проведение розыгрыша" icon={<CalendarMonthOutlined fontSize="small" />} column={2}>
        <GiveawaySettingsFields form={form} disabled={blocked} group="conduct" windowError={overlap} />
      </Section>
      <Section title="Правила и оформление" icon={<DescriptionOutlined fontSize="small" />} column={1}>
        <GiveawaySettingsFields form={form} disabled={blocked} group="appearance" />
      </Section>
      <Section title="Публикация" icon={<BoltOutlined fontSize="small" />} column={2}>
        {product && <Box sx={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)", gap: 1, alignItems: "center" }}>
          <Typography variant="body2" color="text.secondary">Этап</Typography><Box><GiveawayStage product={product} now={now} /></Box>
          <Typography variant="body2" color="text.secondary">Статус товара</Typography><Box><AdminProductStatus product={product} unknownLabel="Неизвестен" /></Box>
          <Typography variant="body2" color="text.secondary">Публичный показ</Typography><Box><GiveawayVisibility enabled={product.giveawayEnabled} /></Box>
        </Box>}
        <GiveawaySettingsFields form={form} disabled={blocked || typeof product?.giveawayEnabled !== "boolean"} group="publication" />
        {product && <Button component="a" href={`/giveaways/${id}`} target="_blank" rel="noopener noreferrer" variant="outlined" startIcon={<OpenInNew />} aria-label="Публичная страница">Открыть на сайте</Button>}
        <Button disabled={state.busy} onClick={() => void operation.check()}>Проверить актуальные данные</Button>
        {(state.conflict || state.readFailed) && <Button disabled={!canAdopt} onClick={() => {
          if (!operation.dirty || window.confirm("Перечитать форму? Несохранённый ввод будет потерян.")) operation.adopt();
        }}>Перечитать форму</Button>}
      </Section>
    </AdminEditorSections>
    <GiveawaySavePanel status={state.busy ? "Выполняется операция…" : state.attempt ? "Результат записи требует проверки" : state.conflict || state.readFailed ? "Необходима повторная сверка" : operation.dirty ? "Есть несохранённые изменения" : "Нет несохранённых изменений"}>
      <Button variant="outlined" disabled={!canAdopt || !operation.dirty} onClick={() => { if (window.confirm("Отменить несохранённые изменения?")) operation.adopt(); }}>Отменить изменения</Button>
      <Button type="submit" variant="contained" disabled={!operation.canWrite}>Сохранить настройки</Button>
    </GiveawaySavePanel>
  </Stack>;
}
