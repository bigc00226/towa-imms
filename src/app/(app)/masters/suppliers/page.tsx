import type { Metadata } from "next";
import { ClientView } from "@/components/common/client-view";
import { SupplierList } from "@/components/masters/suppliers/supplier-list";

export const metadata: Metadata = { title: "仕入先マスタ" };

export default function Page() {
  return (
    <ClientView>
      <SupplierList />
    </ClientView>
  );
}
