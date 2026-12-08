import type { Metadata } from "next";
import { ClientView, DetailSkeleton } from "@/components/common/client-view";
import { ShipmentDetailView } from "@/components/shipping/shipment-views";

export const metadata: Metadata = { title: "出荷詳細" };

export default function Page() {
  return (
    <ClientView fallback={<DetailSkeleton />}>
      <ShipmentDetailView />
    </ClientView>
  );
}
