"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Controller, useForm } from "react-hook-form";
import Link from "next/link";
import { skipToken, useQuery } from "@tanstack/react-query";
import { BoltOutlined, CardGiftcardOutlined, ImageOutlined, InfoOutlined, LinkOutlined, OpenInNew, StorageOutlined } from "@mui/icons-material";
import { Alert, Box, Button, Checkbox, Chip, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, IconButton, InputAdornment, MenuItem, Paper, Stack, TextField, Typography } from "@mui/material";
import { useAgents, type AgentSummary } from "@/entities/agent";
import { useCategories, type CategoryModel } from "@/entities/category";
import { adminProductOperationKeys, AdminProductStatus, GiveawaySettingsFields, mergeAdminProduct, productCurrencies, productPublicHref, useAdminProduct, useAdminProductRelations, type AdminProductDto, type AdminProductEditorData, type AdminProductInput, type GiveawaySettingsValues } from "@/entities/product";
import { useSessionProfile } from "@/entities/user";
import { RequestFeedback } from "@/shared/ui/request-feedback";
import { formatDateTime, getSafeExternalUrl, useUnsavedChanges } from "@/shared/lib";
import { ProductStatusActions } from "./ProductStatusActions";
import { AdminProductPhotos } from "./AdminProductPhotos";
import { useAdminProductManagement, type AdminProductDraft } from "../model/useAdminProductManagement";

const wide = "@container (min-width: 760px)";

function Section({ title, icon, column, children }: { title: string; icon: ReactNode; column: 1 | 2; children: ReactNode }) {
  return <Paper component="section" variant="outlined" sx={{ minWidth: 0, [wide]: { gridColumn: column }, overflow: "visible", borderRadius: 2 }}>
    <Stack direction="row" alignItems="center" gap={1} sx={{ px: 1.5, py: 1, bgcolor: "#f4f4f7", borderBottom: 1, borderColor: "divider", borderRadius: "8px 8px 0 0" }}>
      {icon}<Typography component="h2" fontSize={15} fontWeight={700}>{title}</Typography>
    </Stack>
    <Stack spacing={1.25} sx={{ p: 1.25, minWidth: 0, "& .MuiInputBase-root": { minHeight: 44, fontSize: 14 }, "& .MuiFormControl-root": { minWidth: 0 }, "& input, & textarea, & [role=combobox]": { scrollMarginBlock: "76px 160px" } }}>{children}</Stack>
  </Paper>;
}

function ProductSections({ children }: { children: ReactNode }) {
  const grid = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const container = grid.current!;
    const sections = Array.from(container.children) as HTMLElement[];
    // Dense one-pixel grid tracks pack both desktop columns independently while the DOM follows mobile reading order.
    const measure = (section: HTMLElement) => section.style.setProperty("--section-rows", String(Math.ceil(section.getBoundingClientRect().height) + 12));
    sections.forEach(measure);
    container.dataset.packed = "true";
    const observer = new ResizeObserver(entries => entries.forEach(entry => measure(entry.target as HTMLElement)));
    sections.forEach(section => observer.observe(section));
    return () => observer.disconnect();
  }, []);
  return <Box ref={grid} sx={{ display: "flex", flexDirection: "column", gap: 1.5, flex: 1, [wide]: {
    display: "grid", gridTemplateColumns: "minmax(0, 3fr) minmax(0, 2fr)", alignItems: "start", alignContent: "start",
    '&[data-packed="true"]': { gridAutoRows: "1px", gridAutoFlow: "row dense", rowGap: 0, "& > section": { gridRowEnd: "span var(--section-rows, 1)" } },
  } }}>{children}</Box>;
}

const dateLabel = (value: string) => typeof value === "string" && value.trim() ? formatDateTime(value).replace(/(\d{2}:\d{2}):\d{2}$/, "$1") : "Не указана";

function Publication({ product, bot, session, disabled, confirmed }: { product: AdminProductDto; bot?: AgentSummary; session: number | null; disabled: boolean; confirmed: boolean }) {
  const href = confirmed ? productPublicHref(product) : undefined;
  const rows: [string, ReactNode][] = [
    ["Статус", <AdminProductStatus key="status" product={product} />],
    ["ID товара", `#${product.id}`],
    ["Бот", bot ? <Typography key="bot" fontSize={13} fontWeight={600} color="primary.main" sx={{ overflowWrap: "anywhere" }}>{bot.login}</Typography> : `#${product.participantId}`],
    ["Создан", dateLabel(product.createdAt)],
    ["Срок публикации", dateLabel(product.expirationDate)],
  ];
  return <Section title="Публикация" icon={<BoltOutlined fontSize="small" />} column={2}>
    <Box component="dl" sx={{ m: 0 }}>
      {rows.map(([label, value]) => <Box key={label} sx={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1.1fr)", alignItems: "center", gap: 1, py: 0.25, borderBottom: 1, borderColor: "divider" }}>
        <Typography component="dt" color="text.secondary" fontSize={13}>{label}</Typography>
        <Box component="dd" sx={{ m: 0, minWidth: 0, fontSize: 13, overflowWrap: "anywhere" }}>{value}</Box>
      </Box>)}
    </Box>
    {href && <Button component="a" href={href} target="_blank" rel="noopener noreferrer" variant="outlined" startIcon={<OpenInNew />}>Открыть на сайте</Button>}
    <ProductStatusActions product={product} session={session} disabled={disabled} />
  </Section>;
}

function UnavailableRestore({ session, id }: { session: number | null; id: number }) {
  const operation = useAdminProductManagement(session, id);
  return <Stack spacing={1} alignItems="start">
    <Alert severity="warning">Ожидающее восстановление сохранено. До подтверждения доступности товара повторная запись невозможна.</Alert>
    {operation.state.message && <Alert severity="warning">{operation.state.message}</Alert>}
    <Button variant="outlined" disabled={operation.state.busy} onClick={() => void operation.check()}>Проверить актуальные данные</Button>
    {operation.canAbandonRestore && <Button onClick={() => { if (window.confirm("Отменить ожидающее восстановление товара? Сохранённые изменения останутся.")) operation.abandonRestore(); }}>Отменить восстановление</Button>}
  </Stack>;
}

export function AdminProductEditor({ session, id, returnTo }: { session: number | null; id: number; returnTo?: string }) {
  const product = useAdminProduct(session, id);
  const agents = useAgents(session);
  const relations = useAdminProductRelations(session, id, !!product.data, product.data?.availability === "GIVEAWAY");
  const profile = useSessionProfile(session);
  const pending = useQuery<AdminProductDraft>({ queryKey: adminProductOperationKeys.product(session, id), queryFn: skipToken, enabled: false });
  const unavailableRestore = pending.data?.restorePending || pending.data?.attempt?.restore ? <UnavailableRestore session={session} id={id} /> : null;
  const baseline = useRef<{ session: number | null; id: number; editor?: AdminProductEditorData }>({ session, id });
  if (baseline.current.session !== session || baseline.current.id !== id) baseline.current = { session, id };
  let editor: AdminProductEditorData | undefined;
  let mergeError: unknown;
  if (product.data && relations.data) {
    try { editor = mergeAdminProduct(product.data, relations.data); baseline.current.editor = editor; } catch (error) { mergeError = error; }
  }
  editor ??= baseline.current.editor;
  const bot = agents.data?.find(agent => agent.id === product.data?.participantId);
  const confirmed = profile.isSuccess && profile.data.role === "ADMIN" && !product.error && !agents.error && !relations.error && !mergeError && product.isFetchedAfterMount && relations.isFetchedAfterMount;
  const writesEnabled = confirmed && !product.isFetching && !relations.isFetching;
  if (!Number.isSafeInteger(id) || id <= 0) return <Alert severity="error">Некорректный ID товара</Alert>;
  if (product.data && product.data.id !== id) return <Stack spacing={1}><Alert severity="error">Загруженный товар не соответствует ID страницы. Редактирование недоступно.</Alert>{unavailableRestore}</Stack>;
  if (product.data && product.data.availability !== "GIVEAWAY" && product.data.availability !== "EXTERNAL_PRODUCT") return <Stack spacing={1}><Alert severity="warning">Этот тип товара недоступен в редакторе бота.</Alert>{unavailableRestore}</Stack>;
  return <Stack spacing={1.5} minWidth={0} sx={{ containerType: "inline-size" }}>
    <Typography component="h1" fontSize={{ xs: 24, md: 28 }} fontWeight={700}>Редактирование товара №{id}</Typography>
    <RequestFeedback pending={product.isPending || agents.isPending} error={product.error || agents.error} retry={() => { void product.refetch(); void agents.refetch(); }} />
    {!product.data && unavailableRestore}
    {product.data && <>
      {!bot && agents.data && <><Alert severity="warning" action={<Button disabled={product.isFetching || agents.isFetching} onClick={() => { void product.refetch(); void agents.refetch(); }}>Перепроверить владельца</Button>}>Владелец не входит в список ботов. Редактирование недоступно.</Alert>{unavailableRestore}</>}
      {bot && <>
        <RequestFeedback pending={relations.isPending} error={relations.error || mergeError} retry={() => void relations.refetch()} />
        {(relations.error || mergeError) && <Alert severity="warning">Категории и изображения недоступны. Сохранение заблокировано, чтобы не потерять связи товара.</Alert>}
        {editor ? <ProductForm key={`${session}:${id}`} initial={editor} product={product.data} bot={bot} session={session} writesEnabled={writesEnabled} confirmed={confirmed} returnTo={returnTo} />
          : <>{unavailableRestore}<Publication product={product.data} bot={bot} session={session} confirmed={confirmed} disabled={!!product.error || !!agents.error || (!!relations.data && !writesEnabled)} /></>}
      </>}
    </>}
  </Stack>;
}

const flattenCategories = (items: CategoryModel[], prefix = ""): { id: number; label: string }[] => items.flatMap((item) => [{ id: item.id, label: prefix + item.name }, ...flattenCategories(item.childs ?? [], `${prefix}${item.name} / `)]);

type EditorProps = { initial: AdminProductEditorData; product: AdminProductDto; bot: AgentSummary; session: number | null; writesEnabled: boolean; confirmed: boolean; returnTo?: string };
function ProductForm(props: EditorProps) {
  const operation = useAdminProductManagement(props.session, props.initial.product.id, props.initial, props.writesEnabled);
  return operation.state.values ? <ProductFields {...props} operation={operation} /> : null;
}

function ProductFields({ initial, product, bot, session, confirmed, writesEnabled, operation, returnTo }: EditorProps & { operation: ReturnType<typeof useAdminProductManagement> }) {
  const { state } = operation;
  const [confirmConversion, setConfirmConversion] = useState(false);
  const form = useForm<AdminProductInput>({ defaultValues: state.values! });
  const categories = useCategories();
  const revision = useRef(state.revision);
  useEffect(() => { if (revision.current !== state.revision) { revision.current = state.revision; form.reset(state.values!); } }, [state.revision, state.values, form]);
  useEffect(() => { const subscription = form.watch(() => operation.edit(form.getValues())); return () => subscription.unsubscribe(); }, [form, operation]);
  const busy = state.busy || !!state.attempt || operation.otherBlocked;
  const fieldsDisabled = busy || !!state.restorePending;
  const giveaway = form.watch("availability") === "GIVEAWAY";
  useUnsavedChanges(operation.dirty || !!state.attempt || !!state.restorePending, state.busy);
  const images = form.watch("imageIds");
  const externalUrl = getSafeExternalUrl(form.watch("externalUrl"));
  const options = flattenCategories(categories.data ?? []);
  initial.categoryIds.forEach((id) => { if (!options.some((option) => option.id === id)) options.push({ id, label: `Категория #${id}` }); });
  const needsRecovery = !!state.attempt || state.readFailed || state.conflict || !!state.restorePending || operation.otherBlocked;
  const messageSeverity = needsRecovery ? "warning" : state.message === "Изменения сохранены" || state.message === "Товар восстановлен" ? "success" : state.message.startsWith("Актуальные данные") || state.message.startsWith("Форма обновлена") ? "info" : "error";
  const canAdopt = writesEnabled && !fieldsDisabled && !state.readFailed;
  const discard = () => {
    if (!operation.dirty || window.confirm("Отменить изменения? Несохранённый ввод будет потерян.")) operation.adopt();
  };
  const currency = form.watch("currency");
  const count = form.watch("count");
  const money = (name: "price" | "prepaymentAmount") => <Controller name={name} control={form.control} rules={{ validate: value => Number.isFinite(value) || "Введите число" }} render={({ field, fieldState }) => <TextField size="small" {...field} value={field.value ?? ""} fullWidth type="number" inputProps={{ step: "any" }} label={name === "price" ? "Цена" : "Предоплата"} disabled={fieldsDisabled}
    error={!!fieldState.error} helperText={fieldState.error?.message ?? (name === "prepaymentAmount" && field.value === 0 ? initial.product.prepaymentAmount === null ? "Не указана на сервере; при сохранении — 0" : "Без предоплаты" : undefined)} onChange={event => field.onChange(event.target.value === "" ? "" : Number(event.target.value))} />} />;

  return <Stack component="form" noValidate spacing={1.5} onSubmit={form.handleSubmit(() => operation.save())} sx={{ minWidth: 0, minHeight: "calc(100dvh - 180px)" }}>
    {state.message && <Alert severity={messageSeverity}>{state.message}</Alert>}
    {state.restorePending && !state.busy && <Alert severity="warning">Изменения сохранены, но восстановление не завершено.</Alert>}
    {operation.otherBlocked && <Alert severity="warning">Операция в редакторе настроек ещё не завершена. Проверьте её результат перед новой записью.</Alert>}
    {needsRecovery && <Stack direction="row" flexWrap="wrap" gap={1} alignItems="center">
      <Button variant="outlined" disabled={state.busy} onClick={() => void operation.check()}>Проверить актуальные данные</Button>
      {state.conflict && <Button variant="outlined" disabled={!canAdopt} onClick={discard}>Перечитать форму</Button>}
      {state.restorePending && (state.restorePending.phase === "unsent" || state.restorePending.phase === "rejected") && <Button variant="outlined" disabled={!operation.canRetryRestore} onClick={() => void operation.retryRestore()}>Повторить восстановление</Button>}
      {operation.canAbandonRestore && <Button onClick={() => { if (window.confirm("Отменить ожидающее восстановление товара? Сохранённые изменения останутся.")) operation.abandonRestore(); }}>Отменить восстановление</Button>}
    </Stack>}
    <ProductSections>
      <Section title="Основная информация" icon={<InfoOutlined fontSize="small" />} column={1}>
        <TextField size="small" label="Название" required inputProps={{ "aria-label": "Название" }} {...form.register("name", { required: "Введите название" })} disabled={fieldsDisabled} error={!!form.formState.errors.name} helperText={form.formState.errors.name?.message} />
        <TextField size="small" label="Описание" {...form.register("description")} multiline minRows={3} disabled={fieldsDisabled} />
        <RequestFeedback pending={categories.isPending} error={categories.error} retry={() => void categories.refetch()} />
        <Controller name="categoryIds" control={form.control} render={({ field }) => <TextField size="small" select label="Категории" {...field} SelectProps={{ multiple: true, renderValue: value => <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.5 }}>
          {(value as number[]).map(id => <Chip key={id} size="small" label={options.find(option => option.id === id)?.label ?? `Категория #${id}`} sx={{ maxWidth: "100%", bgcolor: "#fce5ef", color: "primary.dark", "& .MuiChip-label": { whiteSpace: "normal", overflowWrap: "anywhere" } }} />)}
        </Box> }} disabled={fieldsDisabled || !categories.data}>{options.map(item => <MenuItem key={item.id} value={item.id} sx={{ whiteSpace: "normal", minHeight: 44 }}>{item.label}</MenuItem>)}</TextField>} />
        <TextField size="small" label="Оригинальность" {...form.register("originality")} disabled={fieldsDisabled} />
      </Section>
      <Section title="Фотографии товара" icon={<ImageOutlined fontSize="small" />} column={1}>
        <AdminProductPhotos ids={images} session={session} enabled={confirmed} disabled={fieldsDisabled || !confirmed || state.conflict || state.readFailed || !writesEnabled}
          onRemove={id => form.setValue("imageIds", images.filter(image => image !== id), { shouldDirty: true })} onUpload={operation.upload} />
      </Section>
      <Section title="Условия продажи" icon={<StorageOutlined fontSize="small" />} column={2}>
        <Box sx={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 1.5, alignItems: "start" }}>
          {money("price")}
          <Controller name="currency" control={form.control} render={({ field }) => <TextField size="small" {...field} select label="Валюта" disabled={fieldsDisabled}>{currency === "CREATE" && <MenuItem value="CREATE">CREATE (значение сервера)</MenuItem>}{productCurrencies.map(item => <MenuItem key={item.code} value={item.code}>{item.code}</MenuItem>)}</TextField>} />
          {!giveaway && <>{money("prepaymentAmount")}
            {count === null ? <TextField size="small" label="Остаток" value="" disabled placeholder="Без ограничения" /> : <Controller name="count" control={form.control} rules={{ validate: value => value === null || (Number.isSafeInteger(value) && value >= 0) || "Введите безопасное неотрицательное целое число" }} render={({ field, fieldState }) => <TextField size="small" {...field} type="number" label="Остаток" disabled={fieldsDisabled} error={!!fieldState.error} helperText={fieldState.error?.message} onChange={event => field.onChange(event.target.value === "" ? "" : Number(event.target.value))} />} />}
          </>}
        </Box>
        {giveaway ? <Typography variant="body2" color="text.secondary">Количество и предоплата для розыгрыша не используются.</Typography> : <FormControlLabel control={<Checkbox checked={count === null} disabled={fieldsDisabled} onChange={(_, checked) => form.setValue("count", checked ? null : 0, { shouldDirty: true })} />} label="Без ограничения количества" sx={{ minHeight: 44, alignItems: "center", "& .MuiFormControlLabel-label": { fontSize: 13 } }} />}
      </Section>
      <Section title="Внешняя ссылка" icon={<LinkOutlined fontSize="small" />} column={1}>
        <TextField size="small" label="Внешняя ссылка" {...form.register("externalUrl", { validate: value => form.getValues("availability") === "GIVEAWAY" || !!value.trim() || "Укажите внешнюю ссылку" })} disabled={fieldsDisabled} error={!!form.formState.errors.externalUrl} helperText={form.formState.errors.externalUrl?.message} InputProps={{ endAdornment: externalUrl && confirmed ? <InputAdornment position="end"><IconButton component="a" href={externalUrl} target="_blank" rel="noopener noreferrer" aria-label="Открыть источник" color="primary"><OpenInNew fontSize="small" /></IconButton></InputAdornment> : undefined }} />
      </Section>
      <Publication product={product} bot={bot} session={session} confirmed={confirmed} disabled={operation.dirty || fieldsDisabled || giveaway || !writesEnabled} />
      <Section title="Дополнительные действия" icon={<CardGiftcardOutlined fontSize="small" />} column={2}>
        {giveaway ? <>
          <Alert severity="info">Тип товара: розыгрыш. Обратное преобразование в продажу недоступно.</Alert>
          <SettingsFields key={state.revision} values={state.values!.availability === "GIVEAWAY" ? state.values!.giveaway : { enabled: true, telegramUrl: "", startAt: "", endAt: "", winnersCount: 1, rules: "", homeText: "" }} disabled={fieldsDisabled} overlap={state.overlap} onChange={values => form.setValue("giveaway", values, { shouldDirty: true })} />
          <Button component={Link} prefetch={false} href={`/admin/giveaways/${product.id}${returnTo ? `?returnTo=${encodeURIComponent(returnTo)}` : ""}`}>Настройки розыгрыша</Button>
        </> : <Button variant="outlined" startIcon={<CardGiftcardOutlined />} disabled={fieldsDisabled || !operation.canWrite} onClick={() => setConfirmConversion(true)}>Преобразовать в розыгрыш</Button>}
        {!needsRecovery && (operation.dirty || giveaway || (!!state.message && messageSeverity === "error")) && <Button disabled={state.busy} onClick={() => void operation.check()}>Проверить актуальные данные</Button>}
        <Dialog open={confirmConversion} onClose={() => setConfirmConversion(false)}><DialogTitle>Преобразовать товар в розыгрыш?</DialogTitle>
          <DialogContent>Текущий ввод сохранится в черновике. Преобразование будет отправлено при сохранении изменений; обратное преобразование невозможно.</DialogContent>
          <DialogActions><Button onClick={() => setConfirmConversion(false)}>Отмена</Button><Button disabled={!operation.canWrite} onClick={() => { operation.convert(); setConfirmConversion(false); }}>Подтвердить</Button></DialogActions>
        </Dialog>
      </Section>
    </ProductSections>
    <Paper data-testid="admin-product-save-panel" variant="outlined" sx={{ position: "sticky", bottom: 0, zIndex: 2, px: 1.5, pt: 1.25, pb: "calc(10px + env(safe-area-inset-bottom, 0px))", borderRadius: 2, boxShadow: "0 -4px 16px rgba(0,0,0,.06)" }}>
      <Stack direction={{ xs: "column", md: "row" }} gap={1} alignItems={{ xs: "stretch", md: "center" }} justifyContent="space-between">
        <Typography role="status" fontSize={13} fontWeight={600} color={needsRecovery ? "warning.dark" : operation.dirty ? "primary.main" : "text.secondary"} sx={{ minWidth: 0 }}>
          {state.busy ? state.restorePending ? "Восстановление…" : state.attempt ? "Сохранение…" : "Выполняется операция…" : state.attempt ? "Результат записи неизвестен" : needsRecovery ? "Необходима повторная сверка" : state.message && messageSeverity === "error" ? "Ошибка операции" : operation.dirty ? "Есть несохранённые изменения" : state.message === "Изменения сохранены" ? "Изменения сохранены успешно" : "Нет несохранённых изменений"}
        </Typography>
        <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1, "& > button": { flex: { xs: "1 1 0", md: "0 1 auto" }, minWidth: 0, whiteSpace: "normal", fontSize: { xs: 12, md: 13 } } }}>
          <Button variant="outlined" disabled={!operation.dirty || !canAdopt} onClick={discard}>Отменить изменения</Button>
          {!giveaway && product.status === "BLOCKED" && !state.restorePending && <Button variant="outlined" disabled={!operation.canWrite} onClick={form.handleSubmit(() => operation.save(true))}>Сохранить и восстановить</Button>}
          <Button variant="contained" type="submit" disabled={!operation.canWrite}>Сохранить изменения</Button>
        </Box>
      </Stack>
    </Paper>
  </Stack>;
}

function SettingsFields({ values, disabled, overlap, onChange }: { values: GiveawaySettingsValues; disabled: boolean; overlap: boolean; onChange: (values: GiveawaySettingsValues) => void }) {
  const form = useForm<GiveawaySettingsValues>({ defaultValues: values });
  useEffect(() => { const subscription = form.watch(() => onChange(form.getValues())); return () => subscription.unsubscribe(); }, [form, onChange]);
  return <GiveawaySettingsFields form={form} disabled={disabled} windowError={overlap ? "Период пересекается с другим включённым розыгрышем" : undefined} />;
}
