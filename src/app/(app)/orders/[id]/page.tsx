import type { Metadata } from "next";
import { ClientView, DetailSkeleton } from "@/components/common/client-view";
import { OrderDetailView } from "@/components/sales/orders/order-views";

export const metadata: Metadata = { title: "受注詳細" };

export default function Page() {
  return (
    <ClientView fallback={<DetailSkeleton />}>
      <OrderDetailView />
    </ClientView>
  );
}
