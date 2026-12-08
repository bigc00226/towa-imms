import type { Metadata } from "next";
import { ClientView } from "@/components/common/client-view";
import { StocktakingView } from "@/components/inventory/stocktaking-view";

export const metadata: Metadata = { title: "棚卸" };

export default function Page() {
  return (
    <ClientView>
      <StocktakingView />
    </ClientView>
  );
}
