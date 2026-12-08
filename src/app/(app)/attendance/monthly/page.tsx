import type { Metadata } from "next";
import { ClientView } from "@/components/common/client-view";
import { MonthlyAttendanceView } from "@/components/attendance/monthly-view";

export const metadata: Metadata = { title: "月別勤怠集計" };

export default function Page() {
  return (
    <ClientView>
      <MonthlyAttendanceView />
    </ClientView>
  );
}
