"use client";

import {
  Button,
  Container,
  Stack,
} from "@mui/material";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useState, useTransition } from "react";
import { flushSync } from "react-dom";
import { useProductDetails, type ProductDetail, type ProductDetailFailure } from "@/entities/product";
import { getAuthSwitchPath, useAuth } from "@/entities/session";
import { ErrorState } from "@/shared/ui/states";
import { enterProductDetail, needsProductDetailRefresh, recheckRestoredProductDetail } from "../model/productDetailHistory";
import { ProductDetailsContent } from "./ProductDetailsContent";
import { ProductDetailsSkeleton } from "./ProductDetailsSkeleton";

interface ProductDetailsWidgetProps {
  productId: string;
  serverReadId: string;
  initialProduct?: ProductDetail;
  initialDataUpdatedAt?: number;
  initialFailure?: ProductDetailFailure;
}

const failureCopy = {
  notFound: {
    title: "Товар не найден",
    description: "Товар больше недоступен. Вернитесь к просмотру каталога.",
  },
  unauthorized: {
    title: "Требуется вход",
    description: "Войдите в аккаунт, чтобы открыть карточку товара.",
  },
  forbidden: {
    title: "Нет доступа к товару",
    description: "Сервер запретил доступ к этой карточке.",
  },
  network: {
    title: "Не удалось открыть товар",
    description: "Проверьте подключение к интернету и попробуйте снова.",
  },
  unavailable: {
    title: "Не удалось открыть товар",
    description: "Не удалось загрузить товар. Попробуйте обновить страницу или вернуться к просмотру каталога.",
  },
};

export function ProductDetailsWidget({ productId, serverReadId, ...details }: ProductDetailsWidgetProps) {
  const router = useRouter();
  const [isFrozen, setFrozen] = useState(false);
  const needsRefresh = needsProductDetailRefresh(productId, serverReadId);
  const isWaitingForFreshRead = needsRefresh || isFrozen;

  useLayoutEffect(() => enterProductDetail(productId), [productId]);
  useLayoutEffect(() => {
    if (!isWaitingForFreshRead) return;
    // The cached RSC also restores metadata. Keep Next's title node intact for reconciliation.
    const title = document.createElement("title");
    title.textContent = "Карточка товара";
    document.head.prepend(title);
    return () => title.remove();
  }, [isWaitingForFreshRead]);

  useEffect(() => {
    recheckRestoredProductDetail(productId, serverReadId, () => router.refresh());
  }, [productId, router, serverReadId]);

  useLayoutEffect(() => {
    const onPageHide = (event: PageTransitionEvent) => {
      if (event.persisted) flushSync(() => setFrozen(true));
    };
    const onPageShow = (event: PageTransitionEvent) => {
      // A frozen document can hold a different account's in-memory session.
      if (event.persisted) window.location.reload();
    };
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, []);

  return isWaitingForFreshRead ? <ProductDetailsSkeleton /> : <ProductDetails productId={productId} {...details} />;
}

function ProductDetails({
  productId,
  initialProduct,
  initialDataUpdatedAt,
  initialFailure,
}: Omit<ProductDetailsWidgetProps, "serverReadId">) {
  const router = useRouter();
  const { isAuthenticated, isInitialized, logout } = useAuth();
  const [isRefreshing, startRefresh] = useTransition();
  const { productCard, allImages, failure, isLoading, refetch, isFetching, retryOnServer } = useProductDetails({
    productId,
    initialProduct,
    initialDataUpdatedAt,
    initialFailure,
    authReady: isInitialized,
  });

  if (isLoading) return <ProductDetailsSkeleton />;

  if (failure) {
    const copy = failure === "restricted" ? {
      title: "Товар доступен только с 18 лет",
      description: isAuthenticated
        ? "Для вашего аккаунта доступ к этому товару ограничен."
        : "Войдите в аккаунт, чтобы мы могли проверить доступ к этому товару.",
    } : failureCopy[failure];
    const canSignIn = failure === "unauthorized" || (failure === "restricted" && !isAuthenticated);
    const canRetry = failure === "network" || failure === "unavailable";

    return (
      <Container maxWidth="lg" sx={{ pt: { xs: 1, sm: 2, md: 3 } }}>
        <ErrorState
          type="products"
          title={copy.title}
          description={copy.description}
          onRetry={!canRetry ? undefined : retryOnServer
            ? () => startRefresh(() => router.refresh())
            : () => void refetch()}
          retryPending={isFetching || isRefreshing}
          retryText="Обновить"
          actions={
            <Stack
              direction={{ xs: "column", sm: "row" }}
              spacing={2}
              width={{ xs: "100%", sm: "auto" }}
            >
              {canSignIn && (
                <Button
                  component={Link}
                  href={getAuthSwitchPath("/auth/login", `/catalog/${productId}/detail`)}
                  prefetch={false}
                  onClick={failure === "unauthorized" && isAuthenticated ? () => { void logout().catch(() => undefined); } : undefined}
                  variant="contained"
                  sx={{ minHeight: 44 }}
                >
                  Войти
                </Button>
              )}
              <Button
                variant="contained"
                onClick={() => router.push("/")}
                sx={{ width: { xs: "100%", sm: "auto" }, minHeight: 44 }}
              >
                На главную
              </Button>
            </Stack>
          }
        />
      </Container>
    );
  }

  return productCard ? (
    <ProductDetailsContent productCard={productCard} allImages={allImages} />
  ) : <ProductDetailsSkeleton />;
}
