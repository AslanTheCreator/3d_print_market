"use client";
import Link from "next/link";
import { useEffect, useRef } from "react";
import { useForm } from "react-hook-form";
import { BoltOutlined, CalendarMonthOutlined, CardGiftcardOutlined, DescriptionOutlined, ImageOutlined } from "@mui/icons-material";
import { Alert, Button, Stack, Typography } from "@mui/material";
import { useCategories } from "@/entities/category";
import { AdminScopedPhotoGallery } from "@/entities/image";
import { GiveawayProductFields, GiveawaySettingsFields, type GiveawayProductValues, type GiveawaySettingsValues } from "@/entities/product";
import { useGuardedRouter, useUnsavedChanges } from "@/shared/lib";
import { RequestFeedback } from "@/shared/ui/request-feedback";
import { AdminEditorSection as Section, AdminEditorSections } from "@/shared/ui/admin-workspace";
import { GiveawaySavePanel } from "./GiveawaySavePanel";
import { useAdminGiveawayCreation } from "../model/useAdminGiveawayCreation";

export function AdminGiveawayCreateForm({ session }: { session: number | null }) {
  const operation = useAdminGiveawayCreation(session), { state } = operation;
  const product = useForm<GiveawayProductValues>({ defaultValues: state.product });
  const settings = useForm<GiveawaySettingsValues>({ defaultValues: state.settings });
  const categories = useCategories(), router = useGuardedRouter();
  const revision = useRef(state.revision);
  useEffect(() => {
    if (revision.current !== state.revision) { revision.current = state.revision; product.reset(state.product); settings.reset(state.settings); }
  }, [state.revision, state.product, state.settings, product, settings]);
  useEffect(() => { const subscription = product.watch(() => operation.edit({ product: product.getValues() })); return () => subscription.unsubscribe(); }, [product, operation]);
  useEffect(() => { const subscription = settings.watch(() => operation.edit({ settings: settings.getValues() })); return () => subscription.unsubscribe(); }, [settings, operation]);
  useUnsavedChanges((state.phase === "editing" && operation.dirty) || state.phase === "unknown", state.busy);
  useEffect(() => { if (state.phase === "synced" && !state.busy && operation.allowed) router.replace("/admin/giveaways"); }, [state.phase, state.busy, operation.allowed, router]);
  const blocked = !operation.allowed || state.busy || state.phase !== "editing";
  return <Stack component="form" spacing={2} sx={{ minWidth: 0, containerType: "inline-size" }} onSubmit={product.handleSubmit(() => settings.handleSubmit(() => operation.submit())())}>
    {state.message && <Alert severity={state.phase === "synced" ? "success" : "warning"}>{state.overlap ? "Период пересекается с другим включённым розыгрышем. Измените даты." : state.message}</Alert>}
    <AdminEditorSections>
      <Section title="Информация о призе" icon={<CardGiftcardOutlined fontSize="small" />} column={1}>
        <RequestFeedback pending={categories.isPending} error={categories.error} retry={() => void categories.refetch()} />
        <GiveawayProductFields form={product} categories={categories.data ?? []} disabled={blocked} />
      </Section>
      <Section title="Фотографии приза" icon={<ImageOutlined fontSize="small" />} column={1}>
        <AdminScopedPhotoGallery ids={state.product.imageIds} session={session} enabled={operation.allowed} disabled={blocked}
          onRemove={(_, index) => product.setValue("imageIds", product.getValues("imageIds").filter((_, position) => position !== index), { shouldDirty: true })}
          onUpload={operation.upload} />
        <Typography color="text.secondary" variant="body2">Фотографии необязательны</Typography>
        {state.file && <Typography sx={{ overflowWrap: "anywhere" }}>Выбран файл: {state.file.name}</Typography>}
        {state.uploadError && <Alert severity="error">{state.uploadError}</Alert>}
        {state.file && <Stack direction={{ xs: "column", sm: "row" }} gap={1}><Button disabled={blocked} onClick={() => void operation.upload()}>Повторить загрузку изображения</Button><Button disabled={blocked} onClick={operation.discardFile}>Убрать незагруженный файл</Button></Stack>}
      </Section>
      <Section title="Проведение розыгрыша" icon={<CalendarMonthOutlined fontSize="small" />} column={2}>
        <GiveawaySettingsFields form={settings} disabled={blocked} group="conduct" windowError={state.overlap ? "Период пересекается с другим включённым розыгрышем" : undefined} />
      </Section>
      <Section title="Правила и оформление" icon={<DescriptionOutlined fontSize="small" />} column={2}>
        <GiveawaySettingsFields form={settings} disabled={blocked} group="appearance" />
      </Section>
      <Section title="Публикация" icon={<BoltOutlined fontSize="small" />} column={2}>
        <GiveawaySettingsFields form={settings} disabled={blocked} group="publication" />
      </Section>
    </AdminEditorSections>
    {(state.phase === "accepted" || state.phase === "unknown") && <Stack direction={{ xs: "column", sm: "row" }} gap={1}>
      <Button disabled={state.busy || !operation.allowed} onClick={() => void operation.check()}>{state.phase === "accepted" ? "Обновить данные после создания" : "Проверить историю"}</Button>
      <Button component={Link} href="/admin/giveaways" prefetch={false} disabled={state.busy}>К истории розыгрышей</Button>
    </Stack>}
    <GiveawaySavePanel status={state.busy ? "Выполняется операция…" : state.phase === "unknown" || state.phase === "accepted" ? "Результат создания требует проверки" : operation.dirty ? "Есть несохранённые изменения" : ""}>
      <Button type="submit" variant="contained" disabled={blocked || !!state.file || !!state.uploadError}>Создать розыгрыш</Button>
    </GiveawaySavePanel>
  </Stack>;
}