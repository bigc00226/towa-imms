import type { Metadata } from "next";
import { ClientView } from "@/components/common/client-view";
import { ShipmentList } from "@/components/shipping/shipment-list";

export const metadata: Metadata = { title: "出荷管理" };

export default function Page() {
  return (
    <ClientView>
      <ShipmentList />
    </ClientView>
  );
}
