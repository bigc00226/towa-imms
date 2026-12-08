import type { Metadata } from "next";
import { ClientView, DetailSkeleton } from "@/components/common/client-view";
import { SaleDetailView } from "@/components/sales/records/sale-views";

export const metadata: Metadata = { title: "売上詳細" };

export default function Page() {
  return (
    <ClientView fallback={<DetailSkeleton />}>
      <SaleDetailView />
    </ClientView>
  );
}
