import type { Metadata } from "next";
import { ClientView, DetailSkeleton } from "@/components/common/client-view";
import { ProductEditView } from "@/components/masters/products/product-views";

export const metadata: Metadata = { title: "製品の編集" };

export default function Page() {
  return (
    <ClientView fallback={<DetailSkeleton />}>
      <ProductEditView />
    </ClientView>
  );
}
