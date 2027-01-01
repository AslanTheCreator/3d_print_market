"use client";
import { useRef, useState } from "react";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { Block, History } from "@mui/icons-material";
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack } from "@mui/material";
import { adminProductApi, adminProductKeys, adminProductOperationKeys, hasAdminGiveawayAccess, hasOtherAdminProductWrite, type AdminProductDto } from "@/entities/product";
import { usePrivateScope } from "@/shared/lib/query";
import { RequestFeedback } from "@/shared/ui/request-feedback";
export type ProductStatusAction = "ACTIVE" | "BLOCKED" | "extend";
export function getProductStatusAction(product: AdminProductDto): ProductStatusAction | null {
  if (!["EXTERNAL_PRODUCT", "PURCHASABLE", "PREORDER"].includes(product.availability)) return null;
  switch (product.status) {
    case "ACTIVE": return "BLOCKED";
    case "BLOCKED": return "ACTIVE";
    case "TIME_EXPIRED": return "extend";
    default: return null;
  }
}
export function useProductStatusBlocked(session: number | null, id: number) {
  const client = useQueryClient();
  const status = useQuery({ queryKey: adminProductOperationKeys.status(session, id), queryFn: skipToken, enabled: false, gcTime: Infinity, initialData: { busy: false } });
  useQuery({ queryKey: adminProductOperationKeys.product(session, id), queryFn: skipToken, enabled: false });
  useQuery({ queryKey: adminProductOperationKeys.settings(session, id), queryFn: skipToken, enabled: false });
  return hasOtherAdminProductWrite(client, session, id, "status") || !!status.data?.busy;
}
type StatusRequest = { action: ProductStatusAction; onClose: (saved: boolean) => void };
type StatusProps = { product: AdminProductDto; session: number | null; disabled?: boolean; request?: StatusRequest };
export function ProductStatusActions(props: StatusProps) {
  return props.product.availability === "GIVEAWAY" ? null : <RegularProductStatusActions {...props} />;
}
function RegularProductStatusActions({ product, session, disabled = false, request }: StatusProps) {
  const client = useQueryClient();
  const scope = usePrivateScope(), statusKey = adminProductOperationKeys.status(session, product.id);
  const current = () => scope.isCurrent() && scope.id === session;
  const access = () => current() && hasAdminGiveawayAccess(client, session);
  const operationBlocked = () => hasOtherAdminProductWrite(client, session, product.id, "status");
  const blocked = useProductStatusBlocked(session, product.id);
  disabled ||= blocked;
  const [action, setAction] = useState<ProductStatusAction | null>(request?.action ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [saved, setSaved] = useState(false);
  const lock = useRef(false);
  async function submit() {
    if (!action || lock.current || disabled || operationBlocked() || !access() || client.getQueryData<{ busy: boolean }>(statusKey)?.busy) return;
    lock.current = true; setBusy(true); setError(undefined); setSaved(false);
    client.setQueryData(statusKey, { busy: true });
    let completed = false;
    try {
      const fresh = await adminProductApi.get(product.id);
      if (!access() || operationBlocked() || fresh.id !== product.id || fresh.availability !== product.availability || fresh.participantId !== product.participantId || getProductStatusAction(fresh) !== action) throw new Error("Тип, владелец, статус товара или доступ изменились. Обновите данные.");
      if (action === "extend") await adminProductApi.extend(product.participantId, product.id);
      else await adminProductApi.status(product.id, action);
      setSaved(true);
      if (!request) setAction(null);
      await client.invalidateQueries({ queryKey: adminProductKeys.all(session) });
      completed = true;
    } catch (cause) { setError(cause); }
    finally {
      if (current()) client.setQueryData(statusKey, { busy: false });
      lock.current = false; setBusy(false);
      if (completed && current()) request?.onClose(true);
    }
  }
  const cancel = () => { if (!busy) { setAction(null); request?.onClose(false); } };
  return <Stack spacing={1}>
    {!request && <Stack spacing={1}>
      {getProductStatusAction(product) === "BLOCKED" && <Button variant="outlined" startIcon={<Block />} disabled={disabled || busy} color="error" onClick={() => setAction("BLOCKED")}>Заблокировать</Button>}
      {getProductStatusAction(product) === "ACTIVE" && <Button variant="outlined" startIcon={<History />} disabled={disabled || busy} onClick={() => setAction("ACTIVE")}>Восстановить</Button>}
      {getProductStatusAction(product) === "extend" && <Button variant="outlined" startIcon={<History />} disabled={disabled || busy} onClick={() => setAction("extend")}>Продлить</Button>}
    </Stack>}
    {!request && saved && <Alert severity="success">Статус товара обновлён</Alert>}
    <Dialog open={action !== null} onClose={cancel}><DialogTitle>{action === "BLOCKED" ? "Заблокировать товар?" : action === "extend" ? "Продлить публикацию?" : "Восстановить товар?"}</DialogTitle>
      <DialogContent><RequestFeedback error={error} />{product.name}</DialogContent><DialogActions><Button disabled={busy} onClick={cancel}>Отмена</Button><Button disabled={busy || disabled} onClick={() => void submit()}>Подтвердить</Button></DialogActions></Dialog>
  </Stack>;
}
