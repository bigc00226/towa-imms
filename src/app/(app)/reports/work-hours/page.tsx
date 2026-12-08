import type { Metadata } from "next";
import { ClientView } from "@/components/common/client-view";
import { WorkHoursReport } from "@/components/reports/work-hours-report";

export const metadata: Metadata = { title: "工数分析レポート" };

export default function Page() {
  return (
    <ClientView>
      <WorkHoursReport />
    </ClientView>
  );
}
