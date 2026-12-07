import type { Metadata } from "next";
import { ClientView, DetailSkeleton } from "@/components/common/client-view";
import { MaterialDetailView } from "@/components/masters/materials/material-views";

export const metadata: Metadata = { title: "材料詳細" };

export default function Page() {
  return (
    <ClientView fallback={<DetailSkeleton />}>
      <MaterialDetailView />
    </ClientView>
  );
}
