import type { Metadata } from "next";
import { ClientView, DetailSkeleton } from "@/components/common/client-view";
import { SupplierNewView } from "@/components/masters/suppliers/supplier-views";

export const metadata: Metadata = { title: "仕入先の新規登録" };

export default function Page() {
  return (
    <ClientView fallback={<DetailSkeleton />}>
      <SupplierNewView />
    </ClientView>
  );
}
