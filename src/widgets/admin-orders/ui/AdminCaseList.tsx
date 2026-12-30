import { Balance, CancelOutlined, ChevronRight, CreditCardOutlined } from "@mui/icons-material";
import { Box, Button, Chip, Divider, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from "@mui/material";
import { adminOrderStatuses, OrderStatusChip, parseOrderDateTimestamp, type OrderCaseState, type OrderCaseSummary } from "@/entities/order";
import { formatDateTime, parsePositiveSafeInteger } from "@/shared/lib";

const compactChip = {
  minWidth: 0, maxWidth: "100%", height: "auto", minHeight: 26,
  "& .MuiChip-label": { whiteSpace: "normal", overflowWrap: "anywhere", fontSize: 12, lineHeight: 1.3, px: 0.75, py: 0.5 },
  "& .MuiChip-icon": { ml: 0.75, mr: 0, fontSize: 16, color: "inherit" },
};

function CaseKind({ kind }: { kind: OrderCaseSummary["kind"] }) {
  switch (kind) {
    case "CANCELLATION_REQUEST": return <Chip icon={<CancelOutlined />} label="Запрос отмены" sx={{ ...compactChip, bgcolor: "#fff1dc", color: "#8a4400" }} />;
    case "DISPUTE": return <Chip icon={<Balance />} label="Спор" sx={{ ...compactChip, bgcolor: "#fbe4e9", color: "#a30c37" }} />;
    case "PAYMENT_APPEAL": return <Chip icon={<CreditCardOutlined />} label={<span>Апелляция по оплате<Box component="span" sx={{ position: "absolute", width: "1px", height: "1px", p: 0, m: "-1px", overflow: "hidden", clipPath: "inset(50%)", whiteSpace: "nowrap" }}> — обращение об оплате после отмены заказа</Box></span>} title="Обращение об оплате после отмены заказа" sx={{ ...compactChip, bgcolor: "#e4f2f8", color: "#07556b" }} />;
    default: return <Chip label="Неизвестный тип обращения" sx={compactChip} />;
  }
}

function CaseDate({ value }: { value: OrderCaseSummary["createdAt"] }) {
  const raw = typeof value === "string" ? value.trim() : "";
  const isoDay = /^(\d{4}-\d{2}-\d{2})[T ]\d{2}:\d{2}/.exec(raw)?.[1];
  const legacy = /^\d{2}\.\d{2}\.\d{4}[ T]\d{2}:\d{2}(?::\d{2})?$/.test(raw);
  const day = isoDay ? new Date(`${isoDay}T00:00:00Z`) : null;
  const validIsoDay = day !== null && Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === isoDay;
  if ((!legacy && !validIsoDay) || parseOrderDateTimestamp(raw) === null) return <Typography variant="caption" color="text.secondary">Дата не указана или некорректна</Typography>;
  const formatted = formatDateTime(raw);
  return <Typography variant="body2" sx={{ fontVariantNumeric: "tabular-nums", lineHeight: 1.35 }}>{formatted.replace(/(\d{2}:\d{2}):\d{2}$/, "$1")}</Typography>;
}

function CaseReason({ value }: { value: OrderCaseSummary["openingComment"] }) {
  return <Typography variant="body2" sx={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: 2, overflow: "hidden", lineHeight: 1.4 }}>
    {typeof value === "string" && value.trim() ? value : "Причина не указана"}
  </Typography>;
}

function CaseOrderStatus({ item }: { item: OrderCaseSummary }) {
  return <Box sx={{ minWidth: 0, "& .MuiChip-root": compactChip }}>
    {item.orderStatus && adminOrderStatuses.includes(item.orderStatus) ? <OrderStatusChip status={item.orderStatus} /> : <Typography variant="caption" color="text.secondary">Статус заказа не подтверждён</Typography>}
  </Box>;
}

interface Props {
  items: OrderCaseSummary[];
  desktop: boolean;
  state: OrderCaseState;
  selected: number | null;
  disabled: boolean;
  onSelect: (id: number, trigger: HTMLButtonElement) => void;
}

export function AdminCaseList({ items, desktop, state, selected, disabled, onSelect }: Props) {
  const number = (item: OrderCaseSummary) => {
    const id = parsePositiveSafeInteger(item.caseId);
    return <Button disabled={disabled || id === null} aria-label={`Обращение #${id ?? "не указан"}`} data-admin-case-trigger={`${id}:number`} onClick={event => { if (id !== null) onSelect(id, event.currentTarget); }}
      sx={{ p: 0.25, minWidth: 44, minHeight: 44, justifyContent: "flex-start", textAlign: "left", lineHeight: 1.25, textDecoration: "underline", fontWeight: 700, overflowWrap: "anywhere" }}>
      {id === null ? "Не указан" : `№${id}`}
    </Button>;
  };
  const open = (item: OrderCaseSummary) => {
    const id = parsePositiveSafeInteger(item.caseId);
    return <Button variant={desktop ? "outlined" : "text"} disabled={disabled || id === null} aria-label={`Открыть обращение #${item.caseId ?? "null"}`} data-admin-case-trigger={`${id}:open`} onClick={event => { if (id !== null) onSelect(id, event.currentTarget); }} endIcon={<ChevronRight fontSize="small" />}
      sx={{ minHeight: 44, px: 1, whiteSpace: "nowrap", alignSelf: "end", ...(desktop && { fontSize: 12, "& .MuiButton-endIcon": { ml: 0.25, mr: 0 } }) }}>
      {desktop ? "Открыть" : "Открыть обращение"}
    </Button>;
  };
  const status = (item: OrderCaseSummary) => <Stack spacing={0.25} minWidth={0} alignItems="start">
    <CaseKind kind={item.kind} />
    {item.state !== state && <Typography variant="caption" color="text.secondary">{item.state === "OPEN" || item.state === "RESOLVED" ? "Состояние не совпадает с очередью" : "Состояние обращения не подтверждено"}</Typography>}
  </Stack>;
  const orderNumber = (item: OrderCaseSummary) => {
    const id = parsePositiveSafeInteger(item.orderId);
    return id === null ? "Не указан" : `№${id}`;
  };
  const isSelected = (item: OrderCaseSummary) => selected !== null && item.caseId === selected;

  if (!desktop) return <Stack spacing={1.25} data-testid="admin-case-cards">
    {items.map((item, index) => <Paper key={`${item.caseId ?? "invalid"}:${index}`} variant="outlined" sx={{ p: 1.25, minWidth: 0, borderRadius: 2, bgcolor: isSelected(item) ? "action.selected" : "background.paper", overflowWrap: "anywhere" }}>
      <Stack spacing={0.75} minWidth={0}>
        <Stack direction="row" justifyContent="space-between" alignItems="center" gap={1}>{number(item)}<CaseDate value={item.createdAt} /></Stack>
        {status(item)}
        <Typography variant="body2"><Box component="span" color="text.secondary">Заказ </Box>{orderNumber(item)}</Typography>
        <CaseReason value={item.openingComment} />
        <Divider />
        <Stack direction="row" alignItems="center" justifyContent="space-between" gap={1} flexWrap="wrap">
          <Typography variant="caption" color="text.secondary">Статус заказа</Typography><CaseOrderStatus item={item} />
        </Stack>
        {open(item)}
      </Stack>
    </Paper>)}
  </Stack>;

  return <TableContainer sx={{ borderRadius: 1.5, minWidth: 0 }}>
    <Table aria-label="Обращения по заказам" size="small" sx={{ tableLayout: "fixed", "& .MuiTableCell-root": { px: 1, py: 0.75, fontSize: 14, lineHeight: 1.35, overflowWrap: "anywhere", verticalAlign: "middle", borderColor: "divider" }, "& .MuiTableCell-head": { bgcolor: "#eef0f5", fontSize: 13, fontWeight: 600, py: 1.25 } }}>
      <colgroup>{[11, 8, 17, 23, 13, 17, 11].map((width, index) => <col key={index} style={{ width: `${width}%` }} />)}</colgroup>
      <TableHead><TableRow>{["Обращение", "Заказ", "Тип", "Причина", "Создано", "Статус заказа", "Действия"].map(label => <TableCell key={label} scope="col">{label}</TableCell>)}</TableRow></TableHead>
      <TableBody>{items.map((item, index) => <TableRow key={`${item.caseId ?? "invalid"}:${index}`} selected={isSelected(item)} hover>
        <TableCell component="th" scope="row">{number(item)}</TableCell>
        <TableCell>{orderNumber(item)}</TableCell>
        <TableCell>{status(item)}</TableCell>
        <TableCell><CaseReason value={item.openingComment} /></TableCell>
        <TableCell><CaseDate value={item.createdAt} /></TableCell>
        <TableCell><CaseOrderStatus item={item} /></TableCell>
        <TableCell align="right">{open(item)}</TableCell>
      </TableRow>)}</TableBody>
    </Table>
  </TableContainer>;
}
