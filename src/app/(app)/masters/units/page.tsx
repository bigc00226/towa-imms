import type { Metadata } from "next";
import { ClientView } from "@/components/common/client-view";
import { UnitMasterPage } from "@/components/masters/simple/units";

export const metadata: Metadata = { title: "単位マスタ" };

export default function Page() {
  return (
    <ClientView>
      <UnitMasterPage />
    </ClientView>
  );
}
