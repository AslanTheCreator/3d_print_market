"use client";
import { useEffect, useRef, useState } from "react";
import { Refresh } from "@mui/icons-material";
import { Alert, Box, Button, Divider, Drawer, Stack, Tab, Tabs } from "@mui/material";
import { useAccountSessionKey } from "@/entities/session";
import { useAdminOrderCases, type OrderCaseState } from "@/entities/order";
import { confirmDiscardChanges, parseNonNegativeSafeInteger, parsePositiveSafeInteger, useUrlState } from "@/shared/lib";
import { AdminPageHeader, AdminPagination, AdminWorkspaceFilters, AdminWorkspaceSurface } from "@/shared/ui/admin-workspace";
import { RequestFeedback } from "@/shared/ui/request-feedback";
import { AdminCaseDetail } from "./AdminCaseDetail";
import { AdminCaseList } from "./AdminCaseList";

export function AdminOrderCases() {
  const session = useAccountSessionKey();
  const { params, set } = useUrlState();
  const state = params.get("state") === "RESOLVED" ? "RESOLVED" : "OPEN";
  const parsedPage = parseNonNegativeSafeInteger(params.get("page")) ?? 0;
  const page = Number.isSafeInteger(parsedPage * 50) ? parsedPage : 0;
  const selected = parsePositiveSafeInteger(params.get("case"));
  const query = useAdminOrderCases(session, state, page);
  const heading = useRef<HTMLDivElement>(null);
  const workspace = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [desktop, setDesktop] = useState(false);
  const opener = useRef<{ element: HTMLButtonElement; key: string | undefined; session: number | null } | null>(null);
  useEffect(() => {
    const node = list.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => setDesktop(entry.contentRect.width >= 900));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const invalidPage = params.has("page") && params.get("page") !== String(page);
    const invalidState = params.has("state") && params.get("state") !== state;
    const invalidCase = params.has("case") && selected === null;
    if (invalidPage || invalidState || invalidCase) set({ ...(invalidPage || invalidState ? { state, page } : {}), ...(invalidCase && { case: null }) });
  }, [params, page, state, selected, set]);
  const change = (values: Record<string, string | number | null>) => {
    if (!confirmDiscardChanges()) return false;
    set(values);
    return true;
  };
  const openCase = (id: number, trigger: HTMLButtonElement) => {
    if (change({ case: id })) opener.current = { element: trigger, key: trigger.dataset.adminCaseTrigger, session };
  };
  const restoreFocus = () => {
    if (selected !== null) return;
    const saved = opener.current;
    opener.current = null;
    if (saved && saved.session !== session) return;
    if (saved?.element.isConnected && !saved.element.disabled) {
      if (document.activeElement === document.body) saved.element.focus({ preventScroll: true });
      return;
    }
    const replacement = saved && Array.from(workspace.current?.querySelectorAll<HTMLButtonElement>("[data-admin-case-trigger]") ?? []).find(button => button.dataset.adminCaseTrigger === saved.key && !button.disabled);
    if (replacement) replacement.focus();
    else workspace.current?.focus({ preventScroll: true });
  };
  const changePage = (nextPage: number) => {
    if (change({ page: nextPage, case: null })) heading.current?.scrollIntoView({ block: "start" });
  };
  return <Stack spacing={1.5} minWidth={0} ref={workspace} tabIndex={-1}>
    <AdminPageHeader title="Обращения" ref={heading} action={<Button variant="outlined" color="inherit" startIcon={<Refresh />} disabled={query.isFetching} onClick={() => void query.refetch()} sx={{ borderColor: "divider", px: 1.5, minHeight: 44 }}>Обновить</Button>} />
    <AdminWorkspaceSurface>
      <AdminWorkspaceFilters>
        <Tabs aria-label="Состояние обращений" value={state} onChange={(_, value: OrderCaseState) => change({ state: value, page: 0, case: null })}
          sx={{ minHeight: 44, "& .MuiTabs-indicator": { display: "none" }, "& .MuiTabs-flexContainer": { gap: 0.75 }, "& .MuiTab-root": { border: 1, borderColor: "divider", borderRadius: 1.5, minWidth: 0, minHeight: 44, px: { xs: 1, md: 2 }, fontSize: { xs: 12, md: 14 }, textTransform: "none", fontWeight: 600 }, "& .MuiTab-root.Mui-selected": { bgcolor: "primary.main", color: "primary.contrastText", borderColor: "primary.main" }, "& .MuiTab-root.Mui-focusVisible": { outline: "2px solid", outlineColor: "primary.dark", outlineOffset: -2 } }}>
          <Tab value="OPEN" label="Открытые" /><Tab value="RESOLVED" label="Завершённые" />
        </Tabs>
      </AdminWorkspaceFilters>
      <Divider />
      <RequestFeedback pending={query.isFetching} error={query.error} retry={() => void query.refetch()} />
      {query.isError && !!query.data?.length && <Alert severity="warning">Показаны данные последнего успешного чтения. Обновите очередь перед открытием обращения.</Alert>}
      {query.isSuccess && !query.isFetching && !query.data.length && <Alert severity="info">{page ? "На этой странице обращений нет. Вернитесь на предыдущую." : state === "OPEN" ? "Открытых обращений нет" : "Обращений в этой выборке нет."}</Alert>}
      <Box ref={list} minWidth={0}>
        {!!query.data?.length && <AdminCaseList items={query.data} desktop={desktop} state={state} selected={selected} disabled={query.isFetching || !query.isSuccess} onSelect={openCase} />}
      </Box>
      <Divider />
      <AdminPagination page={page} previousDisabled={page === 0 || query.isFetching} nextDisabled={query.isFetching || !query.isSuccess || (query.data?.length ?? 0) < 50 || !Number.isSafeInteger((page + 1) * 50)} onPageChange={changePage} />
    </AdminWorkspaceSurface>
    <Drawer anchor="right" open={selected !== null} onClose={() => change({ case: null })} slotProps={{ backdrop: { sx: { top: { md: 60 } } } }} SlideProps={{ onExited: restoreFocus }} PaperProps={{ role: "dialog", "aria-label": `Обращение №${selected}`, sx: { width: { xs: "100%", md: 1080 }, maxWidth: "100%", top: { md: 60 }, height: { xs: "100%", md: "calc(100% - 60px)" }, borderTopLeftRadius: { md: 2 }, borderBottomLeftRadius: { md: 2 }, overflow: "hidden", "& .MuiButton-root": { minHeight: 44 }, "& .MuiIconButton-root": { minHeight: 44, minWidth: 44 } } }}>
      {selected !== null && <AdminCaseDetail key={`${session}:${selected}`} caseId={selected} session={session} close={() => set({ case: null })} />}
    </Drawer>
  </Stack>;
}
