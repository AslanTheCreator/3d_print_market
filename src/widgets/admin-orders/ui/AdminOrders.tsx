"use client";
import { Refresh } from "@mui/icons-material";
import { useRef, useState } from "react";
import { usePrivateScope } from "@/shared/lib/query";
import { useAccountSessionKey } from "@/entities/session";
import { useAgents } from "@/entities/agent";
import { ImageMetadataFeedback, mapImageMetadata, useImageMetadataQuery } from "@/entities/image";
import {
  adminOrderKeys,
  readLocatedOrder,
  shareLocatedOrder,
  hasCurrentDeliveryVersion,
  adminOrderStatuses,
  useAdminOrders,
  type AdminOrderDto,
  type OrderStatus,
} from "@/entities/order";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Alert,
  Divider,
  Button,
  Drawer,
  Stack,
  useMediaQuery,
  useTheme,
} from "@mui/material";
import { RequestFeedback } from "@/shared/ui/request-feedback";
import { AdminPageHeader, AdminPagination, AdminWorkspaceSurface } from "@/shared/ui/admin-workspace";
import { useUrlState, parsePositiveSafeInteger, parseNonNegativeSafeInteger } from "@/shared/lib";
import { AdminOrderDetail } from "./AdminOrderDetail";
import { AdminOrderFilters } from "./AdminOrderFilters";
import { AdminOrderList } from "./AdminOrderList";

export function AdminOrders({ agentId }: { agentId?: number }) {
  const scope = usePrivateScope();
  const sessionKey = useAccountSessionKey();
  const client = useQueryClient();
  const desktop = useMediaQuery(useTheme().breakpoints.up("md"));
  const agents = useAgents(sessionKey);
  const { params, set } = useUrlState();
  const statusParam = params.get("status");
  const status = adminOrderStatuses.includes(statusParam as OrderStatus)
    ? (statusParam as OrderStatus)
    : undefined;
  const page = parseNonNegativeSafeInteger(params.get("page")) ?? 0;
  const agentParam = agentId ?? params.get("agent");
  const selectedAgent = parsePositiveSafeInteger(agentParam) ?? undefined;
  const query = useAdminOrders(sessionKey, {
    agentId: selectedAgent,
    status,
    page,
  });
  const rows = query.data?.rows.map(row => hasCurrentDeliveryVersion(client, scope, row) ? row : { ...row, calculation: null });
  const [selection, setSelection] = useState<{ order: AdminOrderDto; session: number | null } | null>(null);
  const [locked, setLocked] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [editingDelivery, setEditingDelivery] = useState(false);
  const anchor = selection?.session === sessionKey && (selectedAgent === undefined || selection.order.sellerId === selectedAgent)
    ? selection.order : null;
  const currentOrder = anchor && rows?.find(order =>
    order.orderId === anchor.orderId && order.sellerId === anchor.sellerId);
  const located = useQuery({
    queryKey: adminOrderKeys.located(sessionKey, anchor?.sellerId, anchor?.orderId),
    structuralSharing: shareLocatedOrder(client, scope),
    queryFn: ({ signal }) => anchor ? readLocatedOrder(client, scope, anchor.sellerId, anchor.orderId, signal) : null,
    enabled: !!anchor && editingDelivery && query.isSuccess && !currentOrder, retry: false,
  });
  const locatedOrder = editingDelivery && located.isSuccess && located.data?.sellerId === anchor?.sellerId ? located.data : null;
  // Пока операция открыта, сохраняем её форму, даже если заказ выпал из выдачи.
  const reviewPage = useAdminOrders(sessionKey, { agentId: anchor?.sellerId, page: 0 }, true);
  const reviewedOrder = reviewing && reviewPage.isSuccess && anchor
    ? reviewPage.data.rows.find(row => row.sellerId === anchor.sellerId && row.orderId === anchor.orderId) : undefined;
  const selected = currentOrder ?? reviewedOrder ?? locatedOrder ?? (locked || editingDelivery || reviewing ? anchor : null);
  const setSelected = (order: AdminOrderDto | null) => {
    setEditingDelivery(false);
    setSelection(order && { order, session: sessionKey });
  };
  const imageQuery = useImageMetadataQuery(rows?.map(order => order.product.imageId));
  const orders = mapImageMetadata(rows ?? [], order => order.product.imageId, imageQuery.data);
  const [message, setMessage] = useState("");
  const lockPanel = setLocked;
  const changed = async (preserveDraft = false) => {
    if (!scope.isCurrent()) return;
    await client.invalidateQueries({
      queryKey: adminOrderKeys.all(sessionKey),
      refetchType: "none",
    });
    if (!scope.isCurrent()) return;
    const result = await query.refetch();
    if (!scope.isCurrent()) return;
    if (result.error) throw result.error;
    const current = result.data?.rows.find(
      (order) => order.orderId === selected?.orderId && order.sellerId === selected?.sellerId,
    );
    if (current) setSelected(current);
    else if (!preserveDraft) {
      setSelected(null);
      setMessage("Список обновлён: заказ больше не входит в текущую выборку.");
    }
  };
  const heading = useRef<HTMLDivElement>(null);
  const workspace = useRef<HTMLDivElement>(null);
  const opener = useRef<{ element: HTMLButtonElement; key: string | undefined; session: number | null } | null>(null);
  const openOrder = (order: AdminOrderDto, trigger: HTMLButtonElement) => {
    opener.current = { element: trigger, key: trigger.dataset.adminOrderTrigger, session: sessionKey };
    setSelected(order);
  };
  const restoreFocus = () => {
    const saved = opener.current;
    if (selected || !saved) return;
    opener.current = null;
    if (saved.session !== sessionKey || !scope.isCurrent()) return;
    // MUI restores focus to the original element; resizing may have replaced it.
    if (saved.element.isConnected && !saved.element.disabled) {
      if (document.activeElement === document.body) saved.element.focus({ preventScroll: true });
      return;
    }
    const replacement = Array.from(workspace.current?.querySelectorAll<HTMLButtonElement>("[data-admin-order-trigger]") ?? [])
      .find(button => button.dataset.adminOrderTrigger === saved.key && !button.disabled);
    if (replacement) replacement.focus();
    else workspace.current?.focus({ preventScroll: true });
  };
  const changePage = (nextPage: number) => {
    set({ page: nextPage });
    heading.current?.scrollIntoView({ block: "start" });
  };
  const filtered = status !== undefined || (!agentId && params.has("agent"));
  return (
    <Stack spacing={1.5} minWidth={0} ref={workspace} tabIndex={-1}>
      <AdminPageHeader title="Заказы" nested={!!agentId} ref={heading} action={
        <Button variant="outlined" color="inherit" startIcon={<Refresh />} disabled={query.isFetching} onClick={() => void query.refetch()} sx={{ borderColor: "divider", px: 1.5 }}>
          Обновить
        </Button>
      } />
      <AdminWorkspaceSurface>
        <AdminOrderFilters
          fixedAgent={!!agentId}
          agents={agents.data}
          agent={selectedAgent}
          status={status}
          desktop={desktop}
          filtered={filtered}
          onAgentChange={agent => set({ agent, page: 0 })}
          onStatusChange={status => set({ status, page: 0 })}
          onReset={() => set({ agent: null, status: null, page: 0 })}
        />
        <RequestFeedback
          pending={query.isFetching || agents.isPending}
          error={query.error || agents.error}
          retry={() => {
            void query.refetch();
            void agents.refetch();
          }}
        />
        <ImageMetadataFeedback query={imageQuery} />
        {query.error && rows?.length ? <Alert severity="warning">Показаны данные последнего успешного чтения. Обновите список перед работой с заказами.</Alert> : null}
        {message && <Alert severity="success" onClose={() => setMessage("")}>{message}</Alert>}
        {rows?.length === 0 && !query.error && !query.isFetching && (
          <Alert severity="info">{page ? "На этой странице заказов нет. Вернитесь на предыдущую." : "Заказов с выбранными фильтрами нет"}</Alert>
        )}
        {orders.length > 0 && <AdminOrderList orders={orders} desktop={desktop} selected={selected} disabled={query.isFetching || !!query.error} onSelect={openOrder} />}
        <Divider />
        <AdminPagination
          page={page}
          previousDisabled={page === 0 || query.isFetching}
          nextDisabled={query.isFetching || !query.data || query.data.serverCount < 50 || !!query.error}
          onPageChange={changePage}
        />
      </AdminWorkspaceSurface>
      <Drawer
        anchor="right"
        open={!!selected}
        onClose={() => !locked && setSelected(null)}
        slotProps={{ backdrop: { sx: { top: { md: 60 } } } }}
        SlideProps={{ onExited: restoreFocus }}
        PaperProps={{
          sx: {
            width: { xs: "100%", md: 1080 },
            maxWidth: "100%",
            top: { md: 60 },
            height: { xs: "100%", md: "calc(100% - 60px)" },
            borderTopLeftRadius: { md: 2 },
            borderBottomLeftRadius: { md: 2 },
            overflow: "hidden",
            "& .MuiButton-root": { minHeight: 44 },
            "& .MuiIconButton-root": { minHeight: 44, minWidth: 44 },
          },
          role: "dialog",
          "aria-label": "Детали заказа",
        }}
      >
        {selected && (
          <AdminOrderDetail
            key={`${sessionKey}-${selected.sellerId}-${selected.orderId}`}
            filter={{ agentId: selectedAgent, status, page }}
            reviewAgentValid={agentParam === null || selectedAgent !== undefined}
            onReviewing={setReviewing}
            onEditing={setEditingDelivery}
            order={selected}
            productImage={imageQuery.data?.find(image => image.id === selected.product.imageId)}
            session={sessionKey}
            locked={locked}
            readError={query.isError}
            inCurrentList={!!currentOrder}
            locatedForDelivery={!!locatedOrder || !!reviewedOrder}
            refresh={() => void query.refetch()}
            lockPanel={lockPanel}
            changed={changed}
            close={() => setSelected(null)}
          />
        )}
      </Drawer>
    </Stack>
  );
}
