"use client";

import { useRouter } from "next/navigation";
import { AuditHistory, RecordMeta } from "@/components/common/detail-parts";
import { StatusBadge } from "@/components/common/status-badge";
import { PageHeader } from "@/components/layout/page-header";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useBreadcrumbLabel } from "@/hooks/use-breadcrumb-label";
import { activeStatus } from "@/lib/status";
import type { Audited } from "@/types/common";
import type { MasterCollection } from "@/types/database";
import { MasterActions } from "./master-actions";
import { MASTER_META } from "./master-config";
import { UsagePanel } from "./usage-panel";

export interface DetailTab {
  value: string;
  label: string;
  content: React.ReactNode;
}

/**
 * マスタの詳細画面の共通の枠。
 * 見出し（名前・コード・状態）と操作ボタン、数値の行、タブ（基本情報・関連・変更履歴）を並べる。
 */
export function MasterDetailShell({
  collection,
  item,
  subtitle,
  stats,
  info,
  side,
  tabs = [],
  extraActions,
}: {
  collection: MasterCollection;
  item: Audited & { code: string; name: string; active: boolean };
  subtitle?: React.ReactNode;
  stats?: React.ReactNode;
  /** 基本情報タブの本文 */
  info: React.ReactNode;
  /** 基本情報タブの右側に足すもの */
  side?: React.ReactNode;
  tabs?: DetailTab[];
  /** 削除・編集の前に並べる操作 */
  extraActions?: React.ReactNode;
}) {
  const router = useRouter();
  const meta = MASTER_META[collection];
  useBreadcrumbLabel(item.name);

  return (
    <div className="space-y-4">
      <PageHeader
        className="mb-0"
        title={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {item.name}
            <StatusBadge status={activeStatus(item.active)} />
          </span>
        }
        description={
          <span className="flex flex-wrap gap-x-3">
            <span className="num">
              {meta.noun === "製品" ? "品番" : meta.noun === "社員" ? "社員番号" : "コード"} {item.code}
            </span>
            {subtitle}
          </span>
        }
        actions={
          <>
            {extraActions}
            <MasterActions collection={collection} item={item} editHref={`${meta.href}/${item.id}/edit`} onDeleted={() => router.push(meta.href)} />
          </>
        }
      />
      {stats}
      <Tabs defaultValue="info" className="gap-3">
        <TabsList className="max-w-full justify-start overflow-x-auto">
          <TabsTrigger value="info">基本情報</TabsTrigger>
          {tabs.map((t) => (
            <TabsTrigger key={t.value} value={t.value}>
              {t.label}
            </TabsTrigger>
          ))}
          <TabsTrigger value="history">変更履歴</TabsTrigger>
        </TabsList>
        <TabsContent value="info">
          <div className="grid gap-4 xl:grid-cols-3">
            <section className="rounded-lg border bg-card xl:col-span-2" aria-label="基本情報">
              <div className="p-4">{info}</div>
              <div className="border-t px-4 py-2.5">
                <RecordMeta record={item} />
              </div>
            </section>
            <div className="space-y-4">
              {side}
              <UsagePanel collection={collection} id={item.id} />
            </div>
          </div>
        </TabsContent>
        {tabs.map((t) => (
          <TabsContent key={t.value} value={t.value}>
            {t.content}
          </TabsContent>
        ))}
        <TabsContent value="history">
          <section className="rounded-lg border bg-card" aria-label="変更履歴">
            <AuditHistory entityType={meta.entityType} entityId={item.id} />
          </section>
        </TabsContent>
      </Tabs>
    </div>
  );
}
