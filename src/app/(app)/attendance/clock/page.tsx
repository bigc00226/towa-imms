import type { Metadata } from "next";
import { ClientView } from "@/components/common/client-view";
import { ClockView } from "@/components/attendance/clock-view";

export const metadata: Metadata = { title: "出退勤登録" };

export default function Page() {
  return (
    <ClientView>
      <ClockView />
    </ClientView>
  );
}
