"use client";

import { useMemo } from "react";
import Link from "next/link";
import { ShoppingCart } from "lucide-react";
import { DataTable, type DataTableColumn } from "@/components/common/data-table";
import { ALL, FilterSelect } from "@/components/common/filter-select";
import { Stat, StatGrid } from "@/components/common/stat";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { useUrlFilters } from "@/hooks/use-url-filters";
import { formatDate, formatNumber, formatPercent, formatYen } from "@/lib/formatting";
import { cn } from "@/lib/utils";
import { supplierStats, type SupplierStats } from "@/selectors/masters";
import { supplierPerformance, type SupplierPerformance } from "@/selectors/purchasing";
import { useDb, useToday } from "@/stores/db-store";
import type { Supplier } from "@/types/masters";

interface Row {
  supplier: Supplier;
  stats: SupplierStats;
  perf: SupplierPerformance;
  /** 納期遵守率（入荷を終えた明細がなければ null） */
  onTimeRate: number | null;
}

const EMPTY_STATS: SupplierStats = { materialCount: 0, openAmount: 0, openLines: 0, fiscalPurchases: 0, lastOrderDate: null };
const EMPTY_PERF: SupplierPerformance = { completedLines: 0, onTimeLines: 0, averageLeadDays: null, overdueLines: 0 };
/** これを下回る納期遵守率は注意として色を付ける */
const ON_TIME_WARNING = 0.9;

export function SupplierPerformanceView() {
  const today = useToday();
  const suppliers = useDb((db) => db.suppliers);
  const stats = useDb((db) => supplierStats(db, today));
  const perf = useDb((db) => supplierPerformance(db, today));
  const { values, set, clear, filtered } = useUrlFilters({ active: "true", filter: ALL });

  const rows = useMemo<Row[]>(
    () =>
      suppliers.map((s) => {
        const p = perf.get(s.id) ?? EMPTY_PERF;
        return { supplier: s, stats: stats.get(s.id) ?? EMPTY_STATS, perf: p, onTimeRate: p.completedLines ? p.onTimeLines / p.completedLines : null };
      }),
    [suppliers, stats, perf],
  );

  const data = useMemo(
    () =>
      rows.filter(
        (r) =>
          (values.active === ALL || String(r.supplier.active) === values.active) &&
          (values.filter === ALL ||
            (values.filter === "overdue" && r.perf.overdueLines > 0) ||
            (values.filter === "low" && r.onTimeRate !== null && r.onTimeRate < ON_TIME_WARNING) ||
            (values.filter === "open" && r.stats.openLines > 0)),
      ),
    [rows, values],
  );

  const summary = useMemo(() => {
    const completed = rows.reduce((s, r) => s + r.perf.completedLines, 0);
    const onTime = rows.reduce((s, r) => s + r.perf.onTimeLines, 0);
    return {
      active: rows.filter((r) => r.supplier.active).length,
      onTimeRate: completed ? onTime / completed : null,
      completed,
      overdue: rows.reduce((s, r) => s + r.perf.overdueLines, 0),
      overdueSuppliers: rows.filter((r) => r.perf.overdueLines > 0).length,
      fiscal: rows.reduce((s, r) => s + r.stats.fiscalPurchases, 0),
      open: rows.reduce((s, r) => s + r.stats.openAmount, 0),
    };
  }, [rows]);

  const columns: DataTableColumn<Row>[] = [
    {
      id: "name",
      header: "仕入先",
      cell: (r) => (
        <div className="min-w-0">
          <Link href={`/masters/suppliers/${r.supplier.id}`} className="line-clamp-1 font-medium hover:text-primary hover:underline" onClick={(e) => e.stopPropagation()}>
            {r.supplier.name}
          </Link>
          <p className="num text-xs text-muted-foreground">
            {r.supplier.code}
            {!r.supplier.active && <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-[11px]">取引停止</span>}
          </p>
        </div>
      ),
      sortValue: (r) => r.supplier.code,
      csv: (r) => r.supplier.name,
    },
    {
      id: "onTime",
      header: "納期遵守率",
      align: "right",
      cell: (r) =>
        r.onTimeRate === null ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          <span className={cn("num", r.onTimeRate < ON_TIME_WARNING && "font-medium text-amber-700")}>
            {formatPercent(r.onTimeRate, 0)}
            <span className="ml-1 text-[11px] font-normal text-muted-foreground">
              {r.perf.onTimeLines}/{r.perf.completedLines}
            </span>
          </span>
        ),
      sortValue: (r) => r.onTimeRate ?? -1,
      csvHeader: "納期遵守率（%）",
      csv: (r) => (r.onTimeRate === null ? "" : Math.round(r.onTimeRate * 100)),
    },
    {
      id: "lead",
      header: "リードタイム（実績／標準）",
      align: "right",
      cell: (r) => (
        <span className={cn("num", r.perf.averageLeadDays !== null && r.perf.averageLeadDays > r.supplier.leadTimeDays * 1.4 + 1 && "text-amber-700")}>
          {r.perf.averageLeadDays === null ? "—" : `${formatNumber(r.perf.averageLeadDays, 1)}日`}
          <span className="text-muted-foreground">／{r.supplier.leadTimeDays}日</span>
        </span>
      ),
      sortValue: (r) => r.perf.averageLeadDays ?? -1,
      hideBelow: "lg",
      csvHeader: "平均リードタイム実績（日）",
      csv: (r) => (r.perf.averageLeadDays === null ? "" : Math.round(r.perf.averageLeadDays * 10) / 10),
    },
    {
      id: "open",
      header: "発注残",
      align: "right",
      cell: (r) =>
        r.stats.openLines ? (
          <Link href={`/purchasing/backorders?supplier=${r.supplier.id}`} className="num hover:text-primary hover:underline" onClick={(e) => e.stopPropagation()}>
            {formatYen(r.stats.openAmount)}
            <span className="ml-1 text-[11px] text-muted-foreground">{r.stats.openLines}行</span>
          </Link>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
      sortValue: (r) => r.stats.openAmount,
      csvHeader: "発注残（税抜）",
    },
    {
      id: "overdue",
      header: "納入遅れ",
      align: "right",
      cell: (r) => (r.perf.overdueLines ? <span className="num font-medium text-red-700">{r.perf.overdueLines}行</span> : <span className="text-muted-foreground">—</span>),
      sortValue: (r) => r.perf.overdueLines,
      csvHeader: "納入遅れ（行）",
    },
    { id: "fiscal", header: "今期の仕入額", align: "right", cell: (r) => formatYen(r.stats.fiscalPurchases), sortValue: (r) => r.stats.fiscalPurchases, hideBelow: "md", csvHeader: "今期の仕入額（税抜）" },
    { id: "last", header: "最終発注日", cell: (r) => <span className="num">{r.stats.lastOrderDate ? formatDate(r.stats.lastOrderDate) : "—"}</span>, sortValue: (r) => r.stats.lastOrderDate, hideBelow: "xl" },
    {
      id: "action",
      header: "操作",
      headerClassName: "text-right",
      className: "w-24 text-right",
      cell: (r) =>
        r.supplier.active ? (
          <Button asChild size="xs" variant="outline">
            <Link href={`/purchasing/new?supplier=${r.supplier.id}`} onClick={(e) => e.stopPropagation()} aria-label={`${r.supplier.name}に発注する`}>
              <ShoppingCart className="size-3.5" />
              発注
            </Link>
          </Button>
        ) : null,
    },
  ];

  return (
    <>
      <PageHeader
        title="仕入先管理"
        description="仕入先ごとの納期の守り具合（直近12か月）と発注残を確かめます。仕入先の登録・変更は仕入先マスタで行います。"
        actions={
          <Button asChild variant="outline" size="sm">
            <Link href="/masters/suppliers">仕入先マスタへ</Link>
          </Button>
        }
      />
      <StatGrid className="mb-4">
        <Stat label="取引中の仕入先" value={`${formatNumber(summary.active)}社`} note={`発注残 ${formatYen(summary.open)}（税抜）`} />
        <Stat
          label="納期遵守率（全体）"
          value={summary.onTimeRate === null ? "—" : formatPercent(summary.onTimeRate, 0)}
          tone={summary.onTimeRate !== null && summary.onTimeRate < ON_TIME_WARNING ? "warning" : "default"}
          note={`直近12か月に入荷を終えた ${formatNumber(summary.completed)}行のうち、予定日までに入荷した割合`}
        />
        <Stat label="納入遅れ" value={`${formatNumber(summary.overdue)}行`} tone={summary.overdue > 0 ? "danger" : "default"} note={`${summary.overdueSuppliers}社`} />
        <Stat label="今期の仕入額" value={formatYen(summary.fiscal)} note="期首から今日までの入荷金額（税抜）" />
      </StatGrid>
      <DataTable
        data={data}
        columns={columns}
        getRowId={(r) => r.supplier.id}
        searchText={(r) => [r.supplier.code, r.supplier.name, r.supplier.kana, r.supplier.shortName].join(" ")}
        searchPlaceholder="仕入先コード・名称・カナ"
        filters={
          <>
            <FilterSelect
              label="取引"
              value={values.active}
              onChange={(v) => set("active", v)}
              options={[
                { value: "true", label: "取引中" },
                { value: "false", label: "取引停止" },
              ]}
            />
            <FilterSelect
              label="絞り込み"
              value={values.filter}
              onChange={(v) => set("filter", v)}
              options={[
                { value: "overdue", label: "納入遅れがある" },
                { value: "low", label: `納期遵守率 ${Math.round(ON_TIME_WARNING * 100)}% 未満` },
                { value: "open", label: "発注残がある" },
              ]}
            />
          </>
        }
        filtered={filtered}
        onClearFilters={clear}
        initialSort={{ id: "overdue", desc: true }}
        rowHref={(r) => `/purchasing?supplier=${r.supplier.id}`}
        rowClassName={(r) => (!r.supplier.active ? "text-muted-foreground" : undefined)}
        empty={{ title: "仕入先が登録されていません", description: "仕入先マスタで仕入先を登録してください。" }}
        csv={{
          fileName: "仕入先別実績",
          extra: [
            { header: "標準リードタイム（日）", value: (r) => r.supplier.leadTimeDays },
            { header: "主な材料の数", value: (r) => r.stats.materialCount },
            { header: "取引", value: (r) => (r.supplier.active ? "取引中" : "取引停止") },
          ],
        }}
      />
      <p className="mt-2 text-xs text-muted-foreground">行を押すと、その仕入先の発注一覧を開きます。</p>
    </>
  );
}
