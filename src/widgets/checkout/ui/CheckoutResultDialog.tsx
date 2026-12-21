"use client";

import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, List, ListItem, ListItemText, Typography } from "@mui/material";
import type { CheckoutResult } from "../model/types";

interface CheckoutResultDialogProps {
  open: boolean;
  result: CheckoutResult | null;
  onClose: () => void;
  onGoHome: () => void;
}

export function CheckoutResultDialog({
  open, result, onClose, onGoHome,
}: CheckoutResultDialogProps) {
  if (!result || !result.failed.length) return null;
  return (
    <Dialog data-testid="checkout-result-dialog" open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle data-testid="checkout-result-title">
        Не удалось оформить заказы
      </DialogTitle>
      <DialogContent>
        {result.batchError && <Alert severity="warning">Ответ на весь пакет: {result.batchError}</Alert>}
        <Typography sx={{ mt: 2 }} fontWeight={600}>
          Не удалось оформить ({result.failed.length})
        </Typography>
        <List dense>{result.failed.map(item => (
          <ListItem key={item.productId}>
            <ListItemText primary={item.productName} />
          </ListItem>
        ))}</List>
      </DialogContent>
      <DialogActions sx={{ flexWrap: "wrap" }}>
        <Button onClick={onClose} sx={{ minHeight: 44 }}>Вернуться к оформлению</Button>
        <Button onClick={onGoHome} sx={{ minHeight: 44 }}>На главную</Button>
      </DialogActions>
    </Dialog>
  );
}
