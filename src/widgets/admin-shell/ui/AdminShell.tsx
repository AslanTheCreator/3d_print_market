"use client";
import { useState, useSyncExternalStore, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import Link from "next/link";
import { MenuRounded, ShoppingBagOutlined, ChatBubbleOutline, Inventory2Outlined, CardGiftcardOutlined, LocalOfferOutlined, SmartToyOutlined, PersonOutline } from "@mui/icons-material";
import { alpha, Box, Button, Divider, Drawer, IconButton, List, ListItemButton, Stack, Tooltip, Typography, useMediaQuery, useTheme } from "@mui/material";
import type { Theme, SxProps } from "@mui/material/styles";
import { useAuth } from "@/entities/session";
import { confirmDiscardChanges } from "@/shared/lib";

const groups = [
  { title: "Операции", items: [{ href: "/admin/orders", label: "Заказы", icon: ShoppingBagOutlined }, { href: "/admin/order-cases", label: "Обращения", icon: ChatBubbleOutline }] },
  { title: "Каталог", items: [{ href: "/admin/products", label: "Товары", icon: Inventory2Outlined }, { href: "/admin/giveaways", label: "Розыгрыши", icon: CardGiftcardOutlined }, { href: "/admin/promocodes", label: "Промокоды", icon: LocalOfferOutlined }] },
  { title: "Управление", items: [{ href: "/admin/agents", label: "Боты", icon: SmartToyOutlined }] },
];
const storageKey = "figurzilla.admin.sidebar.collapsed";
const listeners = new Set<() => void>();
let fallbackCollapsed = false;
let inMemoryOnly = false;
function readCollapsed() {
  if (inMemoryOnly) return fallbackCollapsed;
  try { return window.localStorage.getItem(storageKey) === "true"; }
  catch { return fallbackCollapsed; }
}
function subscribe(notify: () => void) {
  listeners.add(notify);
  window.addEventListener("storage", notify);
  return () => { listeners.delete(notify); window.removeEventListener("storage", notify); };
}
function saveCollapsed(value: boolean) {
  fallbackCollapsed = value;
  try { window.localStorage.setItem(storageKey, String(value)); inMemoryOnly = false; } catch { inMemoryOnly = true; }
  listeners.forEach(notify => notify());
}
const activePath = (pathname: string, href: string) => pathname === href || pathname.startsWith(`${href}/`);

function Navigation({ pathname, collapsed, onNavigate }: { pathname: string; collapsed: boolean; onNavigate: () => void }) {
  const linkStyle: SxProps<Theme> = { minHeight: 44, minWidth: 0, flexGrow: 0, flexShrink: 0, borderRadius: 1.5, gap: 1.5, px: collapsed ? 0 : 1.25, justifyContent: collapsed ? "center" : "flex-start", color: "text.primary", fontSize: 14, fontWeight: 600, "&.Mui-selected": { color: "primary.main", bgcolor: (theme: Theme) => alpha(theme.palette.primary.main, 0.12) }, "&.Mui-selected:hover": { bgcolor: (theme: Theme) => alpha(theme.palette.primary.main, 0.17) } };
  return <Stack component="nav" aria-label="Разделы администрирования" id="admin-navigation" sx={{ width: "100%", height: "100%", minWidth: 0, px: collapsed ? 0.75 : 1.25, py: 2 }}>
    <Box sx={{ flex: 1, minHeight: 0, overflowY: "auto", overflowX: "hidden" }}>
      {groups.map((group, index) => <Box key={group.title} sx={{ mb: 1.5 }}>
        {index > 0 && <Divider sx={{ mb: 1.5 }} />}
        {!collapsed && <Typography variant="caption" fontWeight={700} color="text.secondary" sx={{ px: 1.25, textTransform: "uppercase" }}>{group.title}</Typography>}
        <List disablePadding sx={{ mt: 0.5 }}>{group.items.map(({ href, label, icon: Icon }) => {
          const active = activePath(pathname, href);
          return <Tooltip key={href} title={collapsed ? label : ""} placement="right" arrow>
            <ListItemButton component={Link} href={href} prefetch={false} aria-label={label} aria-current={active ? "page" : undefined} selected={active} onClick={onNavigate} sx={linkStyle}>
              <Icon fontSize="small" sx={{ flexShrink: 0 }} />{!collapsed && <span>{label}</span>}
            </ListItemButton>
          </Tooltip>;
        })}</List>
      </Box>)}
    </Box>
    <Divider sx={{ my: 1 }} />
    <Tooltip title={collapsed ? "В личный кабинет" : ""} placement="right" arrow>
      <ListItemButton component={Link} href="/dashboard" prefetch={false} aria-label="В личный кабинет" onClick={onNavigate} sx={linkStyle}>
        <PersonOutline fontSize="small" sx={{ flexShrink: 0 }} />{!collapsed && <span>В личный кабинет</span>}
      </ListItemButton>
    </Tooltip>
  </Stack>;
}

export function AdminShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const theme = useTheme();
  const desktop = useMediaQuery(theme.breakpoints.up("md"));
  const collapsed = useSyncExternalStore(subscribe, readCollapsed, () => false);
  const [open, setOpen] = useState(false);
  const { logout } = useAuth();
  const currentGroup = groups.find(group => group.items.some(item => activePath(pathname, item.href)));
  const currentItem = currentGroup?.items.find(item => activePath(pathname, item.href));
  const toggleLabel = desktop ? collapsed ? "Развернуть боковую панель" : "Свернуть боковую панель" : "Открыть меню админки";
  const sidebarWidth = collapsed ? 64 : 232;
  return <Box sx={{ minHeight: "100dvh", bgcolor: "#f7f7fa", "& .MuiButton-root": { minHeight: 44 }, "& .MuiIconButton-root": { minWidth: 44, minHeight: 44 } }}>
    <Stack component="header" direction="row" alignItems="center" justifyContent="space-between" data-testid="admin-topbar" sx={{ px: { xs: 0.75, md: 1.25 }, gap: { xs: 0.5, md: 2 }, height: 60, bgcolor: "background.paper", borderBottom: 1, borderColor: "divider", position: "sticky", top: 0, zIndex: theme.zIndex.appBar }}>
      <Stack direction="row" alignItems="center" spacing={{ xs: 0.5, md: 1 }} minWidth={0}>
        <IconButton aria-label={toggleLabel} aria-expanded={desktop ? !collapsed : open} aria-controls={desktop || open ? "admin-navigation" : undefined} onClick={() => desktop ? saveCollapsed(!collapsed) : setOpen(true)}><MenuRounded /></IconButton>
        <Typography data-testid="admin-brand" variant="h6" fontWeight={800} color="primary.main" sx={{ whiteSpace: "nowrap", fontSize: { xs: 18, md: 22 }, letterSpacing: "-0.045em" }}>FIGURZILLA</Typography>
        {currentItem && <Stack direction="row" gap={1} alignItems="center" sx={{ display: { xs: "none", md: "flex" }, pl: 2, whiteSpace: "nowrap" }}>
          <Typography variant="body2" color="text.secondary">{currentGroup?.title}</Typography><Typography variant="body2" color="text.secondary">/</Typography><Typography variant="body2" fontWeight={700}>{currentItem.label}</Typography>
        </Stack>}
      </Stack>
      <Stack direction="row" alignItems="center" spacing={1} flexShrink={0}>
        <Typography variant="body2" fontWeight={600} sx={{ display: { xs: "none", md: "block" }, px: 2, py: 1, bgcolor: "action.hover", borderRadius: 1.5 }}>Администратор</Typography>
        <Button variant="outlined" sx={{ px: { xs: 1, md: 2 }, flexShrink: 0 }} onClick={async () => {
          if (!confirmDiscardChanges()) return;
          try { await logout(); }
          finally { window.location.assign(new URL("/auth/login", window.location.origin)); }
        }}>Выйти</Button>
      </Stack>
    </Stack>
    <Box sx={{ display: "flex", minWidth: 0 }}>
      {desktop ? <Box component="aside" data-testid="admin-sidebar" sx={{ width: sidebarWidth, flexShrink: 0, height: "calc(100dvh - 60px)", position: "sticky", top: 60, borderRight: 1, borderColor: "divider", bgcolor: "background.paper", overflow: "hidden", transition: theme.transitions.create("width", { duration: 180 }), "@media (prefers-reduced-motion: reduce)": { transition: "none" } }}>
        <Navigation pathname={pathname} collapsed={collapsed} onNavigate={() => setOpen(false)} />
      </Box> : <Drawer open={open} onClose={() => setOpen(false)} transitionDuration={0} PaperProps={{ sx: { width: 232, maxWidth: "100vw" } }}>
        <Navigation pathname={pathname} collapsed={false} onNavigate={() => setOpen(false)} />
      </Drawer>}
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Box component="main" sx={{ p: { xs: 2, md: 4 }, maxWidth: 1600, mx: "auto", overflowWrap: "anywhere" }}>{children}</Box>
      </Box>
    </Box>
  </Box>;
}
