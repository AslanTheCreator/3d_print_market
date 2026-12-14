"use client";

import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, List, ListItem, ListItemText, Typography } from "@mui/material";
import type { CheckoutResult } from "../model/types";

interface CheckoutResultDialogProps {
  open: boolean;
  result: CheckoutResult | null;
  onClose: () => void;
  onGoHome: () => void;
  onGoToOrders: () => void;
  hasPrepaymentSuccess?: boolean;
}

export function CheckoutResultDialog({
  open, result, onClose, onGoHome, onGoToOrders, hasPrepaymentSuccess,
}: CheckoutResultDialogProps) {
  if (!result) return null;
  const success = result.successCount === result.totalCount;
  const positions = success ? result.success : result.failed;
  return (
    <Dialog data-testid="checkout-result-dialog" open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle data-testid="checkout-result-title">
        {success ? "Заказы успешно оформлены!" : "Не удалось оформить заказы"}
      </DialogTitle>
      <DialogContent>
        {result.batchError && <Alert severity="warning">Ответ на весь пакет: {result.batchError}</Alert>}
        {success && (
          <Typography>
            {hasPrepaymentSuccess
              ? "Для заказа с предоплатой продавец сначала подтвердит заказ, затем потребуется внести предоплату и оплатить остаток."
              : "Статус заказов доступен в разделе «Мои покупки»."}
          </Typography>
        )}
        <Typography sx={{ mt: 2 }} fontWeight={600}>
          {success ? "Успешно оформлено" : "Не удалось оформить"} ({positions.length})
        </Typography>
        <List dense>{positions.map(item => (
          <ListItem key={item.productId}>
            <ListItemText primary={item.productName} />
          </ListItem>
        ))}</List>
      </DialogContent>
      <DialogActions sx={{ flexWrap: "wrap" }}>
        {(!success || result.success.some(item => item.cartItemChanged)) && (
          <Button onClick={onClose} sx={{ minHeight: 44 }}>Вернуться к оформлению</Button>
        )}
        {success && <Button onClick={onGoToOrders} variant="contained" sx={{ minHeight: 44 }}>Мои покупки</Button>}
        <Button onClick={onGoHome} sx={{ minHeight: 44 }}>На главную</Button>
      </DialogActions>
    </Dialog>
  );
}
