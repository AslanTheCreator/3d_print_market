"use client";

import { useState } from "react";
import Link from "next/link";
import { Alert, Button, Checkbox, FormControlLabel, Stack, Typography } from "@mui/material";

interface Props {
  recovery: { key?: string; reason: "retry" | "logout" | "conflict" | "missing" };
  isSubmitting: boolean;
  message?: string;
  onRetry: () => void;
  onResolve: () => void;
  onGoToOrders: () => void;
}

export function CheckoutRecovery({ recovery, isSubmitting, message, onRetry, onResolve, onGoToOrders }: Props) {
  const [confirmed, setConfirmed] = useState(false);
  const [copyMessage, setCopyMessage] = useState("");
  const canRetry = recovery.reason === "retry";
  return (
    <Stack spacing={2} alignItems="flex-start">
      <Typography variant="h5" component="h1">
        {recovery.reason === "conflict" ? "Конфликт ключа оформления" : "Результат оформления неизвестен"}
      </Typography>
      <Alert severity="warning">
        Заказы могли быть созданы. {canRetry
          ? "Повтор исходной попытки использует прежние условия покупки и тот же ключ."
          : recovery.key
            ? "Для этой попытки нужна сверка с поддержкой. Передайте ей ключ оформления."
            : "Ключ оформления недоступен. Сообщите поддержке аккаунт и примерное время покупки. Оформление остаётся заблокированным."}
      </Alert>
      {message && <Alert severity="warning">{message}</Alert>}
      {canRetry ? (
        <Button variant="contained" disabled={isSubmitting} sx={{ minHeight: 44 }} onClick={onRetry}>
          Повторить исходную попытку
        </Button>
      ) : (
        <>
          {recovery.key && (
            <Stack spacing={1}>
              <Typography sx={{ overflowWrap: "anywhere" }}>{recovery.key}</Typography>
              <Button sx={{ minHeight: 44 }} onClick={() => {
                if (!navigator.clipboard || !recovery.key) {
                  setCopyMessage("Выделите и скопируйте ключ вручную.");
                  return;
                }
                void navigator.clipboard.writeText(recovery.key).then(
                  () => setCopyMessage("Ключ скопирован"), () => setCopyMessage("Выделите и скопируйте ключ вручную."),
                );
              }}>Скопировать ключ</Button>
              <Typography role="status">{copyMessage}</Typography>
            </Stack>
          )}
          <Button component={Link} href="/contacts" sx={{ minHeight: 44 }}>Связаться с поддержкой</Button>
          {recovery.key && <>
            <FormControlLabel control={<Checkbox checked={confirmed} onChange={(_, checked) => setConfirmed(checked)} />}
              label="Поддержка подтвердила результат именно этой попытки" sx={{ minHeight: 44 }} />
            <Button variant="outlined" disabled={!confirmed || isSubmitting} sx={{ minHeight: 44 }} onClick={onResolve}>
              Завершить сверку
            </Button>
          </>}
        </>
      )}
      <Button sx={{ minHeight: 44 }} onClick={onGoToOrders}>Мои покупки</Button>
    </Stack>
  );
}
