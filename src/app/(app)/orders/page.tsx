import type { Metadata } from "next";
import { ClientView } from "@/components/common/client-view";
import { OrderList } from "@/components/sales/orders/order-list";

export const metadata: Metadata = { title: "受注管理" };

export default function Page() {
  return (
    <ClientView>
      <OrderList />
    </ClientView>
  );
}
