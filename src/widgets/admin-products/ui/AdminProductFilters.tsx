"use client";
import { Search } from "@mui/icons-material";
import { Box, Button, Divider, InputAdornment, MenuItem, Select, Stack, TextField } from "@mui/material";
import type { AgentSummary } from "@/entities/agent";
import { AdminWorkspaceFilters } from "@/shared/ui/admin-workspace";
import { productStatuses } from "../model/productWorkspace";

const queues = [
  { value: "", label: "Все" }, { value: "ACTIVE", label: "Активные" },
  { value: "BLOCKED", label: "Заблокированные" }, { value: "TIME_EXPIRED", label: "Истёкшие" },
];
const menuProps = { MenuListProps: { sx: { "& .MuiMenuItem-root": { minHeight: 44, whiteSpace: "normal" } } } };

interface Props {
  fixedAgent: boolean; agents?: AgentSummary[]; agent?: number; status: string;
  draft: string; filtered: boolean; changeSearch: (value: string) => void; submitSearch: () => void;
  onAgentChange: (value: number | string | null) => void; onStatusChange: (value: string | null) => void; onReset: () => void;
}

export function AdminProductFilters({ fixedAgent, agents, agent, status, draft, filtered, changeSearch, submitSearch, onAgentChange, onStatusChange, onReset }: Props) {
  // Retain a selected bot in the selector while its directory is being refreshed.
  const agentMissing = agent !== undefined && !agents?.some(item => item.id === agent);
  return <AdminWorkspaceFilters>
    <Stack direction="row" gap={0.75} role="group" aria-label="Быстрые очереди товаров" sx={{
      display: { xs: "grid", sm: "flex" }, gridTemplateColumns: "repeat(2, minmax(0, 1fr))", flexWrap: "wrap", "& .MuiButton-root": { minHeight: 44, minWidth: 44, px: { xs: 0.75, md: 1.75 }, fontSize: { xs: 12, md: 14 }, borderColor: "divider", flexShrink: 0 },
    }}>
      {queues.map(queue => <Button key={queue.value} variant={status === queue.value ? "contained" : "outlined"} color={status === queue.value ? "primary" : "inherit"} aria-pressed={status === queue.value}
        onClick={() => onStatusChange(queue.value || null)}>{queue.label}</Button>)}
    </Stack>
    <Divider />
    <Box sx={{
      display: "grid", gap: 1, minWidth: 0, alignItems: "center",
      gridTemplateColumns: fixedAgent ? "minmax(0, 1fr)" : "repeat(2, minmax(0, 1fr))",
      "@container (min-width: 700px)": { gridTemplateColumns: fixedAgent ? "minmax(0, 2fr) minmax(0, 1fr) auto" : "minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1.15fr) auto" },
      "& .MuiInputBase-root": { minHeight: 44, minWidth: 0, fontSize: 14 },
      "& .MuiOutlinedInput-input": { minHeight: 44, height: 44, boxSizing: "border-box", py: 1.25 },
      "& .MuiSelect-select": { minHeight: "44px !important", boxSizing: "border-box", py: 1.25, overflow: "hidden", textOverflow: "ellipsis" },
    }}>
      <TextField size="small" placeholder="Поиск по названию или ID" value={draft} inputProps={{ "aria-label": "Поиск по названию или ID" }} onChange={event => changeSearch(event.target.value)}
        onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); submitSearch(); } }}
        InputProps={{ startAdornment: <InputAdornment position="start"><Search fontSize="small" /></InputAdornment> }}
        sx={{ gridColumn: "1 / -1", "@container (min-width: 700px)": { gridColumn: "auto" } }} />
      {!fixedAgent && <Select size="small" displayEmpty value={agent ?? ""} inputProps={{ "aria-label": "Бот" }} MenuProps={menuProps} onChange={event => onAgentChange(event.target.value || null)}>
        <MenuItem value="">Все боты</MenuItem>
        {agentMissing && <MenuItem value={agent}>#{agent}</MenuItem>}
        {agents?.map(item => <MenuItem key={item.id} value={item.id}>{item.login}</MenuItem>)}
      </Select>}
      <Select size="small" displayEmpty value={status} inputProps={{ "aria-label": "Статус товара" }} MenuProps={menuProps} onChange={event => onStatusChange(event.target.value || null)}>
        <MenuItem value="">Все статусы</MenuItem>
        {Object.entries(productStatuses).map(([value, text]) => <MenuItem key={value} value={value}>{text}</MenuItem>)}
        {status && !Object.hasOwn(productStatuses, status) && <MenuItem value={status}>{status}</MenuItem>}
      </Select>
      {filtered && <Button onClick={onReset} sx={{ gridColumn: "1 / -1", justifySelf: "start", minHeight: 44, "@container (min-width: 700px)": { gridColumn: "auto" } }}>Сбросить</Button>}
    </Box>
  </AdminWorkspaceFilters>;
}
