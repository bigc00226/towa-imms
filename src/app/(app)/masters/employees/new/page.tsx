import type { Metadata } from "next";
import { ClientView, DetailSkeleton } from "@/components/common/client-view";
import { EmployeeNewView } from "@/components/masters/employees/employee-views";

export const metadata: Metadata = { title: "社員の新規登録" };

export default function Page() {
  return (
    <ClientView fallback={<DetailSkeleton />}>
      <EmployeeNewView />
    </ClientView>
  );
}
