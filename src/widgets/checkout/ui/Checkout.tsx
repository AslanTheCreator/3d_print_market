"use client";

import React, {
  useEffect,
  useState,
} from "react";
import { Typography, Alert, Button, Stack } from "@mui/material";
import { alpha } from "@mui/material/styles";
import { useRouter } from "next/navigation";
import {
  useOrderCreateSubmit,
} from "@/features/order-create";
import { useCartProducts, useCartQuantityStore } from "@/entities/cart";
import { useProfileUser } from "@/entities/user";
import { useCheckoutState } from "../model/useCheckoutState";
import { CheckoutResultDialog } from "./CheckoutResultDialog";
import { CheckoutRecovery } from "./CheckoutRecovery";
import { CheckoutContent } from "./CheckoutContent";
import { CheckoutSkeleton } from "./CheckoutSkeleton";
import { OrderSuccessState } from "@/shared/ui/states";
import { EmptyPageState } from "@/shared/ui/states";
import { ErrorState } from "@/shared/ui/states";
import {
  ShoppingCartOutlined,
  StorefrontOutlined,
  FavoriteBorderOutlined,
} from "@mui/icons-material";

const Checkout = () => {
  const router = useRouter();
  const {
    data: cartItems,
    isLoading: isCartLoading,
    isError: isCartError,
    isFetching: isCartFetching,
    refetch: refetchCart,
  } = useCartProducts({ forceRefetchOnMount: true });
  const {
    data: currentUser,
    isPending: isLoadingCurrentUser,
    isError: isCurrentUserError,
  } = useProfileUser();
  const syncStates = useCartQuantityStore(state => state.syncStates);
  const localQuantities = useCartQuantityStore(state => state.items);
  const unconfirmedEdits = localQuantities.filter(({ productId, quantity }) => {
    const sync = syncStates[productId];
    return sync?.checkout?.settled && cartItems?.find(item => item.product.id === productId)?.count !== quantity;
  });
  const checkoutCartItems = cartItems ?? [];

  const checkoutState = useCheckoutState({
    cartItems,
    currentUserId: currentUser?.id,
    isLoadingCurrentUser,
    isCurrentUserError,
    isRefreshingCart: isCartFetching,
    isCartValidationError: isCartError && cartItems !== undefined,
  });

  const [resultDialogOpen, setResultDialogOpen] = useState(false);
  const handleError = () => {
    setResultDialogOpen(true);
  };

  const booking = useOrderCreateSubmit({
      buyerId: currentUser?.id,
      previewEnabled: !isCartFetching && !isCartError,
      cartItems: checkoutState.selectedItems,
      checkoutState,
      onSuccess: () => setResultDialogOpen(false),
      onError: handleError,
    });

  const { setComment, setDeliveryAddress, setSelectedAddress } = checkoutState;
  useEffect(() => {
    if (!booking.sessionChanged) return;
    setComment("");
    setDeliveryAddress("");
    setSelectedAddress(null);
  }, [booking.sessionChanged, setComment, setDeliveryAddress, setSelectedAddress]);

  const handleCloseResultDialog = () => {
    setResultDialogOpen(false);
    booking.clearResult();
  };

  const handleGoHome = () => {
    setResultDialogOpen(false);
    router.push("/");
  };

  const handleGoToOrders = () => {
    setResultDialogOpen(false);
    router.push("/dashboard/purchase");
  };

  if (booking.sessionChanged) {
    return <Alert severity="warning" action={<Button color="inherit" sx={{ minHeight: 44 }}
      onClick={() => window.location.reload()}>Обновить страницу</Button>}>
      Сессия изменилась в другой вкладке. Обновите страницу для продолжения.
    </Alert>;
  }

  const result = booking.submitResult;
  const confirmed = result && result.successCount > 0 && result.successCount === result.totalCount;
  if (confirmed && !booking.canContinueAfterSuccess) {
    const cartPending = booking.isSubmitting || booking.cartRead === "pending";
    return <OrderSuccessState
      orderCount={result.successCount}
      hasPrepayment={result.success.some(order => order.hasPrepayment)}
      onGoToOrders={handleGoToOrders}
      onGoHome={handleGoHome}
      onReturnToCart={!cartPending && booking.cartRead === "empty" && !booking.recovery && !booking.message && unconfirmedEdits.length > 0 ? booking.clearResult : undefined}
      notice={(cartPending || booking.cartRead === "failed" || booking.message || booking.recovery) && <Stack spacing={1} sx={{ width: "100%", textAlign: "left" }}>
        {cartPending && <Alert severity="info" role="status">Обновляем корзину. Заказы уже подтверждены.</Alert>}
        {booking.cartRead === "failed" && <Alert severity="warning" action={<Button color="inherit" disabled={cartPending} sx={{ minHeight: 44 }}
          onClick={() => void booking.retryCartRead()}>Обновить</Button>}>
          Не удалось обновить корзину после оформления.
        </Alert>}
        {booking.message && <Alert severity="warning" action={<Button color="inherit" disabled={cartPending} sx={{ minHeight: 44 }}
          onClick={booking.reloadJournal}>Проверить</Button>}>{booking.message}</Alert>}
        {booking.recovery && !booking.isSubmitting && <Alert severity="warning" action={<Button color="inherit" disabled={cartPending} sx={{ minHeight: 44 }}
          onClick={booking.clearResult}>Перейти к сверке</Button>}>
          Запись о попытке оформления требует сверки.
        </Alert>}
      </Stack>}
    />;
  }

  const successNotice = confirmed && booking.canContinueAfterSuccess && (
    <Alert severity="success" role="status" sx={{ mb: 2, alignItems: "center" }}
      action={<Button color="inherit" sx={{ minHeight: 44 }} onClick={handleGoToOrders}>Мои покупки</Button>}>
      <Typography data-testid="checkout-success-count">Оформлено заказов: {result.successCount}</Typography>
      {result.success.some(order => order.hasPrepayment) && (
        <Typography variant="body2">Для заказа с предоплатой продавец сначала подтвердит заказ. Внесите предоплату на следующем этапе.</Typography>
      )}
    </Alert>
  );

  if (booking.recovery && !booking.isSubmitting) {
    return <CheckoutRecovery key={booking.recovery.key ?? booking.recovery.reason}
      recovery={booking.recovery} isSubmitting={booking.isSubmitting}
      message={booking.message} onRetry={() => void booking.retry()}
      onResolve={() => void booking.resolve()} onGoToOrders={handleGoToOrders} />;
  }
  if (booking.recovery && booking.isSubmitting && checkoutCartItems.length === 0) {
    return (
      <Alert severity="info" role="status">Оформляем заказы…</Alert>
    );
  }

  const errorDialog = <CheckoutResultDialog open={resultDialogOpen} result={booking.submitResult}
    onClose={handleCloseResultDialog} onGoHome={handleGoHome} />;

  // Загрузка корзины
  if (isCartError && cartItems === undefined) {
    return <><ErrorState type="cart" onRetry={() => void refetchCart()} />{errorDialog}</>;
  }

  if (isCartLoading || cartItems === undefined) {
    return <><CheckoutSkeleton />{errorDialog}</>;
  }

  const draftNotice = unconfirmedEdits.length > 0 && (
    <Alert severity="warning">
      <Typography>Сервер пока не подтвердил изменения корзины. Сохранено выбранное количество:</Typography>
      {unconfirmedEdits.map(({ productId, quantity }) => (
        <Stack key={productId} direction="row" alignItems="center" flexWrap="wrap">
          <Typography>{syncStates[productId].checkout?.productName} — {quantity} шт.</Typography>
          <Button disabled={isCartFetching || syncStates[productId].status === "pending"} onClick={() => {
            useCartQuantityStore.getState().removeItem(productId);
            void refetchCart();
          }}>Сбросить локальное изменение</Button>
        </Stack>
      ))}
      <Button disabled={isCartFetching} onClick={() => void refetchCart()}>Обновить корзину</Button>
    </Alert>
  );

  if (checkoutCartItems.length === 0 && !draftNotice && booking.isCheckingJournal && !isCurrentUserError) {
    return <><CheckoutSkeleton />{errorDialog}</>;
  }

  if (checkoutCartItems.length === 0 && !draftNotice && !booking.message) {
    return (
      <>{successNotice}<EmptyPageState
        icon={
          <ShoppingCartOutlined
            sx={{
              fontSize: { xs: 48, sm: 56 },
              color: (t) => alpha(t.palette.primary.main, 0.6),
            }}
          />
        }
        title="Корзина пуста"
        description="Добавьте товары, которые вам понравились, и возвращайтесь сюда для оформления заказа."
        actions={[
          {
            label: "Перейти в каталог",
            icon: <StorefrontOutlined />,
            onClick: () => router.push("/"),
          },
          {
            label: "Избранное",
            icon: <FavoriteBorderOutlined />,
            onClick: () => router.push("/favorites"),
            variant: "outlined",
          },
        ]}
        tips={{
          title: "Не знаете с чего начать?",
          items: [
            "Просмотрите каталог и добавьте товары в корзину",
            "Загляните в избранное — возможно, там уже что-то ждёт",
            "Используйте поиск для быстрого нахождения нужного товара",
          ],
        }}
      />{errorDialog}</>
    );
  }

  return (
    <>
      <Typography
        variant="h4"
        component="h1"
        fontWeight={700}
        sx={{
          mb: { xs: 2, sm: 4 },
          fontSize: { xs: "1.5rem", sm: "2rem" },
        }}
      >
        Оформление заказа
      </Typography>

      {draftNotice}
      {successNotice}
      {booking.message && (
        <Alert severity="warning" action={<Button color="inherit" onClick={booking.reloadJournal}>Проверить</Button>}>
          {booking.message}
        </Alert>
      )}
      <CheckoutContent
        checkoutState={checkoutState}
        preview={booking.preview}
        canBook={booking.ready}
        isSubmitting={booking.isSubmitting}
        onSubmit={() => void booking.handleSubmit()}
        onRetryStockValidation={() => void refetchCart()}
      />

      {errorDialog}
    </>
  );
};

export default Checkout;
