import type { Metadata } from "next";
import { ClientView, DetailSkeleton } from "@/components/common/client-view";
import { MaterialNewView } from "@/components/masters/materials/material-views";

export const metadata: Metadata = { title: "材料の新規登録" };

export default function Page() {
  return (
    <ClientView fallback={<DetailSkeleton />}>
      <MaterialNewView />
    </ClientView>
  );
}
