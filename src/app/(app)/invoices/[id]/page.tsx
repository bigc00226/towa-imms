import type { Metadata } from "next";
import { ClientView, DetailSkeleton } from "@/components/common/client-view";
import { InvoiceDetailView } from "@/components/billing/invoice-views";

export const metadata: Metadata = { title: "請求詳細" };

export default function Page() {
  return (
    <ClientView fallback={<DetailSkeleton />}>
      <InvoiceDetailView />
    </ClientView>
  );
}
