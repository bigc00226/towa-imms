import type { Metadata } from "next";
import { ClientView } from "@/components/common/client-view";
import { MasterIndex } from "@/components/masters/master-index";

export const metadata: Metadata = { title: "マスタ管理" };

export default function Page() {
  return (
    <ClientView>
      <MasterIndex />
    </ClientView>
  );
}
