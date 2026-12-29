"use client";

import { Box, Chip, Stack, Typography } from "@mui/material";
import type { ReactNode } from "react";
import {
  getOrderReviewState,
  OrderProductThumbnail,
  type ListOrdersModel,
} from "@/entities/order";
import {
  getOrderPeerLabel,
  type OrdersUserRole,
} from "../model/dashboardOrders";

interface OrderProductPreviewProps {
  order: ListOrdersModel;
  userRole: OrdersUserRole;
  imageSize?: number;
  showCategory?: boolean;
  showOrderId?: boolean;
  nameLines?: 2 | "all";
  zoomable?: boolean;
  summary?: ReactNode;
  participantDetails?: boolean;
}

export const OrderProductPreview = ({
  order,
  userRole,
  imageSize = 64,
  showCategory = true,
  showOrderId = true,
  nameLines,
  zoomable,
  summary,
  participantDetails = false,
}: OrderProductPreviewProps) => {
  const categoryName = order.product.categories?.[0]?.name ?? "Без категории";
  const quantity = order.product.count;

  return (
    <Stack direction="row" spacing={summary ? 0 : 1.5} alignItems="center" minWidth={0}
      sx={summary ? {
        display: "grid",
        gridTemplateColumns: "auto minmax(0, 1fr)",
        columnGap: 1.5,
        rowGap: { xs: 0.75, md: 0.25 },
        "& > :first-child": { gridRow: { md: "1 / span 2" } },
      } : undefined}>
      <OrderProductThumbnail image={order.product.image?.[0]} name={order.product.name} size={imageSize} zoomable={zoomable} />

      <Box minWidth={0}>
        {showOrderId && <Typography
          variant="subtitle2"
          fontWeight={600}
          sx={{
            overflow: "hidden",
            textOverflow: "ellipsis",
            display: "-webkit-box",
            WebkitLineClamp: 2,
            WebkitBoxOrient: "vertical",
          }}
        >
          Заказ #{order.orderId}
        </Typography>}

        <Typography
          variant={participantDetails ? "subtitle1" : "body2"}
          component={participantDetails ? "h3" : "p"}
          color="text.primary"
          sx={{
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: nameLines ? "normal" : "nowrap",
            ...(nameLines && {
              overflowWrap: "anywhere",
              fontWeight: 600,
              fontSize: 16,
              ...(nameLines === 2 && {
                display: "-webkit-box",
                WebkitLineClamp: 2,
                WebkitBoxOrient: "vertical",
              }),
            }),
          }}
        >
          {order.product.name}
        </Typography>

        {participantDetails ? <Stack spacing={0.25} sx={{ mt: 0.5, overflowWrap: "anywhere" }}>
          <Typography data-testid={`order-quantity-${order.orderId}`} variant="body2">Количество: {quantity} шт.</Typography>
          <Typography variant="body2" color="text.secondary">{getOrderPeerLabel(userRole)}: {order.userInfo.login}</Typography>
          {getOrderReviewState(order, userRole) === "published" && <Typography variant="body2" color="text.secondary">Отзыв оставлен</Typography>}
        </Stack> : <Stack
          direction="row"
          spacing={0.75}
          alignItems="center"
          flexWrap="wrap"
          sx={{ mt: 0.5 }}
        >
          {showCategory && (
            <Chip
              label={categoryName}
              size="small"
              sx={{ height: 20, fontSize: "0.7rem" }}
            />
          )}
          <Typography variant="caption" color="text.secondary">
            {getOrderPeerLabel(userRole)}: {order.userInfo.login}
          </Typography>
          <Typography
            data-testid={`order-quantity-${order.orderId}`}
            variant="caption"
            color="text.secondary"
          >
            Количество: {quantity} шт.
          </Typography>
          {getOrderReviewState(order, userRole) === "published" && (
            <Typography variant="caption" color="text.secondary">Отзыв оставлен</Typography>
          )}
        </Stack>}
      </Box>
      {summary && <Box sx={{ gridColumn: { xs: "1 / -1", md: "2" }, minWidth: 0 }}>{summary}</Box>}
    </Stack>
  );
};
