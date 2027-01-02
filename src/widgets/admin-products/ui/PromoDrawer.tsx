import { Close } from "@mui/icons-material";
import { Box, Drawer, IconButton, Paper, Stack, Typography } from "@mui/material";
import type { ReactNode } from "react";

export function PromoDrawer({ open, title, onClose, children, busy = false }: {
  open: boolean; title: string; onClose: () => void; children: ReactNode; busy?: boolean;
}) {
  return <Drawer anchor="right" open={open} onClose={onClose}
    slotProps={{ backdrop: { sx: { top: { md: 60 } } } }}
    PaperProps={{ role: "dialog", "aria-label": title, "aria-modal": true, sx: {
      width: { xs: "100%", md: 550 }, maxWidth: "100%", minWidth: 0,
      top: { md: 60 }, height: { xs: "100%", md: "calc(100% - 60px)" },
      borderTopLeftRadius: { md: 2 }, borderBottomLeftRadius: { md: 2 }, overflow: "hidden",
      "& .MuiButton-root": { minHeight: 44, overflowWrap: "anywhere" },
      "& .MuiIconButton-root": { minHeight: 44, minWidth: 44 },
    } }}>
    <Stack direction="row" alignItems="center" justifyContent="space-between" gap={1}
      sx={{ px: { xs: 1.5, sm: 2 }, py: 0.75, flexShrink: 0, borderBottom: 1, borderColor: "divider" }}>
      <Typography component="h2" fontSize={20} fontWeight={700} sx={{ overflowWrap: "anywhere", minWidth: 0 }}>{title}</Typography>
      <IconButton aria-label="Закрыть" disabled={busy} onClick={onClose}><Close /></IconButton>
    </Stack>
    {children}
  </Drawer>;
}

export function PromoSection({ title, children }: { title: string; children: ReactNode }) {
  return <Paper variant="outlined" component="section" sx={{ borderRadius: 2, minWidth: 0 }}>
    <Typography component="h3" fontSize={14} fontWeight={700} sx={{ px: 1.5, py: 0.75, bgcolor: "#eef0f5", borderRadius: "8px 8px 0 0" }}>{title}</Typography>
    <Stack spacing={1} sx={{ p: 1.25, minWidth: 0, "& .MuiInputBase-root": { minHeight: 44, fontSize: 14 }, "& .MuiFormControl-root": { minWidth: 0 } }}>{children}</Stack>
  </Paper>;
}

export function PromoDrawerBody({ children }: { children: ReactNode }) {
  return <Box data-testid="promo-drawer-body" sx={{ flex: "1 1 0", minHeight: 0, overflowY: "auto", overflowX: "hidden", px: { xs: 1.5, sm: 2 }, py: 1.5 }}>
    <Stack spacing={1.5} minWidth={0}>{children}</Stack>
  </Box>;
}
