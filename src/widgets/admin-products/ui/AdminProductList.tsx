"use client";
import { useState } from "react";
import Link from "next/link";
import { Block, CheckCircleOutline, ContentCopy, DeleteOutline, History, Launch, MoreVert, RedeemOutlined } from "@mui/icons-material";
import { Box, Button, Chip, IconButton, Menu, MenuItem, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from "@mui/material";
import type { AgentSummary } from "@/entities/agent";
import { useImageMetadataQuery } from "@/entities/image";
import { useAdminProductRelations, type AdminProductDto } from "@/entities/product";
import { getProductStatusAction, useProductStatusBlocked, type ProductStatusAction } from "@/features/admin-product-management";
import { parsePositiveSafeInteger } from "@/shared/lib";
import { useImageSource } from "@/shared/lib/image";
import { ImageFallback } from "@/shared/ui/image-fallback";
import { productCreated, productPrice, productPublicHref, productStock } from "../model/productWorkspace";

const wide = "@container (min-width: 930px)";
const mobileLabel = { display: "block", color: "text.secondary", fontSize: 12, [wide]: { display: "none" } };

function ProductPreview({ product, session, enabled }: { product: AdminProductDto; session: number | null; enabled: boolean }) {
  const relations = useAdminProductRelations(session, product.id, enabled, product.availability === "GIVEAWAY");
  const matches = enabled && relations.isSuccess && relations.data?.id === product.id && relations.data.participantId === product.participantId && relations.data.availability === product.availability;
  const imageId = matches ? parsePositiveSafeInteger(relations.data?.imageIds?.[0]) : null;
  const metadata = useImageMetadataQuery(imageId);
  const source = metadata.data?.find(item => item.id === imageId)?.thumbnailUrl;
  const { src: url, isLoading } = useImageSource(source);
  const [failedSrc, setFailedSrc] = useState<string>();
  const loading = enabled && (isLoading || (!!imageId && !metadata.data && (metadata.isPending || metadata.isFetching)) || relations.isLoading);
  return <Box sx={{ width: 48, height: 48, borderRadius: 1.25, overflow: "hidden", flexShrink: 0 }} data-testid="admin-product-preview">
    {url && failedSrc !== url
      ? <Box key={url} component="img" src={url} alt="" onError={() => setFailedSrc(url)} sx={{ width: "100%", height: "100%", objectFit: "cover" }} />
      : <ImageFallback compact label="Превью недоступно" loading={loading} />}
  </Box>;
}

const statusMeta = {
  ACTIVE: { label: "Активен", color: "#12682e", background: "#e1f3e5", icon: <CheckCircleOutline /> },
  BLOCKED: { label: "Заблокирован", color: "#a80c22", background: "#fde5e8", icon: <Block /> },
  TIME_EXPIRED: { label: "Истёк", color: "#985100", background: "#fff1dc", icon: <History /> },
  AWAITING_GIVEAWAY: { label: "Запланирован розыгрыш", color: "#066480", background: "#e4f2f8", icon: <RedeemOutlined /> },
  DELETED: { label: "Удалён", color: "#494d58", background: "#eceef2", icon: <DeleteOutline /> },
};
const chipSx = { minWidth: 0, maxWidth: "100%", height: "auto", minHeight: 26,
  "& .MuiChip-label": { whiteSpace: "normal", overflowWrap: "anywhere", fontSize: 12, lineHeight: 1.3, px: 0.75, py: 0.5 },
  "& .MuiChip-icon": { ml: 0.75, mr: 0, fontSize: 16, color: "inherit" } };

function ProductStatus({ product }: { product: AdminProductDto }) {
  const meta = Object.hasOwn(statusMeta, product.status) ? statusMeta[product.status] : null;
  return <Chip icon={meta?.icon} label={meta?.label ?? (product.status || "Не указан")} sx={{ ...chipSx, ...(meta && { bgcolor: meta.background, color: meta.color }) }} />;
}

export type ProductCommand = { product: AdminProductDto; action: ProductStatusAction };
type Feedback = { severity: "success" | "error"; message: string };

interface RowProps {
  product: AdminProductDto; session: number | null; bot?: AgentSummary; currentUrl: string;
  readConfirmed: boolean; operationOpen: boolean; onCommand: (command: ProductCommand) => void; onFeedback: (feedback: Feedback) => void;
}

function ProductActions({ product, session, bot, currentUrl, readConfirmed, operationOpen, onCommand, onFeedback }: RowProps) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const blocked = useProductStatusBlocked(session, product.id);
  const action = getProductStatusAction(product);
  const publicHref = productPublicHref(product);
  const validId = parsePositiveSafeInteger(product.id) !== null;
  const editable = validId && !!bot && readConfirmed && product.status !== "DELETED" && ["EXTERNAL_PRODUCT", "GIVEAWAY"].includes(product.availability);
  const canWrite = validId && !!bot && readConfirmed && !operationOpen && !blocked;
  const giveaway = product.availability === "GIVEAWAY";
  const label = action === "BLOCKED" ? "Заблокировать" : action === "ACTIVE" ? "Восстановить" : "Продлить";
  const closeMenu = () => setAnchor(null);
  async function copyId() {
    closeMenu();
    try {
      await navigator.clipboard.writeText(String(product.id));
      onFeedback({ severity: "success", message: `ID #${product.id} скопирован` });
    } catch {
      onFeedback({ severity: "error", message: "Не удалось скопировать ID товара" });
    }
  }
  return <Stack direction="row" alignItems="center" justifyContent={{ xs: "space-between", sm: "flex-end" }} gap={0.5} flexWrap="nowrap" minWidth={0}>
    {editable && <Button component={Link} prefetch={false} variant="outlined" aria-label={giveaway ? "Настройки розыгрыша" : "Редактировать"}
      href={`${giveaway ? "/admin/giveaways" : "/admin/products"}/${product.id}?returnTo=${encodeURIComponent(currentUrl)}`}
      sx={{ minHeight: 44, minWidth: 0, px: 0.8, fontSize: 12, flex: "1 1 0", whiteSpace: "normal", overflowWrap: "anywhere" }}>{giveaway ? "Настройки" : "Редактировать"}</Button>}
    <IconButton aria-label={`Действия товара #${product.id}`} aria-haspopup="menu" aria-expanded={!!anchor} data-admin-product-menu={product.id}
      onClick={event => setAnchor(event.currentTarget)} disabled={!validId} sx={{ width: 44, height: 44, flexShrink: 0, ml: "auto", color: "text.primary", ...(anchor && { bgcolor: "action.selected", color: "primary.main" }) }}><MoreVert /></IconButton>
    <Menu anchorEl={anchor} open={!!anchor} onClose={closeMenu} MenuListProps={{ "aria-label": `Действия товара #${product.id}`, sx: { "& .MuiMenuItem-root": { minHeight: 44, gap: 1, whiteSpace: "normal", fontSize: 14 } } }}>
      {action && !!bot && <MenuItem disabled={!canWrite} onClick={() => { closeMenu(); onCommand({ product, action }); }} sx={{ color: action === "BLOCKED" ? "error.main" : "inherit" }}>
        {action === "BLOCKED" ? <Block fontSize="small" /> : <History fontSize="small" />}{label}
      </MenuItem>}
      <MenuItem onClick={() => void copyId()} disabled={!validId}><ContentCopy fontSize="small" />Копировать ID</MenuItem>
      {publicHref && <MenuItem component="a" href={publicHref} target="_blank" rel="noopener noreferrer" onClick={closeMenu}><Launch fontSize="small" />Открыть на сайте</MenuItem>}
    </Menu>
  </Stack>;
}

function ProductRow(props: RowProps) {
  const { product, session, bot, readConfirmed } = props;
  const href = productPublicHref(product);
  const title = <Stack direction="row" alignItems="center" gap={1} minWidth={0}>
    <ProductPreview product={product} session={session} enabled={readConfirmed} />
    <Box minWidth={0}>
      <Typography title={product.name} fontSize={14} fontWeight={650} sx={{ overflowWrap: "anywhere", lineHeight: 1.35, [wide]: { display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: 2, overflow: "hidden" } }}>{product.name || "Название не указано"}</Typography>
      <Typography variant="caption" color="text.secondary">#{product.id}</Typography>
    </Box>
  </Stack>;
  return <TableRow data-testid={`admin-product-row-${product.id}`} hover>
    <TableCell className="product-name" component="th" scope="row">
      {href ? <Box component="a" href={href} target="_blank" rel="noopener noreferrer" title="Открыть публичную карточку в новой вкладке" sx={{
        display: "block", color: "text.primary", textDecoration: "none", minHeight: 44, borderRadius: 1.25,
        "&:hover": { color: "primary.main", textDecoration: "underline" }, "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: 2 },
      }}>{title}</Box> : title}
    </TableCell>
    <TableCell className="product-bot"><Typography sx={mobileLabel}>Бот</Typography><Typography fontSize={{ xs: 14, md: 13 }} fontWeight={600} color={bot ? "primary.main" : "text.secondary"} sx={{ overflowWrap: "anywhere" }}>{bot?.login || product.participantId || "Не указан"}</Typography></TableCell>
    <TableCell className="product-price"><Typography sx={mobileLabel}>Цена</Typography><Typography fontSize={{ xs: 14, md: 13 }} fontWeight={{ xs: 700, md: 500 }} sx={{ fontVariantNumeric: "tabular-nums" }}>{productPrice(product)}</Typography></TableCell>
    <TableCell className="product-stock"><Typography sx={mobileLabel}>Остаток</Typography>{productStock(product)}</TableCell>
    <TableCell className="product-created"><Typography sx={mobileLabel}>Создан</Typography>{productCreated(product.createdAt)}</TableCell>
    <TableCell className="product-status"><ProductStatus product={product} /></TableCell>
    <TableCell className="product-actions"><ProductActions {...props} /></TableCell>
  </TableRow>;
}

export function AdminProductList({ products, agents, confirmed, ...props }: Omit<RowProps, "product" | "bot" | "readConfirmed"> & {
  products: AdminProductDto[]; agents?: AgentSummary[]; confirmed: ReadonlySet<string>;
}) {
  return <TableContainer sx={{ minWidth: 0, borderRadius: 1.5 }}>
    <Table size="small" aria-label="Товары ботов" sx={{
      display: "block", minWidth: 0, tableLayout: "fixed", [wide]: { display: "table" },
      "& colgroup": { display: "none", [wide]: { display: "table-column-group" } },
      "& .MuiTableHead-root": { display: "none", [wide]: { display: "table-header-group" } },
      "& .MuiTableBody-root": { display: "flex", flexDirection: "column", gap: 1.25, [wide]: { display: "table-row-group" } },
      "& .MuiTableBody-root > .MuiTableRow-root": {
        display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", p: 1.25, gap: 0.75, alignItems: "start",
        border: 1, borderColor: "divider", borderRadius: 2, bgcolor: "background.paper", minWidth: 0,
        [wide]: { display: "table-row", border: 0, borderRadius: 0, p: 0 },
      },
      "& .MuiTableCell-root": {
        minWidth: 0, overflowWrap: "anywhere", fontSize: 14, lineHeight: 1.35, verticalAlign: "middle",
        p: 0, borderBottom: 0, [wide]: { px: 0.75, py: 0.5, borderBottom: 1, borderColor: "divider" },
      },
      "& .MuiTableCell-head": { bgcolor: "#eef0f5", fontWeight: 700, fontSize: 13, py: 1.25 },
      "& .product-name": { gridColumn: "1 / -1", order: 1 },
      "& .product-status": { gridColumn: "1 / -1", order: 2 },
      "& .product-bot": { gridColumn: "1 / -1", order: 3 },
      "& .product-price": { order: 4 }, "& .product-stock": { order: 5, [wide]: { fontSize: 12 } },
      "& .product-created": { gridColumn: "1 / -1", order: 6, [wide]: { fontSize: 12.5 } },
      "& .product-actions": { gridColumn: "1 / -1", order: 7, pt: 0.75, borderTop: 1, borderColor: "divider", [wide]: { pt: 0.5, borderTop: 0 } },
    }}>
      <colgroup>{[22.5, 9.5, 12, 10, 12, 15.5, 18.5].map((width, index) => <col key={index} style={{ width: `${width}%` }} />)}</colgroup>
      <TableHead><TableRow>{["Товар", "Бот", "Цена", "Остаток", "Создан", "Статус", "Действия"].map(label => <TableCell key={label} scope="col">{label}</TableCell>)}</TableRow></TableHead>
      <TableBody>{products.map(product => <ProductRow key={`${product.participantId}:${product.id}`} product={product} bot={agents?.find(agent => agent.id === product.participantId)} readConfirmed={confirmed.has(`${product.participantId}:${product.id}`)} {...props} />)}</TableBody>
    </Table>
  </TableContainer>;
}
