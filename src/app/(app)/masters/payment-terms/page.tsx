import type { Metadata } from "next";
import { ClientView } from "@/components/common/client-view";
import { PaymentTermMasterPage } from "@/components/masters/simple/payment-terms";

export const metadata: Metadata = { title: "支払条件マスタ" };

export default function Page() {
  return (
    <ClientView>
      <PaymentTermMasterPage />
    </ClientView>
  );
}
