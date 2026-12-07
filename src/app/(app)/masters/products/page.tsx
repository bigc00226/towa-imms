import type { Metadata } from "next";
import { ClientView } from "@/components/common/client-view";
import { ProductList } from "@/components/masters/products/product-list";

export const metadata: Metadata = { title: "製品マスタ" };

export default function Page() {
  return (
    <ClientView>
      <ProductList />
    </ClientView>
  );
}
