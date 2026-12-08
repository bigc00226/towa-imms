import type { Metadata } from "next";
import { ClientView, DetailSkeleton } from "@/components/common/client-view";
import { QuotationDetailView } from "@/components/sales/quotations/quotation-views";

export const metadata: Metadata = { title: "見積詳細" };

export default function Page() {
  return (
    <ClientView fallback={<DetailSkeleton />}>
      <QuotationDetailView />
    </ClientView>
  );
}
