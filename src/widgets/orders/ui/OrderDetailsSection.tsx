"use client";

import React, { useState } from "react";
import {
  Box,
  IconButton,
  Stack,
  Tooltip,
  Typography,
} from "@mui/material";
import { CheckCircleOutline, ContentCopy } from "@mui/icons-material";
import { OrderDetailGroup } from "@/entities/order";

interface OrderDetailsSectionProps {
  title: string;
  children: React.ReactNode;
  testId?: string;
  collapsible?: boolean;
  icon?: React.ReactNode;
  summary?: React.ReactNode;
  compact?: boolean;
}

export const OrderDetailsSection = ({
  title,
  children,
  testId,
  collapsible,
  icon,
  summary,
  compact,
}: OrderDetailsSectionProps) => (
  <OrderDetailGroup title={title} testId={testId} collapsible={collapsible} icon={icon} summary={summary} compact={compact}>
    {children}
  </OrderDetailGroup>
);

export const CopyableOrderDetail = ({
  label,
  value,
  icon,
}: {
  label: string;
  value: string;
  icon: React.ReactNode;
}) => {
  const [copied, setCopied] = useState(false);
  const normalizedValue = value.trim();

  const handleCopy = async () => {
    if (!normalizedValue) {
      return;
    }

    try {
      await navigator.clipboard.writeText(normalizedValue);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  return (
    <Stack
      direction="row"
      alignItems="center"
      spacing={1}
      sx={{ py: 0.75, minWidth: 0 }}
    >
      <Box sx={{ color: "text.secondary", display: "flex", flexShrink: 0 }}>
        {icon}
      </Box>
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Typography variant="caption" color="text.secondary">
          {label}
        </Typography>
        <Typography
          variant="body2"
          fontWeight={600}
          sx={{ overflowWrap: "anywhere" }}
        >
          {normalizedValue || "Не указано"}
        </Typography>
      </Box>
      {normalizedValue && (
        <Tooltip title={copied ? "Скопировано" : "Копировать"}>
          <IconButton
            size="small"
            onClick={() => void handleCopy()}
            aria-label={`Копировать: ${label}`}
            sx={{ minWidth: 44, minHeight: 44 }}
          >
            {copied ? (
              <CheckCircleOutline color="success" fontSize="small" />
            ) : (
              <ContentCopy fontSize="small" />
            )}
          </IconButton>
        </Tooltip>
      )}
    </Stack>
  );
};
