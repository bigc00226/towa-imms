import type { Metadata } from "next";
import { ClientView, DetailSkeleton } from "@/components/common/client-view";
import { ProductionNewView } from "@/components/production/production-views";

export const metadata: Metadata = { title: "生産指示の新規登録" };

export default function Page() {
  return (
    <ClientView fallback={<DetailSkeleton />}>
      <ProductionNewView />
    </ClientView>
  );
}
