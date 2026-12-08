import type { Metadata } from "next";
import { ClientView } from "@/components/common/client-view";
import { SupplierPerformanceView } from "@/components/purchasing/supplier-performance-view";

export const metadata: Metadata = { title: "仕入先管理" };

export default function Page() {
  return (
    <ClientView>
      <SupplierPerformanceView />
    </ClientView>
  );
}
