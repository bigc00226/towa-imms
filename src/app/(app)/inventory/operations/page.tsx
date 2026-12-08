import type { Metadata } from "next";
import { ClientView } from "@/components/common/client-view";
import { InventoryOperationsView } from "@/components/inventory/operations-view";

export const metadata: Metadata = { title: "在庫処理" };

export default function Page() {
  return (
    <ClientView>
      <InventoryOperationsView />
    </ClientView>
  );
}
