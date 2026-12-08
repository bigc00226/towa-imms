import type { Metadata } from "next";
import { ClientView, DetailSkeleton } from "@/components/common/client-view";
import { PurchaseOrderNewView } from "@/components/purchasing/purchase-order-views";

export const metadata: Metadata = { title: "発注の新規登録" };

export default function Page() {
  return (
    <ClientView fallback={<DetailSkeleton />}>
      <PurchaseOrderNewView />
    </ClientView>
  );
}
