import type { Metadata } from "next";
import { ClientView } from "@/components/common/client-view";
import { BackordersView } from "@/components/purchasing/backorders-view";

export const metadata: Metadata = { title: "発注残一覧" };

export default function Page() {
  return (
    <ClientView>
      <BackordersView />
    </ClientView>
  );
}
