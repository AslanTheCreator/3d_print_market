"use client";
import { Refresh } from "@mui/icons-material";
import { useRef, useState } from "react";
import { Alert, Button, Divider, Stack } from "@mui/material";
import { useAccountSessionKey } from "@/entities/session";
import { useAgents } from "@/entities/agent";
import { useAdminProductLists } from "@/entities/product";
import { ProductStatusActions } from "@/features/admin-product-management";
import { AdminPageHeader, AdminPagination, AdminWorkspaceSurface } from "@/shared/ui/admin-workspace";
import { RequestFeedback } from "@/shared/ui/request-feedback";
import { parsePositiveSafeInteger, parseNonNegativeSafeInteger } from "@/shared/lib";
import { usePrivateScope } from "@/shared/lib/query";
import { collectAdminProducts } from "../model/productWorkspace";
import { useAdminProductSearch } from "../model/useAdminProductSearch";
import { AdminProductFilters } from "./AdminProductFilters";
import { AdminProductList, type ProductCommand } from "./AdminProductList";

const pageSize = 20;

export function AdminProducts({ agentId }: { agentId?: number }) {
  const scope = usePrivateScope();
  const sessionKey = useAccountSessionKey();
  const agents = useAgents(sessionKey);
  const { params, set, currentUrl, searchDraft, changeSearch, submitSearch } = useAdminProductSearch();
  const selected = parsePositiveSafeInteger(agentId ?? params.get("agent")) ?? undefined;
  const ids = (agents.data ?? []).filter(agent => !selected || agent.id === selected).map(agent => agent.id);
  const lists = useAdminProductLists(sessionKey, ids);
  const search = params.get("q") ?? "";
  const status = params.get("status") ?? "";
  const page = parseNonNegativeSafeInteger(params.get("page")) ?? 0;
  const { products, confirmed, problemLists, conflictedIds } = collectAdminProducts(ids, lists, agents.isSuccess);
  const filtered = products.filter(item => (!status || item.status === status) && `${item.id} ${item.name ?? ""}`.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")) || b.id - a.id);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pageCount - 1);
  const visible = filtered.slice(safePage * pageSize, safePage * pageSize + pageSize);
  const pending = agents.isPending || lists.some(list => list.isPending);
  const fetching = agents.isFetching || lists.some(list => list.isFetching);
  const failed = lists.filter(list => list.isError);
  const mismatched = problemLists.size > 0;
  const heading = useRef<HTMLDivElement>(null);
  const workspace = useRef<HTMLDivElement>(null);
  const [command, setCommand] = useState<ProductCommand | null>(null);
  const [feedback, setFeedback] = useState<{ severity: "success" | "error"; message: string } | null>(null);
  const activeFilters = !!status || !!search || !!searchDraft || (!agentId && params.has("agent"));

  function refresh() {
    void agents.refetch();
    lists.forEach(list => void list.refetch());
  }
  function changePage(nextPage: number) {
    set({ page: nextPage });
    heading.current?.scrollIntoView({ block: "start" });
  }
  function finishCommand(saved: boolean) {
    const id = command?.product.id;
    setCommand(null);
    if (saved) setFeedback({ severity: "success", message: "Статус товара обновлён" });
    requestAnimationFrame(() => {
      if (!scope.isCurrent()) return;
      const trigger = workspace.current?.querySelector<HTMLButtonElement>(`[data-admin-product-menu="${id}"]`);
      (trigger && !trigger.disabled ? trigger : workspace.current)?.focus({ preventScroll: true });
    });
  }

  return <Stack spacing={1.5} minWidth={0} ref={workspace} tabIndex={-1} sx={{ containerType: "inline-size" }}>
    <AdminPageHeader title="Товары" nested={!!agentId} ref={heading} action={
      <Button variant="outlined" color="inherit" startIcon={<Refresh />} disabled={fetching || pending} onClick={refresh} sx={{ borderColor: "divider", px: 1.5, minHeight: 44 }}>Обновить</Button>
    } />
    <AdminWorkspaceSurface>
      <AdminProductFilters fixedAgent={!!agentId} agents={agents.data} agent={selected} status={status} draft={searchDraft} filtered={activeFilters}
        changeSearch={changeSearch} submitSearch={submitSearch} onAgentChange={agent => set({ agent, page: 0 })}
        onStatusChange={status => set({ status, page: 0 })}
        onReset={() => { changeSearch(""); set({ agent: null, status: null, page: 0 }); }} />
      <RequestFeedback pending={pending || fetching} error={agents.error} retry={() => void agents.refetch()} />
      {!!failed.length && <Alert severity="warning" action={<Button onClick={() => failed.forEach(list => void list.refetch())}>Повторить</Button>}>Неполная выдача: не загружены товары {failed.length} ботов.{failed.some(list => list.data?.length) && " Могут отображаться данные последнего успешного чтения."}</Alert>}
      {mismatched && <Alert severity="warning" action={<Button disabled={fetching} onClick={() => problemLists.forEach(index => void lists[index].refetch())}>Повторить чтение</Button>}>Неполная выдача: в списках товаров обнаружены противоречивые записи (владелец, ID или сведения о товаре).</Alert>}
      {feedback && <Alert severity={feedback.severity} onClose={() => setFeedback(null)}>{feedback.message}</Alert>}
      {!pending && !fetching && !agents.error && !failed.length && !mismatched && !visible.length && <Alert severity="info">
        {search ? "Товары не найдены" : status || selected ? "Товаров с выбранными фильтрами нет" : "Товаров пока нет"}
      </Alert>}
      {!pending && !!visible.length && <AdminProductList products={visible} agents={agents.data} confirmed={confirmed} currentUrl={currentUrl} session={sessionKey}
        operationOpen={!!command} onCommand={next => { if (!command) { setFeedback(null); setCommand(next); } }} onFeedback={setFeedback} />}
      <Divider />
      <AdminPagination page={safePage} previousDisabled={safePage === 0 || pending} nextDisabled={safePage + 1 >= pageCount || pending} onPageChange={changePage} />
    </AdminWorkspaceSurface>
    {command && <ProductStatusActions key={`${sessionKey}:${command.product.id}`} product={command.product} session={sessionKey} disabled={conflictedIds.has(command.product.id)} request={{ action: command.action, onClose: finishCommand }} />}
  </Stack>;
}
