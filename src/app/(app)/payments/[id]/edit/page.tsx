import type { Metadata } from "next";
import { ClientView, DetailSkeleton } from "@/components/common/client-view";
import { PaymentEditView } from "@/components/billing/payment-views";

export const metadata: Metadata = { title: "入金の変更" };

export default function Page() {
  return (
    <ClientView fallback={<DetailSkeleton />}>
      <PaymentEditView />
    </ClientView>
  );
}
