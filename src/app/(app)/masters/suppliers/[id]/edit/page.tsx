import type { Metadata } from "next";
import { ClientView, DetailSkeleton } from "@/components/common/client-view";
import { SupplierEditView } from "@/components/masters/suppliers/supplier-views";

export const metadata: Metadata = { title: "仕入先の編集" };

export default function Page() {
  return (
    <ClientView fallback={<DetailSkeleton />}>
      <SupplierEditView />
    </ClientView>
  );
}
