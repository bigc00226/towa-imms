import type { Metadata } from "next";
import { ClientView, DetailSkeleton } from "@/components/common/client-view";
import { ProductDetailView } from "@/components/masters/products/product-views";

export const metadata: Metadata = { title: "製品詳細" };

export default function Page() {
  return (
    <ClientView fallback={<DetailSkeleton />}>
      <ProductDetailView />
    </ClientView>
  );
}
