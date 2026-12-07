import type { Metadata } from "next";
import { ClientView } from "@/components/common/client-view";
import { DepartmentMasterPage } from "@/components/masters/simple/departments";

export const metadata: Metadata = { title: "部門マスタ" };

export default function Page() {
  return (
    <ClientView>
      <DepartmentMasterPage />
    </ClientView>
  );
}
