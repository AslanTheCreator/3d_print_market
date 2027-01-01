import type { ReactNode } from "react";
import { Paper, Stack, Typography } from "@mui/material";

export function GiveawaySavePanel({ status, children }: { status: string; children: ReactNode }) {
  return <Paper variant="outlined" sx={{ position: "sticky", bottom: 0, zIndex: 2, px: 1.5, pt: 1.25, pb: "calc(10px + env(safe-area-inset-bottom, 0px))", borderRadius: 2, boxShadow: "0 -4px 16px rgba(0,0,0,.06)" }}>
    <Stack direction={{ xs: "column", md: "row" }} gap={1} alignItems={{ xs: "stretch", md: "center" }} justifyContent="space-between">
      <Typography role="status" fontSize={13} fontWeight={600} color="text.secondary">{status}</Typography>
      <Stack direction="row" gap={1} flexWrap="wrap" sx={{ "& > button": { flex: { xs: "1 1 0", md: "0 1 auto" }, minWidth: 0, whiteSpace: "normal" } }}>{children}</Stack>
    </Stack>
  </Paper>;
}
