import type { Metadata } from "next";
import { ClientView } from "@/components/common/client-view";
import { InventoryReport } from "@/components/reports/inventory-report";

export const metadata: Metadata = { title: "在庫評価レポート" };

export default function Page() {
  return (
    <ClientView>
      <InventoryReport />
    </ClientView>
  );
}
