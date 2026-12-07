import type { Metadata } from "next";
import { ClientView } from "@/components/common/client-view";
import { EmployeeList } from "@/components/masters/employees/employee-list";

export const metadata: Metadata = { title: "社員マスタ" };

export default function Page() {
  return (
    <ClientView>
      <EmployeeList />
    </ClientView>
  );
}
