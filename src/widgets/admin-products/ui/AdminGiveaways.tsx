"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Refresh } from "@mui/icons-material";
import { Alert, Box, Button, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography } from "@mui/material";
import { useAccountSessionKey } from "@/entities/session";
import { useAgents } from "@/entities/agent";
import { AdminProductStatus, GiveawayStage, GiveawayVisibility, giveawayDateLabel, useAdminGiveawayHistory } from "@/entities/product";
import { GiveawayCreateLink, GiveawayCreationNotice, useGiveawayOwners } from "@/features/admin-giveaway-management";
import { parseNonNegativeSafeInteger, useUrlState } from "@/shared/lib";
import { AdminPagination } from "@/shared/ui/admin-workspace";
import { RequestFeedback } from "@/shared/ui/request-feedback";

const narrow = "@container (max-width: 899px)";
const statusLabelSx = { display: "none", [narrow]: { display: "block", color: "text.secondary" } };
export function AdminGiveaways() {
  const session = useAccountSessionKey();
  const { params, set } = useUrlState();
  const page = parseNonNegativeSafeInteger(params.get("page")) ?? 0;
  const history = useAdminGiveawayHistory(session, page);
  const agents = useAgents(session);
  const ownerLabel = useGiveawayOwners(session, agents.isSuccess ? agents.data : undefined);
  const [now, setNow] = useState(Date.now);
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
  const returnTo = page ? `?returnTo=${encodeURIComponent(`/admin/giveaways?page=${page}`)}` : "";
  return <Stack spacing={2} sx={{ minWidth: 0, containerType: "inline-size" }}>
    <Stack direction={{ xs: "column", sm: "row" }} alignItems={{ sm: "center" }} justifyContent="space-between" gap={1}>
      <Typography component="h1" fontSize={{ xs: 24, md: 28 }} fontWeight={700}>Розыгрыши</Typography>
      <Stack direction="row" gap={1} flexWrap="wrap">
        <Button variant="outlined" color="inherit" startIcon={<Refresh />} aria-label="Обновить историю" disabled={history.isFetching} onClick={() => void history.refetch()}>Обновить</Button>
        <GiveawayCreateLink session={session} />
      </Stack>
    </Stack>
    <GiveawayCreationNotice session={session} />
    <RequestFeedback pending={history.isPending} error={history.error} retry={() => void history.refetch()} />
    {history.isSuccess && !history.data.length && <Alert severity="info">На этой странице розыгрышей нет</Alert>}
    <Paper variant="outlined" sx={{ p: 1, borderRadius: 2, minWidth: 0, [narrow]: { p: 0, border: 0, bgcolor: "transparent" } }}>
      {!!history.data?.length && <Table role="table" aria-label="История розыгрышей" size="small" sx={{ tableLayout: "fixed", position: "relative", "& th": { bgcolor: "grey.100", fontWeight: 700, fontSize: 12 }, "& td": { fontSize: 13 }, "& td, & th": { px: 0.75, py: 1.25, verticalAlign: "middle" }, "& td:nth-of-type(-n+2)": { overflowWrap: "anywhere" }, "& td .MuiChip-label": { overflowWrap: "normal", wordBreak: "normal", textOverflow: "clip" }, [narrow]: { display: "block", "& thead": { position: "absolute", top: 0, left: 0, width: "1px", height: "1px", overflow: "hidden", clipPath: "inset(50%)" }, "& tbody": { display: "grid", gap: 1.5 }, "& tbody tr": { display: "grid", gridTemplateColumns: "minmax(0,1fr)", gap: 0.75, border: 1, borderColor: "divider", borderRadius: 2, bgcolor: "background.paper", p: 1.5 }, "& td": { display: "block", border: 0, p: 0, minWidth: 0, gridColumn: "1 / -1" }, "& td:nth-of-type(n+5):nth-of-type(-n+7)": { display: "grid", gridTemplateColumns: "minmax(0,1fr) minmax(0,1.7fr)", alignItems: "center", gap: 0.5, "& .MuiChip-root": { justifySelf: "end" } }, "& td:last-of-type": { mt: 0.75 } } }}>
        <TableHead><TableRow>{["Розыгрыш", "Владелец", "Период (МСК)", "Победители", "Этап", "Статус товара", "Показ", "Действия"].map((label, index) => <TableCell key={label} sx={{ width: [14, 10, 14, 10, 14, 15, 13, 10][index] + "%" }}>{label}</TableCell>)}</TableRow></TableHead>
        <TableBody>{history.data.map(product => <TableRow key={product.id}>
          <TableCell><Typography fontWeight={700} variant="body2">{product.name?.trim() || `Розыгрыш #${product.id}`}</Typography><Typography variant="caption" color="text.secondary">#{product.id}</Typography></TableCell>
          <TableCell><Box component="span" sx={{ display: "none", [narrow]: { display: "inline" } }}>Владелец: </Box><Box component="span" color="primary.main" fontWeight={600}>{agents.isSuccess && agents.data.filter(agent => agent.id === product.participantId).length === 1 ? <Link prefetch={false} href={`/admin/agents/${product.participantId}`}>{ownerLabel(product.participantId)}</Link> : ownerLabel(product.participantId)}</Box></TableCell>
          <TableCell><Box sx={{ display: "none", [narrow]: { display: "block" } }}>Период (МСК)</Box><Box>{giveawayDateLabel(product.giveawayStartAt)}</Box><Box>{giveawayDateLabel(product.giveawayEndAt)}</Box></TableCell>
          <TableCell><Box component="span" sx={{ display: "none", [narrow]: { display: "inline" } }}>Победителей: </Box>{Number.isSafeInteger(product.giveawayWinnersCount) && (product.giveawayWinnersCount ?? 0) > 0 ? product.giveawayWinnersCount : "Не указано"}</TableCell>
          <TableCell><Box component="span" sx={statusLabelSx}>Этап</Box><GiveawayStage product={product} now={now} /></TableCell>
          <TableCell><Box component="span" sx={statusLabelSx}>Статус товара</Box><AdminProductStatus product={product} unknownLabel="Неизвестен" /></TableCell>
          <TableCell><Box component="span" sx={statusLabelSx}>Показ</Box><GiveawayVisibility enabled={product.giveawayEnabled} /></TableCell>
          <TableCell><Button variant="outlined" fullWidth component={Link} prefetch={false} href={`/admin/giveaways/${product.id}${returnTo}`} aria-label={`Настройки розыгрыша #${product.id}`} sx={{ px: 0.5, fontSize: 12 }}>Настройки</Button></TableCell>
        </TableRow>)}</TableBody>
      </Table>}
      <Box sx={{ pt: 1 }}><AdminPagination page={page} previousDisabled={page === 0 || history.isFetching} nextDisabled={!history.isSuccess || history.isFetching || history.data.length < 50} onPageChange={value => set({ page: value })} /></Box>
    </Paper>
  </Stack>;
}
