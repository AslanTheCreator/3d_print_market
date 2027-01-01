import { Block, CalendarMonthOutlined, CheckCircleOutline, HelpOutline, PlayCircleOutline } from "@mui/icons-material";
import { Chip } from "@mui/material";
import { parseGiveawayDate } from "../lib/giveawayTiming";
import type { AdminGiveawayProduct } from "../model/giveawaySettings";

const dateFormat = new Intl.DateTimeFormat("ru-RU", { timeZone: "Europe/Moscow", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
export function giveawayDateLabel(value?: string | null) {
  const date = parseGiveawayDate(value);
  return date === null ? "Не указана" : dateFormat.format(date);
}

function Badge({ label, tone }: { label: string; tone: "blue" | "green" | "red" | "grey" | "active" }) {
  const colors = {
    blue: { bgcolor: "#e4f2f8", color: "#066480", icon: <CalendarMonthOutlined /> },
    green: { bgcolor: "#e1f3e5", color: "#12682e", icon: <CheckCircleOutline /> },
    active: { bgcolor: "#e1f3e5", color: "#12682e", icon: <PlayCircleOutline /> },
    red: { bgcolor: "#fde5e8", color: "#a80c22", icon: <Block /> },
    grey: { bgcolor: "#eceef2", color: "#494d58", icon: <HelpOutline /> },
  };
  const { icon, ...color } = colors[tone];
  return <Chip icon={icon} label={label} sx={{ ...color, maxWidth: "100%", height: "auto", minHeight: 26, "& .MuiChip-label": { whiteSpace: "normal", overflowWrap: "anywhere", px: 0.5, py: 0.5, fontSize: 11, lineHeight: 1.3 }, "& .MuiChip-icon": { color: "inherit", fontSize: 14, ml: 0.5, mr: 0 } }} />;
}

export function GiveawayStage({ product, now }: { product: AdminGiveawayProduct; now: number }) {
  const start = parseGiveawayDate(product.giveawayStartAt);
  const end = parseGiveawayDate(product.giveawayEndAt);
  if (start === null || end === null || start >= end) return <Badge label="Не определён" tone="grey" />;
  if (now < start) return <Badge label="Запланирован" tone="blue" />;
  if (now >= end) return <Badge label="Период завершён" tone="grey" />;
  return <Badge label="Проходит" tone="active" />;
}
export function GiveawayVisibility({ enabled }: { enabled?: boolean | null }) {
  return typeof enabled !== "boolean" ? <Badge label="Неизвестен" tone="grey" /> : enabled ? <Badge label="Включён" tone="green" /> : <Badge label="Выключен" tone="red" />;
}
