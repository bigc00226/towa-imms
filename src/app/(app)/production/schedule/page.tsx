import type { Metadata } from "next";
import { ClientView } from "@/components/common/client-view";
import { ScheduleView } from "@/components/production/schedule-view";

export const metadata: Metadata = { title: "生産スケジュール" };

export default function Page() {
  return (
    <ClientView>
      <ScheduleView />
    </ClientView>
  );
}
