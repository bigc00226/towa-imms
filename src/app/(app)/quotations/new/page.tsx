import type { Metadata } from "next";
import { ClientView, DetailSkeleton } from "@/components/common/client-view";
import { QuotationNewView } from "@/components/sales/quotations/quotation-views";

export const metadata: Metadata = { title: "見積の新規登録" };

export default function Page() {
  return (
    <ClientView fallback={<DetailSkeleton />}>
      <QuotationNewView />
    </ClientView>
  );
}
