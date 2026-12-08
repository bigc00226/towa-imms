import type { Metadata } from "next";
import { ClientView } from "@/components/common/client-view";
import { InvoiceList } from "@/components/billing/invoice-list";

export const metadata: Metadata = { title: "請求一覧" };

export default function Page() {
  return (
    <ClientView>
      <InvoiceList />
    </ClientView>
  );
}
