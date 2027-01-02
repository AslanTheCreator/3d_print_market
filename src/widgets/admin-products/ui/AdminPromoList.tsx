import { ContentCopy } from "@mui/icons-material";
import { Box, Button, IconButton, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography } from "@mui/material";
import type { PromoCode, PromoCurrency } from "@/entities/promo-code";
import { formatPromoExpiry, PromoStatusChip } from "./AdminPromoDetails";

const wide = "@container (min-width: 900px)";
const mobileLabel = { display: "block", color: "text.secondary", fontSize: 12, [wide]: { display: "none" } };

export function formatPromoMoney(amount: string, currency: PromoCurrency) {
  if (!/^\d+(?:\.\d+)?$/.test(amount)) return `${amount} ${currency}`;
  const [integer, rawFraction = ""] = amount.split(".");
  const fraction = rawFraction.replace(/0+$/, "");
  if (fraction.length > 20) return `${amount} ${currency}`;
  // Format the integer exactly, then insert the original significant fractional digits.
  const formatter = new Intl.NumberFormat("ru-RU", {
    style: "currency", currency, minimumFractionDigits: fraction.length, maximumFractionDigits: fraction.length,
  });
  return formatter.formatToParts(BigInt(integer)).map(part => part.type === "fraction" ? fraction : part.type === "group" ? " " : part.value).join("");
}

export function AdminPromoList({ rows, onOpen, onCopy }: {
  rows: PromoCode[];
  onOpen: (id: number) => void;
  onCopy: (code: string) => void;
}) {
  return <Table size="small" role="table" aria-label="Список промокодов" sx={{
    display: "block", minWidth: 0, tableLayout: "fixed", [wide]: { display: "table" },
    "& colgroup": { display: "none", [wide]: { display: "table-column-group" } },
    "& .MuiTableHead-root": { display: "none", [wide]: { display: "table-header-group" } },
    "& .MuiTableBody-root": { display: "grid", gap: 1.25, [wide]: { display: "table-row-group" } },
    "& .MuiTableBody-root > .MuiTableRow-root": {
      display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", p: 1.25, gap: 0.75, alignItems: "start",
      border: 1, borderColor: "divider", borderRadius: 2, bgcolor: "background.paper", minWidth: 0,
      [wide]: { display: "table-row", border: 0, borderRadius: 0, p: 0 },
    },
    "& .MuiTableCell-root": {
      minWidth: 0, fontSize: 13, lineHeight: 1.35, verticalAlign: "middle", overflowWrap: "anywhere",
      p: 0, borderBottom: 0, [wide]: { px: 0.75, py: 0.75, borderBottom: 1, borderColor: "divider" },
    },
    "& .MuiTableCell-head": { bgcolor: "#eef0f5", fontWeight: 700, fontSize: 12, py: 1.25, overflowWrap: "normal" },
    "& .promo-code": { gridColumn: "1 / 2", order: 1 },
    "& .promo-status": { gridColumn: "2 / 3", order: 2, justifySelf: "end", [wide]: { justifySelf: "auto" } },
    "& .promo-seller": { gridColumn: "1 / -1", order: 3 },
    "& .promo-discount": { order: 4 },
    "& .promo-minimum": { order: 5 },
    "& .promo-expiry": { gridColumn: "1 / -1", order: 6 },
    "& .promo-actions": { gridColumn: "1 / -1", order: 7, pt: 0.5, [wide]: { pt: 0.75 } },
  }}>
    <colgroup>{[19, 9, 12, 15, 17, 12, 16].map((width, index) => <col key={index} style={{ width: `${width}%` }} />)}</colgroup>
    <TableHead><TableRow>{["Промокод", "Продавец", "Скидка", "Мин. сумма", "Действует до (МСК)", "Статус", "Действия"].map(label =>
      <TableCell key={label} scope="col">{label}</TableCell>)}</TableRow></TableHead>
    <TableBody>{rows.map(promo => <TableRow key={promo.id} hover data-testid={`admin-promo-row-${promo.id}`}>
      <TableCell className="promo-code" component="th" scope="row">
        <Typography fontSize={14} fontWeight={700} sx={{ overflowWrap: "anywhere" }}>{promo.code}</Typography>
        <Typography variant="caption" color="text.secondary">#{promo.id}</Typography>
      </TableCell>
      <TableCell className="promo-seller">
        <Box component="span" sx={{ ...mobileLabel, display: "inline", [wide]: { display: "none" } }}>Продавец: </Box>
        <Box component="span" sx={{ color: "text.secondary" }}>#{promo.sellerId}</Box>
      </TableCell>
      <TableCell className="promo-discount"><Typography sx={mobileLabel}>Скидка</Typography>
        <Box sx={{ fontVariantNumeric: "tabular-nums", fontWeight: 600 }}>{formatPromoMoney(promo.discountAmount, promo.currency)}</Box></TableCell>
      <TableCell className="promo-minimum"><Typography sx={mobileLabel}>Мин. сумма товаров</Typography>
        <Box sx={{ fontVariantNumeric: "tabular-nums" }}>{formatPromoMoney(promo.minGoodsAmount, promo.currency)}</Box></TableCell>
      <TableCell className="promo-expiry"><Typography sx={mobileLabel}>Действует до (МСК)</Typography>{formatPromoExpiry(promo.expiresAt)}</TableCell>
      <TableCell className="promo-status"><PromoStatusChip status={promo.status} /></TableCell>
      <TableCell className="promo-actions">
        <Stack direction="row" gap={0.5} alignItems="center" sx={{ [wide]: { flexWrap: "wrap" } }}>
          <IconButton aria-label={`Копировать промокод ${promo.code}`} onClick={() => onCopy(promo.code)}
            sx={{ width: 44, height: 44, flexShrink: 0, color: "text.primary", border: 1, borderColor: "divider", borderRadius: 1.25 }}><ContentCopy fontSize="small" /></IconButton>
          <Button variant="outlined" aria-label={`Открыть промокод ${promo.code}`} data-admin-promo-open={promo.id}
            onClick={() => onOpen(promo.id)} sx={{ flex: "1 1 0", minWidth: 0, px: 0.75, fontSize: 12, minHeight: 44 }}>Открыть</Button>
        </Stack>
      </TableCell>
    </TableRow>)}</TableBody>
  </Table>;
}
