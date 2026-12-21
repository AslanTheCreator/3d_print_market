"use client";
import Link from "next/link";
import { useCallback, useState } from "react";
import { usePrivateScope } from "@/shared/lib/query";
import { useAccountSessionKey } from "@/entities/session";
import { useAgents } from "@/entities/agent";
import { ImageMetadataFeedback, mapImageMetadata, useImageMetadataQuery } from "@/entities/image";
import {
  adminOrderKeys,
  readLocatedOrder,
  shareLocatedOrder,
  hasCurrentDeliveryVersion,
  getOrderPaymentBreakdown,
  OrderDeliverySnapshot,
  OrderPromotion,
  adminOrderStatuses,
  getOrderReviewState,
  getOrderStatusMeta,
  OrderProductThumbnail,
  OrderStatusChip,
  useAdminOrders,
  type AdminOrderDto,
  type OrderStatus,
} from "@/entities/order";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Alert,
  Button,
  Drawer,
  MenuItem,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TableContainer,
  TextField,
  Typography,
  useMediaQuery,
  useTheme,
} from "@mui/material";
import { RequestFeedback } from "@/shared/ui/request-feedback";
import { useUrlState, formatDateTime, parsePositiveSafeInteger, parseNonNegativeSafeInteger } from "@/shared/lib";
import { AdminOrderDetail } from "./AdminOrderDetail";

export function AdminOrders({ agentId }: { agentId?: number }) {
  const scope = usePrivateScope();
  const sessionKey = useAccountSessionKey();
  const client = useQueryClient();
  const desktop = useMediaQuery(useTheme().breakpoints.up("md"));
  const agents = useAgents(sessionKey);
  const { params, set } = useUrlState();
  const statusParam = params.get("status") ?? "BOOKED";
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
  const lockPanel = useCallback((value: boolean) => setLocked(value), []);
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
  return (
    <Stack spacing={3}>
      <Stack direction="row" justifyContent="space-between">
        <Typography component={agentId ? "h2" : "h1"} variant="h4">
          Заказы
        </Typography>
        <Button
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          Обновить
        </Button>
      </Stack>
      <Button component={Link} prefetch={false} href="/admin/order-cases" sx={{ alignSelf: "start" }}>Обращения по всем заказам</Button>
      <Stack direction="row" gap={1} flexWrap="wrap">
        {[
          ["BOOKED", "Новые"],
          ["AWAITING_PREPAYMENT_APPROVAL", "Предоплата"],
          ["ASSEMBLING", "К отправке"],
        ].map(([value, label]) => (
          <Button
            key={value}
            variant={status === value ? "contained" : "outlined"}
            onClick={() => set({ status: value, page: 0 })}
          >
            {label}
          </Button>
        ))}
      </Stack>
      <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
        {!agentId && (
          <TextField
            select
            fullWidth
            label="Бот"
            InputLabelProps={{ shrink: true }}
            SelectProps={{ displayEmpty: true }}
            value={selectedAgent ?? ""}
            onChange={(event) =>
              set({ agent: event.target.value || null, page: 0 })
            }
          >
            <MenuItem value="">Все боты</MenuItem>
            {agents.data?.map((agent) => (
              <MenuItem key={agent.id} value={agent.id}>
                {agent.login}
              </MenuItem>
            ))}
          </TextField>
        )}
        <TextField
          select
          fullWidth
          label="Статус заказа"
          InputLabelProps={{ shrink: true }}
          SelectProps={{ displayEmpty: true }}
          value={status ?? ""}
          onChange={(event) => set({ status: event.target.value, page: 0 })}
        >
          <MenuItem value="">Все статусы</MenuItem>
          {adminOrderStatuses.map((value) => (
            <MenuItem key={value} value={value}>
              {getOrderStatusMeta(value).label}
            </MenuItem>
          ))}
        </TextField>
      </Stack>
      <RequestFeedback
        pending={query.isFetching}
        error={query.error || agents.error}
        retry={() => {
          void query.refetch();
          void agents.refetch();
        }}
      />
      <ImageMetadataFeedback query={imageQuery} />
      {message && (
        <Alert severity="success" onClose={() => setMessage("")}>
          {message}
        </Alert>
      )}
      {rows?.length === 0 && !query.error && (
        <Alert severity="info">
          {page
            ? "На этой странице заказов нет. Вернитесь на предыдущую."
            : "Заказов с выбранными фильтрами нет"}
        </Alert>
      )}
      {desktop ? (
        <TableContainer component={Paper} variant="outlined">
          <Table aria-label="Заказы ботов">
            <TableHead>
              <TableRow>
                {["Заказ", "Бот", "Товар", "Итого с доставкой", "Статус", "Действия"].map(
                  (label) => (
                    <TableCell key={label}>{label}</TableCell>
                  ),
                )}
              </TableRow>
            </TableHead>
            <TableBody>
              {orders.map((order) => (
                <TableRow
                  key={order.orderId}
                  selected={selected?.orderId === order.orderId}
                >
                  <TableCell>#{order.orderId}</TableCell>
                  <TableCell>{order.sellerLogin}</TableCell>
                  <TableCell sx={{ maxWidth: 260 }}>
                    <Stack direction="row" spacing={1.5} alignItems="center">
                      <OrderProductThumbnail image={order.image[0]} name={order.product.name} size={48} />
                      <Stack minWidth={0} sx={{ overflowWrap: "anywhere" }}>
                        <Typography variant="body2">{order.product.name}</Typography>
                        <OrderDeliverySnapshot order={order} compact />
                        <Typography variant="body2" color="text.secondary">
                          {order.product.count} шт.
                        </Typography>
                        {getOrderReviewState(order, "admin") === "published" && (
                          <Typography variant="caption" color="text.secondary">Отзыв оставлен</Typography>
                        )}
                      </Stack>
                    </Stack>
                  </TableCell>
                  <TableCell>
                    {getOrderPaymentBreakdown(order).totalLabel}
                    <OrderPromotion order={order} compact />
                  </TableCell>
                  <TableCell>
                    <OrderStatusChip status={order.actualStatus} />
                  </TableCell>
                  <TableCell>
                    <Button
                      disabled={query.isFetching || !!query.error}
                      onClick={() => setSelected(order)}
                      aria-label={`Открыть заказ #${order.orderId}`}
                    >
                      Открыть
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      ) : (
        <Stack spacing={2}>
          {orders.map((order) => (
            <Paper key={order.orderId} variant="outlined" sx={{ p: 2 }}>
              <Stack
                direction={{ xs: "column", md: "row" }}
                spacing={2}
                alignItems={{ md: "center" }}
              >
                <Stack direction="row" spacing={1.5} alignItems="center">
                  <OrderProductThumbnail image={order.image[0]} name={order.product.name} size={64} />
                  <Stack flex={1} minWidth={0} sx={{ overflowWrap: "anywhere" }}>
                    <Typography fontWeight={600}>
                      Заказ #{order.orderId} · {order.product.name}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      {order.sellerLogin} · {formatDateTime(order.createdAt)}
                    </Typography>
                    <OrderDeliverySnapshot order={order} compact />
                    <Typography>
                      {order.product.count} шт. ·{" "}
                      Итого с доставкой: {getOrderPaymentBreakdown(order).totalLabel}
                    </Typography>
                    <OrderPromotion order={order} compact />
                    {getOrderReviewState(order, "admin") === "published" && (
                      <Typography variant="caption" color="text.secondary">Отзыв оставлен</Typography>
                    )}
                  </Stack>
                </Stack>
                <OrderStatusChip status={order.actualStatus} />
                <Button
                  variant="outlined"
                  disabled={query.isFetching || !!query.error}
                  onClick={() => setSelected(order)}
                >
                  Открыть заказ #{order.orderId}
                </Button>
              </Stack>
            </Paper>
          ))}
        </Stack>
      )}
      <Stack direction="row" alignItems="center" spacing={2}>
        <Button
          disabled={page === 0 || query.isFetching}
          onClick={() => set({ page: page - 1 })}
        >
          Назад
        </Button>
        <Typography>Страница {page + 1}</Typography>
        <Button
          disabled={
            query.isFetching ||
            !query.data ||
            query.data.serverCount < 50 ||
            !!query.error
          }
          onClick={() => set({ page: page + 1 })}
        >
          Далее
        </Button>
      </Stack>
      <Drawer
        anchor="right"
        open={!!selected}
        onClose={() => !locked && setSelected(null)}
        PaperProps={{
          sx: {
            width: { xs: "100%", md: 620 },
            maxWidth: "100%",
            "& .MuiButton-root": { minHeight: 44 },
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
