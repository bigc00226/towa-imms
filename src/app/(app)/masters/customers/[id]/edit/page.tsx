import type { Metadata } from "next";
import { ClientView, DetailSkeleton } from "@/components/common/client-view";
import { CustomerEditView } from "@/components/masters/customers/customer-views";

export const metadata: Metadata = { title: "顧客の編集" };

export default function Page() {
  return (
    <ClientView fallback={<DetailSkeleton />}>
      <CustomerEditView />
    </ClientView>
  );
}
