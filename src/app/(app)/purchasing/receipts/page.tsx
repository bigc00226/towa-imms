import type { Metadata } from "next";
import { ClientView } from "@/components/common/client-view";
import { ReceiptsView } from "@/components/purchasing/receipts-view";

export const metadata: Metadata = { title: "入荷登録" };

export default function Page() {
  return (
    <ClientView>
      <ReceiptsView />
    </ClientView>
  );
}
