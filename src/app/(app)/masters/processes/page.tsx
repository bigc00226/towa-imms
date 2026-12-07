import type { Metadata } from "next";
import { ClientView } from "@/components/common/client-view";
import { ProcessMasterPage } from "@/components/masters/simple/processes";

export const metadata: Metadata = { title: "工程マスタ" };

export default function Page() {
  return (
    <ClientView>
      <ProcessMasterPage />
    </ClientView>
  );
}
