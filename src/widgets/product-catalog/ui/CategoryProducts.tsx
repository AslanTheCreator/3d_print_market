"use client";

import { useCallback, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Box, Container, Typography } from "@mui/material";
import { useProductsInfinite } from "@/entities/product";
import type { CategoryPath } from "@/entities/category";
import { useAuth } from "@/entities/session";
import {
  AgeVerificationGate,
  isAdultCategoryPath,
  useAgeVerification,
} from "@/features/age-verification";
import { ApiError } from "@/shared/lib/errorHandler";
import { InfiniteScroll } from "@/shared/ui/infinite-scroll";
import { ErrorState, UnauthorizedState } from "@/shared/ui/states";
import {
  ProductGridSkeleton,
  type PriceRange,
  type Product,
  type ProductFilter,
  type SortBy,
} from "@/entities/product";
import { CategoryPageHeader } from "./CategoryPageHeader";
import { ProductCatalog } from "./ProductCatalog";

interface CategoryProductsProps {
  categoryPath: CategoryPath | null;
  initialProducts: Product[];
  initialDataUpdatedAt: number;
  initialError: boolean;
  pageSize: number;
}

export const CategoryProducts = ({
  categoryPath,
  initialProducts,
  initialDataUpdatedAt,
  initialError,
  pageSize,
}: CategoryProductsProps) => {
  const router = useRouter();
  const [sortBy, setSortBy] = useState<SortBy>("DATE_DESC");
  const [priceRange, setPriceRange] = useState<PriceRange | undefined>();
  const [hasInitialError, setHasInitialError] = useState(initialError);
  const { isAuthenticated, isInitialized, sessionKey } = useAuth();

  const isAdultCategory = useMemo(() => {
    return categoryPath ? isAdultCategoryPath(categoryPath) : false;
  }, [categoryPath]);

  const { isVerified: isAgeVerified, confirmAge } = useAgeVerification(
    isAdultCategory && isInitialized && isAuthenticated,
  );

  const filters = useMemo<ProductFilter | undefined>(() => {
    if (!categoryPath) {
      return undefined;
    }

    return {
      categoryId: categoryPath.categoryId,
      ...(priceRange ? { priceRange } : {}),
    };
  }, [categoryPath, priceRange]);

  const isInitialQuery = priceRange === undefined && sortBy === "DATE_DESC";
  const shouldUseInitialProducts =
    isInitialQuery && !initialError && !isAdultCategory;
  const shouldBlockQuery = isInitialQuery && hasInitialError && !isAuthenticated;
  const shouldWaitForAuthInitialization =
    isAdultCategory && !isInitialized;
  const shouldRequireAuthentication =
    isAdultCategory && isInitialized && !isAuthenticated;
  const shouldRequireAgeVerification =
    isAdultCategory &&
    isInitialized &&
    isAuthenticated &&
    !isAgeVerified;
  const shouldBlockAdultAccess =
    shouldWaitForAuthInitialization ||
    shouldRequireAuthentication ||
    shouldRequireAgeVerification;

  const {
    data,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
    hasNextPageError,
    isLoadMoreBlocked,
    isFetching,
    isLoading,
    isPending,
    isSuccess,
    isEnabled,
    isError,
    error,
    refetch,
  } = useProductsInfinite(pageSize, filters, sortBy, {
    restartOnCriteriaChange: true,
    sessionKey,
    initialProducts: shouldUseInitialProducts ? initialProducts : undefined,
    initialDataUpdatedAt,
    enabled:
      isInitialized &&
      Boolean(categoryPath) &&
      !shouldBlockQuery &&
      !shouldWaitForAuthInitialization &&
      !shouldBlockAdultAccess,
  });

  const products = useMemo(() => data?.pages.flat() ?? [], [data?.pages]);
  const hasError = shouldBlockQuery || isError;
  const confirmedEmpty = isInitialized && isEnabled && !hasError && isSuccess && products.length === 0;
  const isAdultAccessForbidden =
    isAdultCategory && error instanceof ApiError && error.isForbidden();
  const adultAccessForbiddenMessage =
    error instanceof ApiError ? error.message : undefined;
  const isCatalogLoading =
    (!hasError && (isLoading || isPending || !isEnabled || !isInitialized)) || shouldWaitForAuthInitialization;
  const shouldShowCategoryHeader =
    !isAdultCategory ||
    (!shouldWaitForAuthInitialization &&
      !shouldRequireAuthentication &&
      !shouldRequireAgeVerification &&
      !isAdultAccessForbidden);

  const availablePriceRange = useMemo<PriceRange | undefined>(() => {
    if (products.length === 0) {
      return undefined;
    }

    let minPrice = products[0].price;
    let maxPrice = products[0].price;

    for (const product of products) {
      if (product.price < minPrice) {
        minPrice = product.price;
      }

      if (product.price > maxPrice) {
        maxPrice = product.price;
      }
    }

    return {
      minPrice,
      maxPrice,
    };
  }, [products]);

  const handleRetry = useCallback(() => {
    setHasInitialError(false);
    void refetch();
  }, [refetch]);

  const handleAgeReject = useCallback(() => {
    router.push("/");
  }, [router]);

  const renderCatalogContent = () => {
    if (shouldWaitForAuthInitialization) {
      return (
        <ProductCatalog
          products={products}
          isLoading
          isError={false}
          onRetry={handleRetry}
          skeletonCount={pageSize}
        />
      );
    }

    if (shouldRequireAuthentication) {
      return <UnauthorizedState type="adult" />;
    }

    if (isAdultAccessForbidden) {
      return (
        <ErrorState
          type="products"
          title="Раздел недоступен"
          description={adultAccessForbiddenMessage}
          hideRetry
        />
      );
    }

    return (
      <InfiniteScroll
        onLoadMore={fetchNextPage}
        hasNextPage={!!hasNextPage}
        isFetchingNextPage={isFetchingNextPage}
        isLoadMoreError={hasNextPageError}
        isLoadMoreBlocked={isLoadMoreBlocked}
        loadingContent={<ProductGridSkeleton count={pageSize} />}
      >
        <ProductCatalog
          products={products}
          isLoading={isCatalogLoading}
          emptyState={priceRange ? {
            description: "В этой категории нет товаров по выбранной цене. Измените или сбросьте фильтр цены.",
            actionLabel: "Сбросить фильтр цены",
            onAction: () => setPriceRange(undefined),
          } : {
            description: "В этой категории пока нет доступных товаров. Посмотрите товары на главной странице.",
            actionLabel: "На главную",
            onAction: () => router.push("/"),
          }}
          isError={hasError && !isFetchNextPageError}
          isRetrying={isFetching}
          onRetry={handleRetry}
          skeletonCount={pageSize}
        />
      </InfiniteScroll>
    );
  };

  if (!categoryPath) {
    return (
      <Container sx={{ pt: 4 }}>
        <Typography variant="h4" component="h1" gutterBottom>
          Категория не найдена
        </Typography>
        <Typography variant="body1" color="text.secondary">
          Пожалуйста, выберите категорию из меню
        </Typography>
      </Container>
    );
  }

  const pageContent = (
    <Container sx={{ pt: "20px" }}>
      {shouldShowCategoryHeader && (
        <CategoryPageHeader
          categoryPath={categoryPath}
          confirmedEmpty={confirmedEmpty}
          sortBy={sortBy}
          onSortChange={value => {
            setHasInitialError(false);
            setSortBy(value);
          }}
          priceRange={priceRange}
          availablePriceRange={availablePriceRange}
          onPriceRangeApply={value => {
            setHasInitialError(false);
            setPriceRange(value);
          }}
        />
      )}

      <Box
        sx={{ pt: hasError || products.length === 0 || !isLoading ? 0 : 2.5 }}
      >
        {renderCatalogContent()}
      </Box>
    </Container>
  );

  if (isAdultCategory) {
    return (
      <AgeVerificationGate
        open={isInitialized && shouldRequireAgeVerification}
        onConfirm={confirmAge}
        onReject={handleAgeReject}
      >
        {pageContent}
      </AgeVerificationGate>
    );
  }

  return pageContent;
};
