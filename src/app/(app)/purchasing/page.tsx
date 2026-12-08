import type { Metadata } from "next";
import { ClientView } from "@/components/common/client-view";
import { PurchaseOrderList } from "@/components/purchasing/purchase-order-list";

export const metadata: Metadata = { title: "発注管理" };

export default function Page() {
  return (
    <ClientView>
      <PurchaseOrderList />
    </ClientView>
  );
}
