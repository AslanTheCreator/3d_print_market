import { Block, CheckCircleOutline, DeleteOutline, History, RedeemOutlined } from "@mui/icons-material";
import { Chip } from "@mui/material";
import type { AdminProductDto } from "../model/admin";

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

export function AdminProductStatus({ product, unknownLabel }: { product: { status?: AdminProductDto["status"] | null }; unknownLabel?: string }) {
  const meta = product.status && Object.hasOwn(statusMeta, product.status) ? statusMeta[product.status] : null;
  return <Chip icon={meta?.icon} label={meta?.label ?? (unknownLabel || product.status || "Не указан")} sx={{ ...chipSx, ...(unknownLabel && { "& .MuiChip-label": { ...chipSx["& .MuiChip-label"], fontSize: 11, px: 0.5 }, "& .MuiChip-icon": { ...chipSx["& .MuiChip-icon"], fontSize: 14, ml: 0.5 } }), ...(meta && { bgcolor: meta.background, color: meta.color }) }} />;
}
