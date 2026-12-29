"use client";

import { useState } from "react";
import { TuneRounded } from "@mui/icons-material";
import {
  Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, FormControl,
  FormControlLabel, FormLabel, MenuItem, Radio, RadioGroup, Stack, TextField, Typography,
} from "@mui/material";
import { MAIN_ORDERS_FILTERS, type OrdersFilterId, type OrdersFilterOption, type OrdersSortId } from "../model/dashboardOrders";

interface OrdersControlsProps {
  filters: readonly OrdersFilterOption[];
  filterCounts: Record<OrdersFilterId, number>;
  activeFilter: OrdersFilterId;
  sort: OrdersSortId;
  resultCount: number;
  onChange: (filter: OrdersFilterId, sort: OrdersSortId) => void;
}

const sorts: readonly { id: OrdersSortId; label: string }[] = [
  { id: "attention", label: "Сначала важные" },
  { id: "newest", label: "Сначала новые" },
  { id: "oldest", label: "Сначала старые" },
];

export const OrdersControls = ({ filters, filterCounts, activeFilter, sort, resultCount, onChange }: OrdersControlsProps) => {
  const [open, setOpen] = useState(false);
  const [draftFilter, setDraftFilter] = useState(activeFilter);
  const [draftSort, setDraftSort] = useState(sort);
  const extraFilter = !MAIN_ORDERS_FILTERS.some(filter => filter.id === activeFilter);

  return (
    <Stack spacing={1} minWidth={0}>
      <Stack direction="row" gap={0.75} alignItems="flex-start" minWidth={0}>
        <Box sx={{ display: "flex", flexWrap: { xs: "nowrap", md: "wrap" }, gap: 0.75,
          minWidth: 0, overflowX: { xs: "auto", md: "visible" }, py: 0.25, px: 0.25 }}>
          {MAIN_ORDERS_FILTERS.map(({ id, label }) => (
            <Button key={id} size="small" variant={id === activeFilter ? "contained" : "outlined"}
              aria-label={`${label} ${filterCounts[id]}`} aria-pressed={id === activeFilter} onClick={() => onChange(id, sort)}
              sx={{ minHeight: 44, minWidth: 44, px: 1, gap: 0.75, flexShrink: 0, whiteSpace: "nowrap", textTransform: "none" }}>
              {label}<Box component="span" sx={{ fontSize: "0.75rem", fontWeight: 700 }}>{filterCounts[id]}</Box>
            </Button>
          ))}
        </Box>
        <Button variant={extraFilter ? "contained" : "outlined"} aria-label="Фильтры и сортировка"
          aria-haspopup="dialog" onClick={() => { setDraftFilter(activeFilter); setDraftSort(sort); setOpen(true); }}
          sx={{ minHeight: 44, minWidth: 44, flexShrink: 0, px: { xs: 0, md: 1 }, mt: 0.25, gap: 0.5, textTransform: "none" }}>
          <TuneRounded />
          <Box component="span" sx={{ display: { xs: "none", md: "inline" } }}>{extraFilter ? filters.find(filter => filter.id === activeFilter)?.label : "Ещё фильтры"}</Box>
        </Button>
      </Stack>
      <Stack direction="row" gap={1} alignItems="center" justifyContent="space-between">
        <Typography color="text.secondary" variant="body2" role="status">{extraFilter && <Box component="span" sx={{ display: { xs: "inline", md: "none" } }}>{filters.find(filter => filter.id === activeFilter)?.label} · </Box>}Найдено заказов: {resultCount}</Typography>
        <TextField select label="Сортировка заказов" value={sort}
          onChange={event => onChange(activeFilter, event.target.value as OrdersSortId)} size="small"
          sx={{ width: { xs: 184, sm: 220 }, flexShrink: 0, "& .MuiInputBase-root": { minHeight: 44 },
            "& .MuiSelect-select.MuiSelect-select": { minHeight: 44, boxSizing: "border-box", display: "flex", alignItems: "center", fontSize: { xs: 14, sm: 16 } } }}>
          {sorts.map(item => <MenuItem key={item.id} value={item.id} sx={{ minHeight: 44 }}>{item.label}</MenuItem>)}
        </TextField>
      </Stack>
      {open && <Dialog open onClose={() => setOpen(false)} aria-labelledby="orders-filters-title" fullWidth maxWidth="xs">
        <DialogTitle id="orders-filters-title">Фильтры и сортировка</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2}>
            <FormControl>
              <FormLabel id="orders-filter-label">Статус заказа</FormLabel>
              <RadioGroup aria-labelledby="orders-filter-label" value={draftFilter} onChange={(_, value) => setDraftFilter(value as OrdersFilterId)}>
                {filters.map(item => <FormControlLabel key={item.id} value={item.id} control={<Radio />}
                  label={`${item.label} (${filterCounts[item.id]})`} sx={{ minHeight: 44 }} />)}
              </RadioGroup>
            </FormControl>
            <FormControl>
              <FormLabel id="orders-sort-label">Сортировка заказов</FormLabel>
              <RadioGroup aria-labelledby="orders-sort-label" value={draftSort} onChange={(_, value) => setDraftSort(value as OrdersSortId)}>
                {sorts.map(item => <FormControlLabel key={item.id} value={item.id} control={<Radio />} label={item.label} sx={{ minHeight: 44 }} />)}
              </RadioGroup>
            </FormControl>
          </Stack>
        </DialogContent>
        <DialogActions sx={{ flexWrap: "wrap", "& .MuiButton-root": { minHeight: 44 } }}>
          <Button onClick={() => { setDraftFilter("all"); setDraftSort("attention"); }}>Сбросить</Button>
          <Button onClick={() => setOpen(false)}>Закрыть</Button>
          <Button variant="contained" onClick={() => { onChange(draftFilter, draftSort); setOpen(false); }}>Применить</Button>
        </DialogActions>
      </Dialog>}
    </Stack>
  );
};
