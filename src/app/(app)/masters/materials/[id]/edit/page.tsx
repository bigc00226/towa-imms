import type { Metadata } from "next";
import { ClientView, DetailSkeleton } from "@/components/common/client-view";
import { MaterialEditView } from "@/components/masters/materials/material-views";

export const metadata: Metadata = { title: "材料の編集" };

export default function Page() {
  return (
    <ClientView fallback={<DetailSkeleton />}>
      <MaterialEditView />
    </ClientView>
  );
}
