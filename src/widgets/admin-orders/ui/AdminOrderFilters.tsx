import { Box, Button, Divider, MenuItem, Select, Stack } from "@mui/material";
import type { AgentSummary } from "@/entities/agent";
import { adminOrderStatuses, getOrderStatusMeta, type OrderStatus } from "@/entities/order";
import { AdminWorkspaceFilters } from "@/shared/ui/admin-workspace";

const queues = [
  { status: undefined, label: "Все" },
  { status: "BOOKED", label: "Новые" },
  { status: "AWAITING_PREPAYMENT_APPROVAL", label: "Проверка предоплаты" },
  { status: "ASSEMBLING", label: "К отправке" },
] as const;

const menuProps = { MenuListProps: { sx: { "& .MuiMenuItem-root": { whiteSpace: "normal", minHeight: 44 } } } };

interface Props {
  fixedAgent: boolean;
  agents?: AgentSummary[];
  agent?: number;
  status?: OrderStatus;
  desktop: boolean;
  filtered: boolean;
  onAgentChange: (agent: string | number | null) => void;
  onStatusChange: (status: OrderStatus | null) => void;
  onReset: () => void;
}

export function AdminOrderFilters({ fixedAgent, agents, agent, status, desktop, filtered, onAgentChange, onStatusChange, onReset }: Props) {
  return <AdminWorkspaceFilters>
    <Stack direction="row" gap={0.75} role="group" aria-label="Быстрые очереди" sx={{
      overflowX: "auto", p: 0.5, mx: -0.5,
      "& .MuiButton-root": { flexShrink: 0, px: { xs: 1, md: 2 }, fontSize: { xs: 12, md: 14 } },
    }}>
      {queues.map(queue => <Button
        key={queue.label}
        variant={status === queue.status ? "contained" : "outlined"}
        color={status === queue.status ? "primary" : "inherit"}
        aria-label={queue.label}
        aria-pressed={status === queue.status}
        onClick={() => onStatusChange(queue.status ?? null)}
        sx={{ borderColor: "divider" }}
      >
        {!desktop && queue.status === "AWAITING_PREPAYMENT_APPROVAL" ? "Предоплата" : queue.label}
      </Button>)}
    </Stack>
    <Divider />
    <Box sx={{
      display: "grid",
      gridTemplateColumns: {
        xs: fixedAgent ? "minmax(0, 1fr)" : "repeat(2, minmax(0, 1fr))",
        md: fixedAgent ? "minmax(0, 360px) auto" : "repeat(2, minmax(0, 360px)) auto",
      },
      gap: 1, alignItems: "center",
      "& .MuiSelect-select": { minHeight: "44px !important", boxSizing: "border-box", py: 1.25, fontSize: 14 },
      "& .MuiInputBase-root": { minWidth: 0, minHeight: 44 },
    }}>
      {!fixedAgent && <Select size="small" displayEmpty value={agent ?? ""} inputProps={{ "aria-label": "Бот" }} onChange={event => onAgentChange(event.target.value || null)} MenuProps={menuProps}>
        <MenuItem value="">Все боты</MenuItem>
        {agents?.map(item => <MenuItem key={item.id} value={item.id}>{item.login}</MenuItem>)}
      </Select>}
      <Select<OrderStatus | "">
        size="small" displayEmpty value={status ?? ""} inputProps={{ "aria-label": "Статус заказа" }}
        onChange={event => onStatusChange((event.target.value || null) as OrderStatus | null)}
        MenuProps={menuProps}
      >
        <MenuItem value="">Все статусы</MenuItem>
        {adminOrderStatuses.map(value => <MenuItem key={value} value={value}>{getOrderStatusMeta(value).label}</MenuItem>)}
      </Select>
      {filtered && <Button onClick={onReset} sx={{ gridColumn: { xs: "1 / -1", md: "auto" }, justifySelf: "start" }}>Сбросить</Button>}
    </Box>
  </AdminWorkspaceFilters>;
}
