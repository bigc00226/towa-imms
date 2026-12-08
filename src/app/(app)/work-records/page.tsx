import type { Metadata } from "next";
import { ClientView } from "@/components/common/client-view";
import { WorkRecordList } from "@/components/work/work-record-list";

export const metadata: Metadata = { title: "作業実績一覧" };

export default function Page() {
  return (
    <ClientView>
      <WorkRecordList />
    </ClientView>
  );
}
