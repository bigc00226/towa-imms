import type { Metadata } from "next";
import { ClientView } from "@/components/common/client-view";
import { LocationMasterPage } from "@/components/masters/simple/locations";

export const metadata: Metadata = { title: "保管場所マスタ" };

export default function Page() {
  return (
    <ClientView>
      <LocationMasterPage />
    </ClientView>
  );
}
