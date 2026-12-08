import type { Metadata } from "next";
import { ClientView } from "@/components/common/client-view";
import { SettingsView } from "@/components/settings/settings-view";

export const metadata: Metadata = { title: "システム設定" };

export default function Page() {
  return (
    <ClientView>
      <SettingsView />
    </ClientView>
  );
}
