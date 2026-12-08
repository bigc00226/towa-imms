import type { Metadata } from "next";
import { ClientView } from "@/components/common/client-view";
import { DailyAttendanceView } from "@/components/attendance/daily-view";

export const metadata: Metadata = { title: "日別勤怠" };

export default function Page() {
  return (
    <ClientView>
      <DailyAttendanceView />
    </ClientView>
  );
}
