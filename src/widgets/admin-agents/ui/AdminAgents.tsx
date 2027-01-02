"use client";
import Link from "next/link";
import { useState } from "react";
import { ChevronRight, Refresh, Search } from "@mui/icons-material";
import { Alert, Box, Button, Chip, Divider, InputAdornment, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from "@mui/material";
import { useAccountSessionKey } from "@/entities/session";
import { useAgents, type AgentSummary } from "@/entities/agent";
import { parsePositiveSafeInteger } from "@/shared/lib";
import { AdminPageHeader, AdminPagination, AdminWorkspaceFilters, AdminWorkspaceSurface } from "@/shared/ui/admin-workspace";
import { RequestFeedback } from "@/shared/ui/request-feedback";

const pageSize = 20;
const wide = "@container (min-width: 720px)";
const queues: ReadonlyArray<{ label: string; status?: AgentSummary["status"] }> = [
  { label: "Все" }, { label: "Активные", status: "ACTIVE" },
  { label: "Ожидающие проверки", status: "WAITING_VERIFY" },
  { label: "Заблокированные", status: "BLOCKED" }, { label: "Удалённые", status: "DELETED" },
];

function AgentStatusChip({ status }: { status: AgentSummary["status"] }) {
  const styles = {
    ACTIVE: { label: "Активен", bgcolor: "#e1f3e5", color: "#12682e" },
    WAITING_VERIFY: { label: "Ожидает проверки", bgcolor: "#fff1dc", color: "#985100" },
    BLOCKED: { label: "Заблокирован", bgcolor: "#fce5e5", color: "#a52020" },
    DELETED: { label: "Удалён", bgcolor: "#eceef2", color: "#494d58" },
  };
  const { label, ...colors } = Object.hasOwn(styles, status) ? styles[status] : {
    label: "Неизвестный статус", bgcolor: "#eceef2", color: "#494d58",
  };
  return <Chip size="small" label={label} sx={{ ...colors, height: "auto", minHeight: 26, maxWidth: "100%", "& .MuiChip-label": { whiteSpace: "normal", overflowWrap: "anywhere", px: 0.75, py: 0.5, fontSize: 12, fontWeight: 600, lineHeight: 1.3 } }} />;
}

function AgentList({ rows }: { rows: AgentSummary[] }) {
  return <Table size="small" role="table" aria-label="Список ботов" sx={{
    display: "block", minWidth: 0, tableLayout: "fixed", [wide]: { display: "table" },
    "& colgroup": { display: "none", [wide]: { display: "table-column-group" } },
    "& .MuiTableHead-root": { display: "none", [wide]: { display: "table-header-group" } },
    "& .MuiTableBody-root": { display: "grid", gap: 1, [wide]: { display: "table-row-group" } },
    "& .MuiTableBody-root > .MuiTableRow-root": {
      display: "grid", gridTemplateColumns: "minmax(0,1.1fr) minmax(0,1fr)", alignItems: "start", gap: 0.75,
      p: 1.25, border: 1, borderColor: "divider", borderRadius: 2, bgcolor: "background.paper", minWidth: 0,
      [wide]: { display: "table-row", p: 0, border: 0, borderRadius: 0 },
    },
    "& .MuiTableCell-root": { minWidth: 0, p: 0, borderBottom: 0, verticalAlign: "middle", overflowWrap: "anywhere", fontSize: 14,
      [wide]: { px: 1, py: 0.75, borderBottom: 1, borderColor: "divider" } },
    "& .MuiTableCell-head": { bgcolor: "#eef0f5", fontWeight: 700, fontSize: 13, py: 1.25 },
    "& .agent-login": { order: 1, gridColumn: "1 / 2" },
    "& .agent-id": { order: 3, gridColumn: "1 / -1" },
    "& .agent-status": { order: 2, gridColumn: "2 / 3", justifySelf: "end" },
    "& .agent-action": { order: 4, gridColumn: "1 / -1" },
  }}>
    <colgroup>{[32, 19, 28, 21].map(width => <col key={width} style={{ width: `${width}%` }} />)}</colgroup>
    <TableHead><TableRow>{["Логин", "ID", "Статус", "Действия"].map(label => <TableCell key={label} scope="col">{label}</TableCell>)}</TableRow></TableHead>
    <TableBody>{rows.map(agent => <TableRow hover key={agent.id} data-testid={`admin-agent-row-${agent.id}`}>
      <TableCell component="th" scope="row" className="agent-login"><Typography fontSize={15} fontWeight={700} sx={{ overflowWrap: "anywhere" }}>{agent.login}</Typography></TableCell>
      <TableCell className="agent-id" sx={{ color: "text.secondary" }}><Box component="span" sx={{ [wide]: { display: "none" } }}>ID: </Box>#{agent.id}</TableCell>
      <TableCell className="agent-status"><AgentStatusChip status={agent.status} /></TableCell>
      <TableCell className="agent-action"><Button component={Link} prefetch={false} href={`/admin/agents/${agent.id}`} variant="outlined" endIcon={<ChevronRight />} fullWidth aria-label="Открыть бота" sx={{ minHeight: 44, mt: { xs: 0.5, md: 0 } }}>Открыть</Button></TableCell>
    </TableRow>)}</TableBody>
  </Table>;
}

export function AdminAgents() {
  const sessionKey = useAccountSessionKey();
  const query = useAgents(sessionKey);
  const [status, setStatus] = useState<AgentSummary["status"]>();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const term = search.trim().toLowerCase();
  const numeric = /^#?\d+$/.test(term);
  const id = numeric ? parsePositiveSafeInteger(term.replace(/^#/, "")) : null;
  const filtered = query.data?.filter(agent => (!status || agent.status === status) &&
    (!term || (numeric ? id === agent.id : agent.login.toLowerCase().includes(term)))) ?? [];
  const lastPage = Math.max(0, Math.ceil(filtered.length / pageSize) - 1);
  const currentPage = Math.min(page, lastPage);
  if (query.data && page !== currentPage) setPage(currentPage);
  const rows = filtered.slice(currentPage * pageSize, (currentPage + 1) * pageSize);
  return <Stack minWidth={0} spacing={1.5} sx={{ containerType: "inline-size" }}>
    <AdminPageHeader title="Боты" action={<Button variant="outlined" color="inherit" startIcon={<Refresh />} disabled={query.isFetching || sessionKey === null} onClick={() => void query.refetch()} sx={{ minHeight: 44, flexShrink: 0 }}>Обновить</Button>} />
    <AdminWorkspaceSurface>
      <AdminWorkspaceFilters>
        <Box role="group" aria-label="Быстрые очереди" sx={{ display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", gap: 0.75, [wide]: { display: "flex", flexWrap: "wrap" } }}>
          {queues.map(queue => <Button key={queue.label} variant={status === queue.status ? "contained" : "outlined"} color={status === queue.status ? "primary" : "inherit"}
            aria-pressed={status === queue.status} onClick={() => { setStatus(queue.status); setPage(0); }}
            sx={{ minHeight: 44, minWidth: 44, px: 0.75, borderColor: "divider", ...(queue.status === "WAITING_VERIFY" && { gridColumn: "1 / -1" }) }}>{queue.label}</Button>)}
        </Box>
        <TextField size="small" fullWidth placeholder="Поиск по логину или ID" value={search} onChange={event => { setSearch(event.target.value); setPage(0); }}
          inputProps={{ "aria-label": "Поиск по логину или ID" }} InputProps={{ startAdornment: <InputAdornment position="start"><Search fontSize="small" /></InputAdornment> }} sx={{ "& .MuiInputBase-root": { minHeight: 44 } }} />
        {(status || search) && <Button onClick={() => { setStatus(undefined); setSearch(""); setPage(0); }} sx={{ alignSelf: "flex-start", minHeight: 44 }}>Сбросить фильтры</Button>}
      </AdminWorkspaceFilters>
      <RequestFeedback pending={query.isPending} error={query.error} retry={() => void query.refetch()} />
      {query.isSuccess && query.data.length === 0 && <Alert severity="info">Ботов пока нет</Alert>}
      {query.isSuccess && query.data.length > 0 && filtered.length === 0 && <Alert severity="info">Боты по выбранным фильтрам не найдены.</Alert>}
      {query.isSuccess && rows.length > 0 && <AgentList rows={rows} />}
      {query.isSuccess && <><Divider /><AdminPagination page={currentPage} previousDisabled={currentPage === 0} nextDisabled={currentPage >= lastPage} onPageChange={setPage} /></>}
    </AdminWorkspaceSurface>
  </Stack>;
}
