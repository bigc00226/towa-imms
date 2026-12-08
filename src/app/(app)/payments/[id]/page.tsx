import type { Metadata } from "next";
import { ClientView, DetailSkeleton } from "@/components/common/client-view";
import { PaymentDetailView } from "@/components/billing/payment-views";

export const metadata: Metadata = { title: "入金詳細" };

export default function Page() {
  return (
    <ClientView fallback={<DetailSkeleton />}>
      <PaymentDetailView />
    </ClientView>
  );
}
