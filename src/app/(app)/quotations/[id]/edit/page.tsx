import type { Metadata } from "next";
import { ClientView, DetailSkeleton } from "@/components/common/client-view";
import { QuotationEditView } from "@/components/sales/quotations/quotation-views";

export const metadata: Metadata = { title: "見積の編集" };

export default function Page() {
  return (
    <ClientView fallback={<DetailSkeleton />}>
      <QuotationEditView />
    </ClientView>
  );
}
