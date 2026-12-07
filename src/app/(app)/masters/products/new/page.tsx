import type { Metadata } from "next";
import { ClientView, DetailSkeleton } from "@/components/common/client-view";
import { ProductNewView } from "@/components/masters/products/product-views";

export const metadata: Metadata = { title: "製品の新規登録" };

export default function Page() {
  return (
    <ClientView fallback={<DetailSkeleton />}>
      <ProductNewView />
    </ClientView>
  );
}
