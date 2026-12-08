import type { Metadata } from "next";
import { ClientView } from "@/components/common/client-view";
import { SalesAnalysisView } from "@/components/sales/records/sales-analysis-view";

export const metadata: Metadata = { title: "売上分析" };

export default function Page() {
  return (
    <ClientView>
      <SalesAnalysisView />
    </ClientView>
  );
}
