import type { Metadata } from "next";
import { ClientView, DetailSkeleton } from "@/components/common/client-view";
import { SupplierDetailView } from "@/components/masters/suppliers/supplier-views";

export const metadata: Metadata = { title: "仕入先詳細" };

export default function Page() {
  return (
    <ClientView fallback={<DetailSkeleton />}>
      <SupplierDetailView />
    </ClientView>
  );
}
