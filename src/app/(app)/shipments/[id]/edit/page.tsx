import type { Metadata } from "next";
import { ClientView, DetailSkeleton } from "@/components/common/client-view";
import { ShipmentEditView } from "@/components/shipping/shipment-views";

export const metadata: Metadata = { title: "出荷予定の変更" };

export default function Page() {
  return (
    <ClientView fallback={<DetailSkeleton />}>
      <ShipmentEditView />
    </ClientView>
  );
}
