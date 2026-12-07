import type { Metadata } from "next";
import { DataGate } from "@/components/common/data-gate";
import { DashboardSkeleton } from "@/components/dashboard/dashboard-skeleton";
import { DashboardView } from "@/components/dashboard/dashboard-view";
import { PageHeader } from "@/components/layout/page-header";

export const metadata: Metadata = { title: "ダッシュボード" };

export default function Page() {
  return (
    <>
      <PageHeader title="ダッシュボード" description="受注・生産・在庫・請求の状況。数値や項目を押すと、該当する一覧や詳細を開きます。" />
      <DataGate fallback={<DashboardSkeleton />}>
        <DashboardView />
      </DataGate>
    </>
  );
}
