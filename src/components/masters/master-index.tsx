"use client";

import Link from "next/link";
import { Building2, CalendarClock, ChevronRight, Cog, Layers, Network, Package, Ruler, Truck, Users, Warehouse, type LucideIcon } from "lucide-react";
import { Panel } from "@/components/dashboard/panel";
import { RelatedTable } from "@/components/common/related-table";
import { PageHeader } from "@/components/layout/page-header";
import { formatDateTime, formatNumber } from "@/lib/formatting";
import { useDb } from "@/stores/db-store";
import type { AuditLog } from "@/types/transactions";
import type { MasterCollection } from "@/types/database";
import { MASTER_META, masterOfEntityType, masterRecordHref } from "./master-config";
import { nameById } from "./options";

const ICONS: Record<MasterCollection, LucideIcon> = {
  customers: Building2,
  suppliers: Truck,
  employees: Users,
  departments: Network,
  products: Package,
  materials: Layers,
  processes: Cog,
  units: Ruler,
  locations: Warehouse,
  paymentTerms: CalendarClock,
};

const GROUPS: { title: string; items: MasterCollection[] }[] = [
  { title: "取引先", items: ["customers", "suppliers"] },
  { title: "組織・人", items: ["employees", "departments"] },
  { title: "品目・工程", items: ["products", "materials", "processes"] },
  { title: "基本の区分", items: ["units", "locations", "paymentTerms"] },
];

const UNIT: Record<MasterCollection, string> = {
  customers: "社",
  suppliers: "社",
  employees: "名",
  departments: "部門",
  products: "品目",
  materials: "品目",
  processes: "工程",
  units: "単位",
  locations: "か所",
  paymentTerms: "件",
};

const EMPTY: AuditLog[] = [];

export function MasterIndex() {
  const db = useDb((d) => d);
  const logs = db.auditLogs.length === 0 ? EMPTY : db.auditLogs.filter((l) => masterOfEntityType(l.entityType)).slice(-12).reverse();

  return (
    <>
      <PageHeader title="マスタ管理" description="取引先・社員・品目・工程など、伝票の入力と集計のもとになる情報を管理します。" />
      <div className="grid gap-4 xl:grid-cols-3">
        <div className="space-y-5 xl:col-span-2">
          {GROUPS.map((g) => (
            <section key={g.title} aria-label={g.title}>
              <h2 className="mb-2 text-xs font-semibold tracking-wide text-muted-foreground">{g.title}</h2>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {g.items.map((c) => {
                  const meta = MASTER_META[c];
                  const Icon = ICONS[c];
                  const items = db[c] as readonly { active: boolean }[];
                  const active = items.filter((i) => i.active).length;
                  return (
                    <Link
                      key={c}
                      href={meta.href}
                      className="group flex flex-col gap-2 rounded-lg border bg-card p-4 transition-colors hover:border-primary/40 hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    >
                      <div className="flex items-center gap-2.5">
                        <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
                          <Icon className="size-4" />
                        </span>
                        <span className="font-semibold">{meta.title}</span>
                        <ChevronRight className="ml-auto size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                      </div>
                      <p className="phrase line-clamp-2 text-xs text-muted-foreground">{meta.description}</p>
                      <p className="mt-auto text-sm">
                        <span className="num text-lg font-semibold">{formatNumber(active)}</span>
                        <span className="ml-0.5 text-xs text-muted-foreground">{UNIT[c]}</span>
                        {items.length > active && <span className="ml-2 text-xs text-muted-foreground">（無効 {formatNumber(items.length - active)}）</span>}
                      </p>
                    </Link>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
        <Panel title="最近の変更" description="マスタの登録・更新・削除（新しい順）" className="xl:self-start">
          <RelatedTable
            rows={logs}
            limit={12}
            getKey={(l) => l.id}
            href={(l) => {
              const c = masterOfEntityType(l.entityType);
              // 削除したものは開けないので、マスタの一覧へ
              if (!c) return "/masters";
              const exists = (db[c] as readonly { id: string }[]).some((i) => i.id === l.entityId);
              return exists ? masterRecordHref(c, l.entityId) : MASTER_META[c].href;
            }}
            empty="まだ変更はありません"
            columns={[
              {
                header: "内容",
                cell: (l) => (
                  <div className="min-w-0">
                    <p className="line-clamp-1">
                      <span className="text-muted-foreground">{MASTER_META[masterOfEntityType(l.entityType)!].noun}</span> {l.entityLabel}
                    </p>
                    <p className="line-clamp-1 text-xs text-muted-foreground">{l.summary}</p>
                  </div>
                ),
              },
              {
                header: "日時",
                cell: (l) => (
                  <div className="text-right text-xs">
                    <p className="num">{formatDateTime(l.at)}</p>
                    <p className="text-muted-foreground">{l.userId ? nameById(db.employees, l.userId) : "システム"}</p>
                  </div>
                ),
                align: "right",
              },
            ]}
          />
        </Panel>
      </div>
    </>
  );
}
