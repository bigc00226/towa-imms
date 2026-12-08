import type { Metadata } from "next";
import { ClientView } from "@/components/common/client-view";
import { ProductionList } from "@/components/production/production-list";

export const metadata: Metadata = { title: "生産指示" };

export default function Page() {
  return (
    <ClientView>
      <ProductionList />
    </ClientView>
  );
}
