"use client";
import { Button, Stack } from "@mui/material";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { adminProductCardReturnTo, adminProductReturnTo } from "../model/adminProductReturnTo";
import { useAccountSessionKey } from "@/entities/session";
import { AdminGiveawayEditor } from "@/features/admin-giveaway-management";

export function AdminGiveawayPage({ id }: { id: number }) {
  const session = useAccountSessionKey();
  const source = useSearchParams().get("returnTo");
  const card = adminProductCardReturnTo(source, id);
  const returnTo = adminProductReturnTo(source);
  const history = source && /^\/admin\/giveaways(?:\?page=\d+)?$/.test(source) ? source : "/admin/giveaways";
  return <Stack spacing={1.5}>
    <Button component={Link} prefetch={false} href={history} sx={{ alignSelf: "start" }}>← К истории розыгрышей</Button>
    {card && <Button component="a" href={card} sx={{ alignSelf: "start", minHeight: 44 }}>← К карточке</Button>}
    {returnTo && <Button component={Link} prefetch={false} href={returnTo} sx={{ alignSelf: "start" }}>← К списку товаров</Button>}
    <AdminGiveawayEditor key={`${session}:${id}`} session={session} id={id} returnTo={card ?? returnTo} />
  </Stack>;
}
