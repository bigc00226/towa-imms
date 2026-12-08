import type { Metadata } from "next";
import { ClientView, DetailSkeleton } from "@/components/common/client-view";
import { OrderEditView } from "@/components/sales/orders/order-views";

export const metadata: Metadata = { title: "受注の変更" };

export default function Page() {
  return (
    <ClientView fallback={<DetailSkeleton />}>
      <OrderEditView />
    </ClientView>
  );
}
