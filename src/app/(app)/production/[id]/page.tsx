import type { Metadata } from "next";
import { ClientView, DetailSkeleton } from "@/components/common/client-view";
import { ProductionDetailView } from "@/components/production/production-views";

export const metadata: Metadata = { title: "生産指示詳細" };

export default function Page() {
  return (
    <ClientView fallback={<DetailSkeleton />}>
      <ProductionDetailView />
    </ClientView>
  );
}
