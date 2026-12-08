import type { Metadata } from "next";
import { ClientView } from "@/components/common/client-view";
import { PaymentList } from "@/components/billing/payment-list";

export const metadata: Metadata = { title: "入金一覧" };

export default function Page() {
  return (
    <ClientView>
      <PaymentList />
    </ClientView>
  );
}
