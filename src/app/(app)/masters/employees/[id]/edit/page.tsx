import type { Metadata } from "next";
import { ClientView, DetailSkeleton } from "@/components/common/client-view";
import { EmployeeEditView } from "@/components/masters/employees/employee-views";

export const metadata: Metadata = { title: "社員の編集" };

export default function Page() {
  return (
    <ClientView fallback={<DetailSkeleton />}>
      <EmployeeEditView />
    </ClientView>
  );
}
