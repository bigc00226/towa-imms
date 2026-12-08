import type { Metadata } from "next";
import { ClientView } from "@/components/common/client-view";
import { ReportIndex } from "@/components/reports/report-index";

export const metadata: Metadata = { title: "レポート" };

export default function Page() {
  return (
    <ClientView>
      <ReportIndex />
    </ClientView>
  );
}
