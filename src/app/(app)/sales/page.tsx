import type { Metadata } from "next";
import { ClientView } from "@/components/common/client-view";
import { SaleList } from "@/components/sales/records/sale-list";

export const metadata: Metadata = { title: "売上管理" };

export default function Page() {
  return (
    <ClientView>
      <SaleList />
    </ClientView>
  );
}
