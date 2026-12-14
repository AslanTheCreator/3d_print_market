"use client";
import { Button, Stack } from "@mui/material";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useAccountSessionKey } from "@/entities/session";
import { AdminProductEditor } from "@/features/admin-product-management";
import { adminProductCardReturnTo, adminProductReturnTo } from "../model/adminProductReturnTo";
export function AdminProductPage({ id }: { id: number }) {
  const sessionKey = useAccountSessionKey();
  const params = useSearchParams();
  const source = params.get("returnTo");
  const card = adminProductCardReturnTo(source, id);
  const list = adminProductReturnTo(source);
  return <Stack spacing={3}>
    {card ? <Button component="a" href={card} sx={{ alignSelf: "start", minHeight: 44 }}>← К карточке</Button>
      : <Button component={Link} prefetch={false} href={list ?? "/admin/products"} sx={{ alignSelf: "start" }}>← К списку</Button>}
    <AdminProductEditor key={`${sessionKey}:${id}`} session={sessionKey} id={id} returnTo={card ?? list} />
  </Stack>;
}
