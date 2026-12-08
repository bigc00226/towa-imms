import type { Metadata } from "next";
import { ClientView } from "@/components/common/client-view";
import { QuotationList } from "@/components/sales/quotations/quotation-list";

export const metadata: Metadata = { title: "見積管理" };

export default function Page() {
  return (
    <ClientView>
      <QuotationList />
    </ClientView>
  );
}
