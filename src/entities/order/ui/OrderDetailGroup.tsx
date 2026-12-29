"use client";

import { useId, useState, type ReactNode } from "react";
import { Box, Button, Stack, Typography } from "@mui/material";
import { ExpandMoreRounded } from "@mui/icons-material";

export function OrderDetailGroup({ title, children, testId, collapsible = false, defaultOpen = false, open, onToggle, icon, summary, compact = false }: {
  title: string; children: ReactNode; testId?: string; collapsible?: boolean; defaultOpen?: boolean;
  open?: boolean; onToggle?: (value: boolean) => void;
  icon?: ReactNode; summary?: ReactNode; compact?: boolean;
}) {
  const [localOpen, setLocalOpen] = useState(defaultOpen);
  const expanded = open ?? localOpen;
  const contentId = useId();
  return <Box component="section" data-testid={testId} sx={{ borderTop: 1, borderColor: "divider", pt: compact ? 0 : 1.25, minWidth: 0, overflowWrap: "anywhere" }}>
    {collapsible ? <Button fullWidth data-order-detail-disclosure aria-expanded={expanded} aria-controls={contentId} onClick={() => (onToggle ?? setLocalOpen)(!expanded)}
      endIcon={<ExpandMoreRounded sx={{ transform: expanded ? "rotate(180deg)" : "none" }} />}
      sx={{ minHeight: compact ? 52 : 44, justifyContent: "space-between", color: "text.primary", fontSize: compact ? "0.875rem" : "1rem", fontWeight: 600, px: 0, textTransform: "none", gap: 0.75 }}>
      <Stack component="span" direction="row" alignItems="center" gap={0.75} sx={{ mr: "auto", textAlign: "left" }}>{icon}{title}</Stack>
      {summary && <Typography component="span" variant="caption" color="text.secondary" textAlign="right">{summary}</Typography>}
    </Button> : <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mb: 0.75, minHeight: compact ? 44 : undefined }}>
      {icon}<Typography component="h3" variant="subtitle1" fontWeight={700} sx={{ flex: 1 }}>{title}</Typography>{summary}
    </Stack>}
    <Box id={contentId} hidden={collapsible && !expanded}>
      <Stack spacing={1} sx={{ minWidth: 0, pb: compact ? 1 : 0 }}>{children}</Stack>
    </Box>
  </Box>;
}
