import type { Metadata } from "next";
import { ClientView } from "@/components/common/client-view";
import { WorkEntryView } from "@/components/work/work-entry-view";

export const metadata: Metadata = { title: "作業実績入力" };

export default function Page() {
  return (
    <ClientView>
      <WorkEntryView />
    </ClientView>
  );
}
