import type { Metadata } from "next";
import { ClientView } from "@/components/common/client-view";
import { ProcessProgressView } from "@/components/production/process-progress-view";

export const metadata: Metadata = { title: "工程進捗" };

export default function Page() {
  return (
    <ClientView>
      <ProcessProgressView />
    </ClientView>
  );
}
