import type { Metadata } from "next";
import { ClientView, DetailSkeleton } from "@/components/common/client-view";
import { CustomerNewView } from "@/components/masters/customers/customer-views";

export const metadata: Metadata = { title: "顧客の新規登録" };

export default function Page() {
  return (
    <ClientView fallback={<DetailSkeleton />}>
      <CustomerNewView />
    </ClientView>
  );
}
