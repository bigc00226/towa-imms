import type { Metadata } from "next";
import { ClientView, DetailSkeleton } from "@/components/common/client-view";
import { InvoiceCreateView } from "@/components/billing/invoice-create";

export const metadata: Metadata = { title: "請求書作成" };

export default function Page() {
  return (
    <ClientView fallback={<DetailSkeleton />}>
      <InvoiceCreateView />
    </ClientView>
  );
}
