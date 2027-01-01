"use client";
import { ArrowBack } from "@mui/icons-material";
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
  return <Stack spacing={0.75} minWidth={0}>
    {card ? <Button component="a" href={card} startIcon={<ArrowBack />} sx={{ alignSelf: "start", minHeight: 44 }}>К карточке</Button>
      : <Button component={Link} prefetch={false} href={list ?? "/admin/products"} startIcon={<ArrowBack />} sx={{ alignSelf: "start" }}>К списку товаров</Button>}
    <AdminProductEditor key={`${sessionKey}:${id}`} session={sessionKey} id={id} returnTo={card ?? list} />
  </Stack>;
}
