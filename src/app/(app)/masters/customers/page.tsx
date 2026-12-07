import type { Metadata } from "next";
import { ClientView } from "@/components/common/client-view";
import { CustomerList } from "@/components/masters/customers/customer-list";

export const metadata: Metadata = { title: "顧客マスタ" };

export default function Page() {
  return (
    <ClientView>
      <CustomerList />
    </ClientView>
  );
}
