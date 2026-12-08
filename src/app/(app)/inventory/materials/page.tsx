import type { Metadata } from "next";
import { ClientView } from "@/components/common/client-view";
import { MaterialInventoryView } from "@/components/inventory/material-inventory-view";

export const metadata: Metadata = { title: "材料在庫" };

export default function Page() {
  return (
    <ClientView>
      <MaterialInventoryView />
    </ClientView>
  );
}
