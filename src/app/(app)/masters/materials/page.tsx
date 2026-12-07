import type { Metadata } from "next";
import { ClientView } from "@/components/common/client-view";
import { MaterialList } from "@/components/masters/materials/material-list";

export const metadata: Metadata = { title: "材料マスタ" };

export default function Page() {
  return (
    <ClientView>
      <MaterialList />
    </ClientView>
  );
}
