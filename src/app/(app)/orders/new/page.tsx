import type { Metadata } from "next";
import { ClientView, DetailSkeleton } from "@/components/common/client-view";
import { OrderNewView } from "@/components/sales/orders/order-views";

export const metadata: Metadata = { title: "受注の新規登録" };

export default function Page() {
  return (
    <ClientView fallback={<DetailSkeleton />}>
      <OrderNewView />
    </ClientView>
  );
}
