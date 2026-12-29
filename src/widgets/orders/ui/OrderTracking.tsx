"use client";

import { Alert, Button, Stack } from "@mui/material";
import { OpenInNew } from "@mui/icons-material";
import { getSafeTrackingUrl } from "../model/orderDetails";

export const OrderTracking = ({ deliveryUrl }: { deliveryUrl: string }) => {
  const rawTrackingUrl = deliveryUrl.trim();
  const trackingUrl = getSafeTrackingUrl(rawTrackingUrl);

  return (
    <Stack data-testid="order-tracking" spacing={0.75}>
      {trackingUrl ? (
          <Button
            component="a"
            href={trackingUrl}
            target="_blank"
            rel="noopener noreferrer"
            variant="outlined"
            fullWidth
            sx={{ minHeight: 44, borderColor: "divider" }}
            endIcon={<OpenInNew />}
          >
            Отследить отправление
          </Button>
      ) : (
        <Alert severity={rawTrackingUrl ? "warning" : "info"}>
          {rawTrackingUrl
            ? "Ссылка отслеживания имеет неподдерживаемый формат. Свяжитесь с продавцом."
            : "Продавец пока не добавил ссылку для отслеживания."}
        </Alert>
      )}
    </Stack>
  );
};
