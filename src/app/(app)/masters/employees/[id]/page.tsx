import type { Metadata } from "next";
import { ClientView, DetailSkeleton } from "@/components/common/client-view";
import { EmployeeDetailView } from "@/components/masters/employees/employee-views";

export const metadata: Metadata = { title: "社員詳細" };

export default function Page() {
  return (
    <ClientView fallback={<DetailSkeleton />}>
      <EmployeeDetailView />
    </ClientView>
  );
}
