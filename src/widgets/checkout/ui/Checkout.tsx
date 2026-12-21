"use client";

import React, {
  useEffect,
  useMemo,
  useState,
} from "react";
import { Typography, Alert, Button, Stack } from "@mui/material";
import { alpha } from "@mui/material/styles";
import { useRouter } from "next/navigation";
import {
  useOrderCreateSubmit,
  type CheckoutResult,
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
    dataUpdatedAt: cartUpdatedAt,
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
  const [completed, setCompleted] = useState<{ ids: Set<number>; cartUpdatedAt: number }>();
  const checkoutCartItems = useMemo(
    () =>
      (cartItems ?? []).filter(
        (item) => completed?.cartUpdatedAt !== cartUpdatedAt || !completed.ids.has(item.product.id),
      ),
    [cartItems, cartUpdatedAt, completed],
  );

  const checkoutState = useCheckoutState({
    cartItems: checkoutCartItems,
    currentUserId: currentUser?.id,
    isLoadingCurrentUser,
    isCurrentUserError,
    isRefreshingCart: isCartFetching,
    isCartValidationError: isCartError && cartItems !== undefined,
  });

  const [resultDialogOpen, setResultDialogOpen] = useState(false);
  const handleSuccess = (result: CheckoutResult) => {
    if (result.success.length > 0) {
      setCompleted({ cartUpdatedAt, ids: new Set(result.success.filter(order => !order.cartItemChanged).map(order => order.productId)) });
    }
  };
  const handleError = () => {
    setResultDialogOpen(true);
  };

  const booking = useOrderCreateSubmit({
      buyerId: currentUser?.id,
      previewEnabled: !isCartFetching && !isCartError,
      cartItems: checkoutState.selectedItems,
      checkoutState,
      onSuccess: handleSuccess,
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
  if (result && result.successCount > 0 && result.successCount === result.totalCount) {
    const hasRemaining = checkoutCartItems.length > 0 || unconfirmedEdits.length > 0;
    const cartPending = booking.isSubmitting || isCartFetching || isCartLoading;
    return <OrderSuccessState
      orderCount={result.successCount}
      hasPrepayment={result.success.some(order => order.hasPrepayment)}
      onGoToOrders={handleGoToOrders}
      onGoHome={handleGoHome}
      onReturnToCart={!cartPending && hasRemaining ? booking.clearResult : undefined}
      notice={(cartPending || isCartError || booking.message || booking.recovery) && <Stack spacing={1} sx={{ width: "100%", textAlign: "left" }}>
        {cartPending && <Alert severity="info" role="status">Обновляем корзину. Заказы уже подтверждены.</Alert>}
        {isCartError && <Alert severity="warning" action={<Button color="inherit" disabled={cartPending}
          onClick={() => void refetchCart()}>Обновить</Button>}>
          Не удалось обновить корзину после оформления.
        </Alert>}
        {booking.message && <Alert severity="warning" action={<Button color="inherit" disabled={booking.isSubmitting}
          onClick={booking.reloadJournal}>Проверить</Button>}>{booking.message}</Alert>}
        {booking.recovery && !booking.isSubmitting && <Alert severity="warning" action={<Button color="inherit"
          onClick={booking.clearResult}>Перейти к сверке</Button>}>
          Запись о попытке оформления требует сверки.
        </Alert>}
      </Stack>}
    />;
  }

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
      <><EmptyPageState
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
