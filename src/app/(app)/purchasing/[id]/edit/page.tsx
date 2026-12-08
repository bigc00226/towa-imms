import type { Metadata } from "next";
import { ClientView, DetailSkeleton } from "@/components/common/client-view";
import { PurchaseOrderEditView } from "@/components/purchasing/purchase-order-views";

export const metadata: Metadata = { title: "発注の変更" };

export default function Page() {
  return (
    <ClientView fallback={<DetailSkeleton />}>
      <PurchaseOrderEditView />
    </ClientView>
  );
}
