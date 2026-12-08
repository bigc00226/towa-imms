import type { Metadata } from "next";
import { ClientView } from "@/components/common/client-view";
import { ProductionReport } from "@/components/reports/production-report";

export const metadata: Metadata = { title: "生産実績レポート" };

export default function Page() {
  return (
    <ClientView>
      <ProductionReport />
    </ClientView>
  );
}
