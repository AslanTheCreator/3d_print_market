import Button from "@mui/material/Button";
import Link from "next/link";
import { useAgents } from "@/entities/agent";
import { useAdminProduct } from "@/entities/product";
import { useAccountSessionKey } from "@/entities/session";
import { useSessionProfile } from "@/entities/user";
import { usePrivateScope } from "@/shared/lib/query";

export function AdminProductEditLink({ id, availability, owner }: {
  id: number;
  availability: "EXTERNAL_PRODUCT" | "GIVEAWAY";
  owner?: number;
}) {
  const session = useAccountSessionKey();
  const scope = usePrivateScope();
  const profile = useSessionProfile(session, true);
  const confirmed = profile.isSuccess && profile.isFetchedAfterMount && !profile.isFetching &&
    profile.data.role === "ADMIN" && scope.id === session && scope.isCurrent() ? session : null;
  const product = useAdminProduct(confirmed, id);
  const agents = useAgents(confirmed, true);

  if (confirmed === null || !product.isSuccess || !product.isFetchedAfterMount || product.isFetching ||
    !agents.isSuccess || !agents.isFetchedAfterMount || agents.isFetching || product.data.id !== id ||
    product.data.availability !== availability ||
    (availability === "EXTERNAL_PRODUCT" && owner !== product.data.participantId) ||
    !agents.data.some(agent => agent.id === product.data.participantId)) return null;

  const source = availability === "GIVEAWAY" ? `/giveaways/${id}` : `/catalog/${id}/detail`;
  return <Button component={Link} prefetch={false} variant="outlined" sx={{ minHeight: 44 }}
    href={`/admin/products/${id}?returnTo=${encodeURIComponent(source)}`}>Редактировать</Button>;
}
