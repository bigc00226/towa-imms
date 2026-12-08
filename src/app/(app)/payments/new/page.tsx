import type { Metadata } from "next";
import { ClientView, DetailSkeleton } from "@/components/common/client-view";
import { PaymentNewView } from "@/components/billing/payment-views";

export const metadata: Metadata = { title: "入金登録" };

export default function Page() {
  return (
    <ClientView fallback={<DetailSkeleton />}>
      <PaymentNewView />
    </ClientView>
  );
}
