import type { Metadata } from "next";
import { ClientView, DetailSkeleton } from "@/components/common/client-view";
import { PurchaseOrderDetailView } from "@/components/purchasing/purchase-order-views";

export const metadata: Metadata = { title: "発注詳細" };

export default function Page() {
  return (
    <ClientView fallback={<DetailSkeleton />}>
      <PurchaseOrderDetailView />
    </ClientView>
  );
}
