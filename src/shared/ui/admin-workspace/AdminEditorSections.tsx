"use client";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { Box, Paper, Stack, Typography } from "@mui/material";

const wide = "@container (min-width: 760px)";

export function AdminEditorSection({ title, icon, column, children }: { title: string; icon: ReactNode; column: 1 | 2; children: ReactNode }) {
  return <Paper component="section" variant="outlined" sx={{ minWidth: 0, [wide]: { gridColumn: column }, overflow: "visible", borderRadius: 2 }}>
    <Stack direction="row" alignItems="center" gap={1} sx={{ px: 1.5, py: 1, bgcolor: "#f4f4f7", borderBottom: 1, borderColor: "divider", borderRadius: "8px 8px 0 0" }}>
      {icon}<Typography component="h2" fontSize={15} fontWeight={700}>{title}</Typography>
    </Stack>
    <Stack spacing={1.25} sx={{ p: 1.25, minWidth: 0, "& .MuiInputBase-root": { minHeight: 44, fontSize: 14 }, "& .MuiFormControl-root": { minWidth: 0 }, "& input, & textarea, & [role=combobox]": { scrollMarginBlock: "76px 160px" } }}>{children}</Stack>
  </Paper>;
}

export function AdminEditorSections({ children }: { children: ReactNode }) {
  const grid = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const container = grid.current!;
    const sections = Array.from(container.children) as HTMLElement[];
    // Dense one-pixel grid tracks pack both desktop columns independently while the DOM follows mobile reading order.
    const measure = (section: HTMLElement) => section.style.setProperty("--section-rows", String(Math.ceil(section.getBoundingClientRect().height) + 12));
    sections.forEach(measure);
    container.dataset.packed = "true";
    const observer = new ResizeObserver(entries => entries.forEach(entry => measure(entry.target as HTMLElement)));
    sections.forEach(section => observer.observe(section));
    return () => observer.disconnect();
  }, []);
  return <Box ref={grid} sx={{ display: "flex", flexDirection: "column", gap: 1.5, flex: 1, [wide]: {
    display: "grid", gridTemplateColumns: "minmax(0, 3fr) minmax(0, 2fr)", alignItems: "start", alignContent: "start",
    '&[data-packed="true"]': { gridAutoRows: "1px", gridAutoFlow: "row dense", rowGap: 0, "& > section": { gridRowEnd: "span var(--section-rows, 1)" } },
  } }}>{children}</Box>;
}
