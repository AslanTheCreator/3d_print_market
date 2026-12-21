"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { Box, Button, Container, Stack, Typography, alpha, useTheme } from "@mui/material";
import { CheckCircleOutline, Home, Receipt, ShoppingCartOutlined } from "@mui/icons-material";

interface OrderSuccessStateProps {
  orderCount: number;
  hasPrepayment: boolean;
  onGoToOrders: () => void;
  onGoHome: () => void;
  onReturnToCart?: () => void;
  notice?: ReactNode;
}

export function OrderSuccessState({ orderCount, hasPrepayment, onGoToOrders, onGoHome, onReturnToCart, notice }: OrderSuccessStateProps) {
  const theme = useTheme();
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => { heading.current?.focus(); }, []);

  return (
    <Container maxWidth="sm" sx={{ py: { xs: 3, sm: 5 } }}>
      <Stack spacing={3} alignItems="center" textAlign="center" data-testid="checkout-success">
        <Box sx={{ width: { xs: 88, sm: 112 }, height: { xs: 88, sm: 112 }, borderRadius: "50%",
          bgcolor: alpha(theme.palette.success.main, 0.1), display: "grid", placeItems: "center" }}>
          <CheckCircleOutline sx={{ fontSize: { xs: 52, sm: 64 }, color: "success.main" }} />
        </Box>
        <Stack spacing={1} alignItems="center">
          <Typography ref={heading} tabIndex={-1} component="h1" variant="h4" fontWeight={700}
            sx={{ fontSize: { xs: "1.5rem", sm: "2rem" } }}>
            {orderCount === 1 ? "Заказ оформлен!" : "Заказы оформлены!"}
          </Typography>
          <Typography fontWeight={600} data-testid="checkout-success-count">Оформлено заказов: {orderCount}</Typography>
          <Typography color="text.secondary">Отслеживайте статус и дальнейшие этапы оплаты в разделе «Мои покупки».</Typography>
        </Stack>
        <Box sx={{ width: "100%", bgcolor: alpha(theme.palette.primary.main, 0.04), borderRadius: 3, p: { xs: 2, sm: 3 }, textAlign: "left" }}>
          <Typography component="h2" variant="h6" fontWeight={600} sx={{ mb: 1 }}>Что дальше с заказом</Typography>
          {hasPrepayment ? <Stack spacing={1}>
            <Typography variant="body2">Для заказа с предоплатой продавец сначала подтвердит заказ.</Typography>
            <Typography variant="body2">Внесите предоплату на следующем этапе.</Typography>
            <Typography variant="body2">После подтверждения предоплаты оплатите остаток.</Typography>
          </Stack> : <Typography variant="body2">Дождитесь подтверждения продавцом и следуйте указаниям по оплате и доставке в заказе.</Typography>}
        </Box>
        {notice}
        <Stack spacing={1.5} sx={{ width: "100%", maxWidth: 420, "& .MuiButton-root": { minHeight: 44, textTransform: "none" } }}>
          <Button variant="contained" size="large" startIcon={<Receipt />} onClick={onGoToOrders}>Перейти в мои покупки</Button>
          <Button variant="outlined" size="large" startIcon={<Home />} onClick={onGoHome}>Продолжить покупки</Button>
          {onReturnToCart && <Button variant="outlined" size="large" startIcon={<ShoppingCartOutlined />} onClick={onReturnToCart}>Вернуться к корзине</Button>}
        </Stack>
      </Stack>
    </Container>
  );
}
