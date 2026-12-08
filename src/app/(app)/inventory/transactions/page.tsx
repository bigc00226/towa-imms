import type { Metadata } from "next";
import { ClientView } from "@/components/common/client-view";
import { TransactionsView } from "@/components/inventory/transactions-view";

export const metadata: Metadata = { title: "入出庫履歴" };

export default function Page() {
  return (
    <ClientView>
      <TransactionsView />
    </ClientView>
  );
}
