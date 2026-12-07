import type { Metadata } from "next";
import { ClientView, DetailSkeleton } from "@/components/common/client-view";
import { CustomerDetailView } from "@/components/masters/customers/customer-views";

export const metadata: Metadata = { title: "顧客詳細" };

export default function Page() {
  return (
    <ClientView fallback={<DetailSkeleton />}>
      <CustomerDetailView />
    </ClientView>
  );
}
