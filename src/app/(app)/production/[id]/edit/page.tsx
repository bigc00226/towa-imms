import type { Metadata } from "next";
import { ClientView, DetailSkeleton } from "@/components/common/client-view";
import { ProductionEditView } from "@/components/production/production-views";

export const metadata: Metadata = { title: "生産指示の変更" };

export default function Page() {
  return (
    <ClientView fallback={<DetailSkeleton />}>
      <ProductionEditView />
    </ClientView>
  );
}
