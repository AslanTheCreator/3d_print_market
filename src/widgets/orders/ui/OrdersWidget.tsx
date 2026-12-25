"use client";

import React, { useCallback, useMemo, useState } from "react";
import { Alert, Box, Button, Stack } from "@mui/material";
import { Receipt, Storefront } from "@mui/icons-material";
import { UseQueryResult } from "@tanstack/react-query";
import { ListOrdersDto, OrdersEmptyState, type ListOrdersModel } from "@/entities/order";
import { ImageMetadataFeedback, mapImageMetadata, useImageMetadataQuery } from "@/entities/image";
import { PageHeader } from "@/shared/ui/page-header";
import {
  filterOrdersByStatus,
  getAttentionOrders,
  getOrdersFilterCount,
  getOrdersFilters,
  getOrdersStatCounts,
  getOrdersTitle,
  sortOrders,
  type OrdersFilterId,
  type OrdersSortId,
  type OrdersUserRole,
} from "../model/dashboardOrders";
import { OrdersAttentionSection } from "./OrdersAttentionSection";
import { OrdersControls } from "./OrdersControls";
import { OrdersLoadingSkeleton } from "./OrdersLoadingSkeleton";
import { OrdersSummaryCards } from "./OrdersSummaryCards";
import { OrdersTable } from "./OrdersTable";
import { OrderDetailsDialog } from "./OrderDetailsDialog";
import { MobileOrders } from "./MobileOrders";
import { OrderActionsContext } from "../model/orderActionsContext";
import { useOrderCaseHistory } from "../model/useOrderCaseHistory";
import { useOrdersLayouts } from "../model/useOrdersLayouts";

interface OrdersWidgetProps {
  query: UseQueryResult<ListOrdersDto[]>;
  userRole: OrdersUserRole;
}

export const OrdersWidget = ({ query, userRole }: OrdersWidgetProps) => {
  const [activeFilter, setActiveFilter] = useState<OrdersFilterId>("all");
  const [sort, setSort] = useState<OrdersSortId>("attention");
  const [selectedOrderId, setSelectedOrderId] = useState<number | null>(null);
  const { data: orders, isLoading, error, refetch, isFetching } = query;
  const imageQuery = useImageMetadataQuery(orders?.map(order => order.product.imageId));

  const title = getOrdersTitle(userRole);
  const Icon = userRole === "seller" ? Storefront : Receipt;
  const refreshWarning = error && orders !== undefined && <Alert severity="warning" sx={{ mb: 2 }} action={<Button color="inherit" disabled={isFetching} onClick={() => void refetch()}>Повторить</Button>}>
    Не удалось обновить заказы. Действия недоступны до успешной загрузки.
  </Alert>;

  const ordersList = useMemo(
    () => mapImageMetadata(Array.isArray(orders) ? orders : [], order => order.product.imageId, imageQuery.data)
      .map(({ image, ...order }) => ({ ...order, product: { ...order.product, image } })),
    [orders, imageQuery.data],
  );

  const filters = useMemo(() => getOrdersFilters(userRole), [userRole]);

  const stats = useMemo(
    () => getOrdersStatCounts(ordersList, userRole),
    [ordersList, userRole],
  );

  const filterCounts = useMemo(() => {
    const counts = {} as Record<OrdersFilterId, number>;

    filters.forEach((filter) => {
      counts[filter.id] = getOrdersFilterCount(ordersList, filter.id, userRole);
    });

    return counts;
  }, [filters, ordersList, userRole]);

  const attentionOrders = useMemo(
    () =>
      getAttentionOrders(ordersList, userRole).slice(
        0,
        userRole === "seller" ? 3 : 2,
      ),
    [ordersList, userRole],
  );

  const visibleOrders = useMemo(() => {
    const filteredOrders = filterOrdersByStatus(
      ordersList,
      activeFilter,
      userRole,
    );

    return sortOrders(filteredOrders, sort, userRole);
  }, [activeFilter, ordersList, sort, userRole]);

  const selectedOrder = useMemo(
    () =>
      selectedOrderId === null
        ? null
        : (ordersList.find((order) => order.orderId === selectedOrderId) ??
          null),
    [ordersList, selectedOrderId],
  );
  const casesState = useOrderCaseHistory(selectedOrder, query, userRole);
  const { ready, desktopMounted, mobileMounted } = useOrdersLayouts(ordersList.length > 0);
  const openDetails = useCallback((order: ListOrdersModel) => setSelectedOrderId(order.orderId), []);
  const { forOrder } = casesState;
  const orderActions = useCallback((orderId: number) => {
    const recovery = forOrder(orderId);
    return { actionsAvailable: !error && !recovery.blocked, retry: recovery.retryOrders, retryPending: isFetching || recovery.syncing };
  }, [forOrder, error, isFetching]);

  if ((isLoading && orders === undefined) || (ordersList.length > 0 && !ready)) {
    return <OrdersLoadingSkeleton title={title} icon={<Icon />} userRole={userRole} />;
  }

  if (error && orders === undefined) {
    return (
      <Box sx={{ width: "100%", py: { xs: 2, sm: 3 } }}>
        <Box sx={{ display: { xs: "none", md: "block" } }}><PageHeader title={title} icon={<Icon />} /></Box>
        <Alert severity="error" sx={{ borderRadius: 2 }} action={<Button color="inherit" disabled={isFetching} onClick={() => void refetch()}>Повторить</Button>}>
          Не удалось загрузить заказы.
        </Alert>
      </Box>
    );
  }

  if (ordersList.length === 0) {
    return (
      <Box sx={{ width: "100%", py: { xs: 2, sm: 3 } }}>
        {refreshWarning}
        <Box sx={{ display: { xs: "none", md: "block" } }}>
          <PageHeader title={title} icon={<Icon />} />
          <OrdersEmptyState userRole={userRole} />
        </Box>
        <Box sx={{ display: { xs: "block", md: "none" } }}>
          <MobileOrders orders={ordersList} userRole={userRole} onOpenDetails={openDetails} />
        </Box>
      </Box>
    );
  }

  return (
    <OrderActionsContext.Provider value={orderActions}>
    <Box sx={{ width: "100%", py: { xs: 2, sm: 3 } }}>
      {refreshWarning}
      {(selectedOrder ? (casesState.blocked ? [selectedOrder.orderId] : []) : casesState.blockedOrderIds).map(orderId => {
        const recovery = casesState.forOrder(orderId);
        return <Alert key={orderId} severity="warning" action={<Button disabled={recovery.syncing} onClick={recovery.retryOrders}>Обновить заказ</Button>}>
          <span>Заказ №{orderId}. </span><span>Действия недоступны до сверки статуса заказа с обращениями.</span>
        </Alert>;
      })}
      <ImageMetadataFeedback query={imageQuery} />
      <Box sx={{ display: { xs: "none", md: "block" } }}><PageHeader title={title} icon={<Icon />} /></Box>
      {desktopMounted && <Stack data-testid="desktop-orders" spacing={{ xs: 2, sm: 3 }} sx={{ display: { xs: "none", md: "flex" } }}>
        <OrdersSummaryCards stats={stats} userRole={userRole} />

        <OrdersControls
          filters={filters}
          filterCounts={filterCounts}
          activeFilter={activeFilter}
          onFilterChange={setActiveFilter}
          sort={sort}
          onSortChange={setSort}
        />

        <OrdersAttentionSection
          orders={attentionOrders}
          userRole={userRole}
          onOpenDetails={openDetails}
        />

        <OrdersTable
          orders={visibleOrders}
          totalCount={ordersList.length}
          userRole={userRole}
          onOpenDetails={openDetails}
        />
      </Stack>}

      {mobileMounted && <Box sx={{ display: { xs: "block", md: "none" } }}>
        <MobileOrders orders={ordersList} userRole={userRole} onOpenDetails={openDetails} />
      </Box>}

      {selectedOrder && (
        <OrderDetailsDialog
          open
          order={selectedOrder}
          userRole={userRole}
          casesState={casesState}
          onClose={() => setSelectedOrderId(null)}
        />
      )}
    </Box>
    </OrderActionsContext.Provider>
  );
};
