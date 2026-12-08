"use client";

import Link from "next/link";
import { FileQuestion, History } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatDateTime } from "@/lib/formatting";
import { cn } from "@/lib/utils";
import { useDb } from "@/stores/db-store";
import type { Audited, ID } from "@/types/common";
import type { AuditLog, EntityType } from "@/types/transactions";
import { EmptyState } from "./empty-state";

/** 項目名と値の一覧（詳細画面の基本情報） */
export function DescriptionList({ items, columns = 2, className }: { items: { label: string; value: React.ReactNode; wide?: boolean }[]; columns?: 1 | 2 | 3; className?: string }) {
  const grid = { 1: "", 2: "sm:grid-cols-2", 3: "sm:grid-cols-2 lg:grid-cols-3" }[columns];
  return (
    <dl className={cn("grid gap-x-6 gap-y-3 text-sm", grid, className)}>
      {items.map((item) => (
        <div key={item.label} className={cn("min-w-0", item.wide && "sm:col-span-full")}>
          <dt className="text-xs text-muted-foreground">{item.label}</dt>
          <dd className="mt-0.5 break-words text-foreground">{item.value === "" || item.value === null || item.value === undefined ? <span className="text-muted-foreground">—</span> : item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** 詳細画面で、URL の ID に当たるデータがないとき */
export function RecordNotFound({ listHref, listLabel, noun }: { listHref: string; listLabel: string; noun: string }) {
  return (
    <div className="rounded-lg border bg-card">
      <EmptyState
        icon={FileQuestion}
        title="該当するデータが見つかりません"
        description={`${noun}が削除されたか、URL が正しくない可能性があります。`}
        action={
          <Button asChild variant="outline" size="sm">
            <Link href={listHref}>{listLabel}へ戻る</Link>
          </Button>
        }
      />
    </div>
  );
}

/** 登録日時・更新日時と、その操作者 */
export function RecordMeta({ record, className }: { record: Audited; className?: string }) {
  const employees = useDb((db) => db.employees);
  const nameOf = (id: ID | null) => (id ? (employees.find((e) => e.id === id)?.name ?? "—") : "システム");
  return (
    <dl className={cn("flex flex-wrap gap-x-6 gap-y-1 text-xs text-muted-foreground", className)}>
      <div className="flex min-w-0 gap-2">
        <dt className="shrink-0">登録</dt>
        <dd className="num">
          {formatDateTime(record.createdAt)}（{nameOf(record.createdBy)}）
        </dd>
      </div>
      <div className="flex min-w-0 gap-2">
        <dt className="shrink-0">更新</dt>
        <dd className="num">
          {formatDateTime(record.updatedAt)}（{nameOf(record.updatedBy)}）
        </dd>
      </div>
    </dl>
  );
}

const EMPTY_LOGS: AuditLog[] = [];

/** 変更履歴（操作ログのうち、このデータに関するもの。新しい順） */
export function AuditHistory({ entityType, entityId, limit = 50 }: { entityType: EntityType; entityId: ID; limit?: number }) {
  const logs = useDb((db) => db.auditLogs);
  const employees = useDb((db) => db.employees);
  const items = logs.length === 0 ? EMPTY_LOGS : logs.filter((l) => l.entityType === entityType && l.entityId === entityId).slice(-limit).reverse();
  if (items.length === 0) {
    return <EmptyState compact icon={History} title="変更履歴はありません" description="登録・更新・状態の変更をすると、ここに記録されます。" />;
  }
  return (
    <ol className="divide-y">
      {items.map((log) => (
        <li key={log.id} className="px-4 py-3 text-sm">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
            <span className="num text-xs text-muted-foreground">{formatDateTime(log.at)}</span>
            <span className="font-medium">{log.action}</span>
            <span className="text-xs text-muted-foreground">{log.userId ? (employees.find((e) => e.id === log.userId)?.name ?? "—") : "システム"}</span>
          </div>
          <p className="mt-0.5 text-[13px] text-muted-foreground">{log.summary}</p>
          {log.changes.length > 0 && (
            <div className="mt-2 overflow-x-auto rounded-md border">
              <table className="w-full text-xs">
                <thead className="bg-muted/60 text-muted-foreground">
                  <tr>
                    <th scope="col" className="w-32 px-2.5 py-1 text-left font-medium">
                      項目
                    </th>
                    <th scope="col" className="px-2.5 py-1 text-left font-medium">
                      変更前
                    </th>
                    <th scope="col" className="px-2.5 py-1 text-left font-medium">
                      変更後
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {log.changes.map((c, i) => (
                    <tr key={i}>
                      <td className="px-2.5 py-1 text-muted-foreground">{c.label}</td>
                      <td className="px-2.5 py-1 break-all text-muted-foreground line-through decoration-muted-foreground/40">{c.before || "（空欄）"}</td>
                      <td className="px-2.5 py-1 break-all">{c.after || "（空欄）"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </li>
      ))}
    </ol>
  );
}
