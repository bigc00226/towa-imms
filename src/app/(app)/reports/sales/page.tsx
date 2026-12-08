import type { Metadata } from "next";
import { ClientView } from "@/components/common/client-view";
import { SalesReport } from "@/components/reports/sales-report";

export const metadata: Metadata = { title: "売上レポート" };

export default function Page() {
  return (
    <ClientView>
      <SalesReport />
    </ClientView>
  );
}
