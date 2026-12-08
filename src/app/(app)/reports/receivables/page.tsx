import type { Metadata } from "next";
import { ClientView } from "@/components/common/client-view";
import { ReceivablesReport } from "@/components/reports/receivables-report";

export const metadata: Metadata = { title: "売掛金残高レポート" };

export default function Page() {
  return (
    <ClientView>
      <ReceivablesReport />
    </ClientView>
  );
}
