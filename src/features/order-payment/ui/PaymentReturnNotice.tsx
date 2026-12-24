import { Alert, Typography } from "@mui/material";

export function PaymentReturnNotice({ reason }: { reason?: string }) {
  return <Alert severity="warning" data-testid="payment-return-notice">
    <Typography fontWeight={700}>Чек возвращён</Typography>
    {reason && <Typography>Причина возврата чека: {reason}</Typography>}
    <Typography>Если вы уже перевели деньги, повторно оплачивать заказ не нужно. Загрузите корректное подтверждение оплаты.</Typography>
  </Alert>;
}
