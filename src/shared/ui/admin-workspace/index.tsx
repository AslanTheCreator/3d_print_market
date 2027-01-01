import type { ReactNode, Ref } from "react";
import { ChevronLeft, ChevronRight } from "@mui/icons-material";
import { Button, Paper, Stack, Typography } from "@mui/material";

export function AdminPageHeader({ title, nested, action, ref }: {
  title: string;
  nested?: boolean;
  action: ReactNode;
  ref?: Ref<HTMLDivElement>;
}) {
  return <Stack ref={ref} direction="row" justifyContent="space-between" alignItems="center" gap={1} sx={{ scrollMarginTop: 72 }}>
    <Typography component={nested ? "h2" : "h1"} fontSize={{ xs: 24, md: 28 }} fontWeight={700}>{title}</Typography>
    {action}
  </Stack>;
}

export function AdminWorkspaceSurface({ children }: { children: ReactNode }) {
  return <Paper variant="outlined" sx={{
    p: { xs: 0, md: 1.5 }, borderRadius: 2, minWidth: 0,
    bgcolor: { xs: "transparent", md: "background.paper" },
    borderWidth: { xs: 0, md: 1 }, borderColor: "divider",
  }}>
    <Stack spacing={1}>{children}</Stack>
  </Paper>;
}

export function AdminWorkspaceFilters({ children }: { children: ReactNode }) {
  return <Stack spacing={0.75} sx={{
    bgcolor: "background.paper", borderStyle: "solid", borderWidth: { xs: 1, md: 0 },
    borderColor: "divider", borderRadius: 2, p: { xs: 1, md: 0 }, minWidth: 0,
  }}>
    {children}
  </Stack>;
}

export function AdminPagination({ page, previousDisabled, nextDisabled, onPageChange }: {
  page: number;
  previousDisabled: boolean;
  nextDisabled: boolean;
  onPageChange: (page: number) => void;
}) {
  return <Stack direction="row" alignItems="center" justifyContent="space-between" gap={1}>
    <Typography variant="body2" fontWeight={600}>Страница {page + 1}</Typography>
    <Stack direction="row" gap={0.5}>
      <Button variant="outlined" color="inherit" startIcon={<ChevronLeft />} disabled={previousDisabled} onClick={() => onPageChange(page - 1)} sx={{ borderColor: "divider", px: 1 }}>Назад</Button>
      <Button variant="outlined" endIcon={<ChevronRight />} disabled={nextDisabled} onClick={() => onPageChange(page + 1)} sx={{ px: 1 }}>Далее</Button>
    </Stack>
  </Stack>;
}
export { AdminEditorSection, AdminEditorSections } from "./AdminEditorSections";
