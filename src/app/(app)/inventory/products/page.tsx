import type { Metadata } from "next";
import { ClientView } from "@/components/common/client-view";
import { ProductInventoryView } from "@/components/inventory/product-inventory-view";

export const metadata: Metadata = { title: "製品在庫" };

export default function Page() {
  return (
    <ClientView>
      <ProductInventoryView />
    </ClientView>
  );
}
