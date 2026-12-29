"use client";

import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Alert, Box, Button, Pagination, Paper, Stack, Typography } from "@mui/material";
import { Receipt, Storefront } from "@mui/icons-material";
import { type UseQueryResult } from "@tanstack/react-query";
import { type ListOrdersDto, type ListOrdersModel } from "@/entities/order";
import { ImageMetadataFeedback, mapImageMetadata, useImageMetadataQuery } from "@/entities/image";
import { PageHeader } from "@/shared/ui/page-header";
import { filterOrdersByStatus, getOrdersFilterCount, getOrdersFilters, getOrdersPage, getOrdersTitle, sortOrders,
  type OrderListSignals, type OrdersFilterId, type OrdersSortId, type OrdersUserRole } from "../model/dashboardOrders";
import { OrdersControls } from "./OrdersControls";
import { OrdersLoadingSkeleton } from "./OrdersLoadingSkeleton";
import { OrderDetailsDialog } from "./OrderDetailsDialog";
import { OrderListEntry } from "./OrderListEntry";
import { OrderActionsContext } from "../model/orderActionsContext";
import { useOrderCaseHistory } from "../model/useOrderCaseHistory";
import { useOrderListSignals } from "../model/useOrderListSignals";

interface OrdersWidgetProps {
  query: UseQueryResult<ListOrdersDto[]>;
  userRole: OrdersUserRole;
}

type Retained = { order: ListOrdersModel; active: boolean };

export const OrdersWidget = ({ query, userRole }: OrdersWidgetProps) => {
  const [activeFilter, setActiveFilter] = useState<OrdersFilterId>("all");
  const [sort, setSort] = useState<OrdersSortId>("attention");
  const [requestedPage, setRequestedPage] = useState(1);
  const [selected, setSelected] = useState<ListOrdersModel | null>(null);
  const [detailPrimary, setDetailPrimary] = useState<HTMLDivElement | null>(null);
  const [detailProblem, setDetailProblem] = useState<HTMLDivElement | null>(null);
  const [detailWarning, setDetailWarning] = useState<HTMLDivElement | null>(null);
  const [retained, setRetained] = useState<Record<number, Retained>>({});
  const { data: orders, isLoading, error, refetch, isFetching } = query;
  const imageIds = useMemo(() => orders?.map(order => order.product.imageId), [orders]);
  const imageQuery = useImageMetadataQuery(imageIds);
  const ordersList = useMemo(() => mapImageMetadata(Array.isArray(orders) ? orders : [], order => order.product.imageId, imageQuery.data)
    .map(({ image, ...order }) => ({ ...order, product: { ...order.product, image } })), [orders, imageQuery.data]);
  const byId = useMemo(() => new Map(ordersList.map(order => [order.orderId, order])), [ordersList]);
  // Незавершённый сценарий может пережить исчезновение строки из ответа.
  const observedOrders = useMemo(() => {
    const missing = Object.values(retained).map(entry => entry.order).filter(order => !byId.has(order.orderId));
    return missing.length ? [...ordersList, ...missing] : ordersList;
  }, [ordersList, retained, byId]);
  const signals = useOrderListSignals(observedOrders, userRole);
  const selectedOrder = selected ? byId.get(selected.orderId) ?? selected : null;
  // Keep the latest observed snapshot for the lifetime of the open details.
  if (selectedOrder !== selected) setSelected(selectedOrder);
  const casesState = useOrderCaseHistory(selectedOrder, query, userRole);
  const { forOrder, blockedOrderIds } = casesState;
  const listSignals = useMemo<OrderListSignals>(() => {
    const snapshot = { ...signals };
    for (const order of observedOrders) {
      const state = snapshot[order.orderId];
      if (state && forOrder(order.orderId).blocked) snapshot[order.orderId] = { ...state, recovery: true, blocked: true };
      else if (state && error) snapshot[order.orderId] = { ...state, blocked: true, caseAction: false };
    }
    return snapshot;
  }, [signals, observedOrders, forOrder, error]);
  const filters = useMemo(() => getOrdersFilters(userRole), [userRole]);
  const filterCounts = useMemo(() => Object.fromEntries(filters.map(filter => [filter.id,
    getOrdersFilterCount(ordersList, filter.id, userRole, listSignals)])) as Record<OrdersFilterId, number>, [filters, ordersList, userRole, listSignals]);
  const visibleOrders = useMemo(() => sortOrders(filterOrdersByStatus(ordersList, activeFilter, userRole, listSignals),
    sort, userRole, listSignals), [ordersList, activeFilter, sort, userRole, listSignals]);
  const page = useMemo(() => getOrdersPage(visibleOrders, requestedPage), [visibleOrders, requestedPage]);
  if (page.page !== requestedPage) setRequestedPage(page.page);

  const availableRows = useRef(byId);
  useLayoutEffect(() => { availableRows.current = byId; }, [byId]);
  const onActivityChange = useCallback((id: number, active: boolean) => {
    setRetained(previous => {
      const existing = previous[id];
      const order = availableRows.current.get(id) ?? existing?.order;
      if (!order || (!active && !existing) || existing?.active === active && existing.order === order) return previous;
      return { ...previous, [id]: { order, active } };
    });
  }, []);
  const retainedNext = { ...retained };
  let retainedChanged = false;
  for (const [id, entry] of Object.entries(retained)) {
    const order = byId.get(Number(id)) ?? entry.order;
    if (!entry.active && !signals[Number(id)]?.operation && selected?.orderId !== Number(id)) {
      retainedChanged = true;
      delete retainedNext[Number(id)];
    } else if (order !== entry.order) {
      retainedChanged = true;
      retainedNext[Number(id)] = { ...entry, order };
    }
  }
  if (retainedChanged) setRetained(retainedNext);
  const pageIds = useMemo(() => new Set(page.orders.map(order => order.orderId)), [page.orders]);
  const entries = useMemo(() => [...page.orders, ...observedOrders.filter(order => !pageIds.has(order.orderId) &&
    (selected?.orderId === order.orderId || retained[order.orderId]?.active || signals[order.orderId]?.operation))], [page.orders, pageIds, observedOrders, retained, signals, selected?.orderId]);

  const focusOrigin = useRef<{ element: HTMLElement | null; scroll: number } | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const openDetails = useCallback((order: ListOrdersModel, trigger: HTMLElement) => {
    focusOrigin.current = { element: trigger, scroll: window.scrollY };
    setSelected(order);
    onActivityChange(order.orderId, true);
  }, [onActivityChange]);
  const closeDetails = useCallback(() => {
    if (selected) onActivityChange(selected.orderId, false);
    setSelected(null);
    const origin = focusOrigin.current;
    focusOrigin.current = null;
    if (origin) requestAnimationFrame(() => {
      window.scrollTo({ top: origin.scroll });
      (origin.element?.isConnected ? origin.element : listRef.current)?.focus({ preventScroll: true });
    });
  }, [selected, onActivityChange]);
  const orderActions = useCallback((orderId: number) => {
    const recovery = forOrder(orderId);
    const missing = !byId.has(orderId);
    return { actionsAvailable: !error && !missing && !recovery.blocked, missing,
      retry: missing && !recovery.blocked ? () => void refetch() : recovery.retryOrders,
      retryPending: isFetching || recovery.syncing };
  }, [forOrder, error, isFetching, byId, refetch]);
  const changeControls = (filter: OrdersFilterId, nextSort: OrdersSortId) => {
    if (filter !== activeFilter || nextSort !== sort) setRequestedPage(1);
    setActiveFilter(filter);
    setSort(nextSort);
  };

  const title = getOrdersTitle(userRole);
  const Icon = userRole === "seller" ? Storefront : Receipt;
  const refreshWarning = error && orders !== undefined && <Alert severity="warning" action={<Button color="inherit" disabled={isFetching} onClick={() => void refetch()}>Повторить</Button>}>
    Не удалось обновить заказы. Действия недоступны до успешной загрузки.
  </Alert>;
  if (isLoading && orders === undefined) return <OrdersLoadingSkeleton title={title} icon={<Icon />} userRole={userRole} />;
  if (error && orders === undefined) return <Box sx={{ width: "100%", py: { xs: 2, sm: 3 } }}>
    <Box sx={{ display: { xs: "none", md: "block" } }}><PageHeader title={title} icon={<Icon />} /></Box>
    <Alert severity="error" action={<Button color="inherit" disabled={isFetching} onClick={() => void refetch()}>Повторить</Button>}>Не удалось загрузить заказы.</Alert>
  </Box>;

  return (
    <OrderActionsContext.Provider value={orderActions}>
      <Stack data-testid="orders-list" ref={listRef} tabIndex={-1} aria-label={title} spacing={1.5} sx={{ width: "100%", minWidth: 0, py: { xs: 0.5, sm: 2 }, scrollMarginTop: "calc(var(--shell-sticky-top) + 8px)" }}>
        {refreshWarning}
        {[...new Set([...blockedOrderIds, ...(selectedOrder && casesState.blocked ? [selectedOrder.orderId] : [])])].map(id => {
          const recovery = forOrder(id);
          return <Alert key={id} severity="warning" action={<Button disabled={recovery.syncing} onClick={recovery.retryOrders}>Обновить заказ</Button>}>
            Заказ №{id}. Действия недоступны до сверки статуса заказа с обращениями.
          </Alert>;
        })}
        <ImageMetadataFeedback query={imageQuery} />
        <Box sx={{ display: { xs: "none", md: "block" } }}><PageHeader title={title} icon={<Icon />} /></Box>
        {ordersList.length > 0 && <OrdersControls filters={filters} filterCounts={filterCounts} activeFilter={activeFilter} sort={sort}
          resultCount={visibleOrders.length} onChange={changeControls} />}
        {ordersList.length === 0 ? <Paper variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
          <Typography component="h2" variant="h6" gutterBottom>{userRole === "seller" ? "Продаж пока нет" : "У вас пока нет покупок"}</Typography>
          <Typography color="text.secondary" variant="body2" sx={{ mb: 2 }}>{userRole === "seller" ? "Когда покупатель оформит заказ, он появится здесь." : "Здесь появятся ваши заказы и информация об их доставке."}</Typography>
          <Stack direction={{ xs: "column", sm: "row" }} gap={1}>
            <Button component={Link} href={userRole === "seller" ? "/dashboard/products" : "/catalog/search"} variant="contained" sx={{ minHeight: 44 }}>{userRole === "seller" ? "Мои товары" : "Перейти в каталог"}</Button>
            {userRole === "seller" && <Button component={Link} href="/dashboard/products/new" sx={{ minHeight: 44 }}>Создать товар</Button>}
          </Stack>
        </Paper> : visibleOrders.length === 0 && <Paper variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
          <Typography component="h2" variant="subtitle1" fontWeight={600}>Заказы не найдены</Typography>
          <Typography variant="body2" color="text.secondary">Для выбранного статуса пока нет заказов.</Typography>
          <Button onClick={() => changeControls("all", sort)} sx={{ minHeight: 44 }}>Показать все</Button>
        </Paper>}
        <Stack spacing={1}>
          {entries.map(order => <OrderListEntry key={order.orderId} order={order} role={userRole} signal={listSignals[order.orderId]}
            visible={pageIds.has(order.orderId)} onOpenDetails={openDetails} onActivityChange={onActivityChange}
            detailTargets={selectedOrder?.orderId === order.orderId ? {
              primary: detailPrimary?.dataset.orderActionFor === String(order.orderId) ? detailPrimary : null,
              problem: detailProblem?.dataset.orderActionFor === String(order.orderId) ? detailProblem : null,
              warning: detailWarning?.dataset.orderActionFor === String(order.orderId) ? detailWarning : null,
              available: casesState.history.isSuccess && !casesState.history.isFetching && !casesState.blocked &&
                !listSignals[order.orderId]?.pending && !listSignals[order.orderId]?.blocked,
            } : undefined} />)}
        </Stack>
        {page.pageCount > 1 && <Pagination count={page.pageCount} page={page.page} onChange={(_, value) => {
          setRequestedPage(value);
          listRef.current?.scrollIntoView({ block: "start" });
          listRef.current?.focus({ preventScroll: true });
        }}
          aria-label="Страницы заказов" siblingCount={0} boundaryCount={1}
          getItemAriaLabel={(type, item, selected) => type === "page" ? `${selected ? "Текущая страница" : "Страница"} ${item}` : type === "previous" ? "Предыдущая страница" : type === "next" ? "Следующая страница" : "Другие страницы"}
          sx={{ alignSelf: "center", "& .MuiPaginationItem-root": { minWidth: 44, minHeight: 44, mx: 0 } }} />}
        {selectedOrder && <OrderDetailsDialog key={selectedOrder.orderId} open order={selectedOrder} userRole={userRole} casesState={casesState}
          signal={listSignals[selectedOrder.orderId]} onClose={closeDetails} primaryRef={setDetailPrimary} problemRef={setDetailProblem} warningRef={setDetailWarning} />}
      </Stack>
    </OrderActionsContext.Provider>
  );
};
