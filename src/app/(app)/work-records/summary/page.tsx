import type { Metadata } from "next";
import { ClientView } from "@/components/common/client-view";
import { WorkSummaryView } from "@/components/work/work-summary-view";

export const metadata: Metadata = { title: "工数集計" };

export default function Page() {
  return (
    <ClientView>
      <WorkSummaryView />
    </ClientView>
  );
}
