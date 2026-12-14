import type { Metadata } from "next";
import { AdminPromoCodes } from "@/widgets/admin-products";

export const metadata: Metadata = { title: "Промокоды" };

export default function AdminPromoCodesPage() {
  return <AdminPromoCodes />;
}
