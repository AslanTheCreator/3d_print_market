import { Box, Paper, Skeleton, Stack } from "@mui/material";
import type { ReactNode } from "react";
import { PageHeader } from "@/shared/ui/page-header";

export const OrdersLoadingSkeleton = ({ icon, title }: { icon: ReactNode; title: string; userRole: "seller" | "customer" }) => (
  <Stack role="status" aria-label={`Загрузка раздела «${title}»`} spacing={1.5} sx={{ width: "100%", py: { xs: 0.5, sm: 2 } }}>
    <Box sx={{ display: { xs: "none", md: "block" } }}><PageHeader title={title} icon={icon} /></Box>
    <Box sx={{ display: "flex", flexWrap: { xs: "nowrap", md: "wrap" }, overflow: "hidden", gap: 0.75 }}>
      {[66, 156, 100, 120, 110, 82].map(width => <Skeleton key={width} variant="rounded" width={width} height={44} sx={{ flexShrink: 0 }} />)}
    </Box>
    <Stack direction="row" justifyContent="space-between" alignItems="center" gap={1}>
      <Skeleton width={132} height={28} />
      <Skeleton variant="rounded" sx={{ width: { xs: 184, sm: 220 }, flexShrink: 0 }} height={44} />
    </Stack>
    {[0, 1].map(item => <Paper key={item} variant="outlined" sx={{ p: { xs: 1.5, md: 1.25 }, borderRadius: 2 }}>
      <Box sx={{ display: "grid", rowGap: 0.75, columnGap: 2, alignItems: "center", gridTemplateColumns: { xs: "minmax(0, 1fr)", md: "minmax(0, 1fr) auto" } }}>
        <Stack direction="row" justifyContent="space-between" sx={{ gridColumn: "1 / -1" }}>
          <Skeleton variant="rounded" width={140} height={24} />
          <Skeleton width={132} height={24} />
        </Stack>
        <Stack spacing={0.75} minWidth={0}>
          <Stack direction="row" spacing={1.5}>
            <Skeleton variant="rounded" width={72} height={72} sx={{ flexShrink: 0 }} />
            <Box sx={{ flex: 1 }}><Skeleton width="90%" /><Skeleton width="65%" /><Skeleton sx={{ display: { xs: "none", md: "block" } }} width="45%" height={24} /></Box>
          </Stack>
          <Skeleton sx={{ display: { xs: "block", md: "none" } }} width="45%" height={24} />
        </Stack>
        <Stack spacing={{ xs: 0.75, md: 0.5 }} justifyContent="center" alignItems={{ md: "flex-end" }}>
          <Skeleton variant="rounded" height={44} sx={{ width: { xs: "100%", md: 176 } }} />
          <Skeleton variant="rounded" height={44} sx={{ width: { xs: "100%", md: 112 } }} />
        </Stack>
      </Box>
    </Paper>)}
  </Stack>
);
