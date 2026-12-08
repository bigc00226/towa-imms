"use client";

import { useMemo } from "react";
import { Bar, BarChart, CartesianGrid, Tooltip, XAxis, YAxis, type TooltipContentProps } from "recharts";
import { DataTable, type DataTableColumn } from "@/components/common/data-table";
import { EmptyState } from "@/components/common/empty-state";
import { ALL, FilterSelect } from "@/components/common/filter-select";
import { Stat, StatGrid } from "@/components/common/stat";
import { ChartLegend, niceTicks, VIZ, yenAxisTick } from "@/components/dashboard/charts";
import { ChartPanel, MiniTable } from "@/components/dashboard/panel";
import { Button } from "@/components/ui/button";
import { ChartContainer, type ChartConfig } from "@/components/ui/chart";
import { Input } from "@/components/ui/input";
import { useUrlFilters } from "@/hooks/use-url-filters";
import { isValidISODate } from "@/lib/dates";
import { formatDate, formatDateJa, formatNumber, formatPercent, formatYearMonth, formatYen } from "@/lib/formatting";
import { cn } from "@/lib/utils";
import { inventoryValuation, SLOW_MOVING_DAYS, type InventoryValuationRow } from "@/selectors/report-views";
import { useDb, useToday } from "@/stores/db-store";
import { NameCell, ReportHeader, ReportToolbar, TooltipBox, TooltipRow, TotalsFooter } from "./report-parts";

const TYPE_LABEL = { material: "材料", product: "製品" } as const;
const STATE_FILTERS = [
  { value: "stock", label: "在庫あり" },
  { value: "slow", label: `滞留（${SLOW_MOVING_DAYS}日出庫なし）` },
  { value: "long", label: "在庫日数 60日超" },
];

/** 保管場所で絞り込んだときは、その場所の数量と金額にする */
type ViewRow = InventoryValuationRow & { viewQty: number; viewValue: number };

export function InventoryReport() {
  const today = useToday();
  const dateFilter = useUrlFilters({ asOf: "" });
  const asOf = isValidISODate(dateFilter.values.asOf) && dateFilter.values.asOf <= today ? dateFilter.values.asOf : today;
  const { values, set, clear, filtered } = useUrlFilters({ type: ALL, location: ALL, state: ALL });
  const report = useDb((db) => inventoryValuation(db, asOf));
  const locations = useDb((db) => db.locations);

  const all = useMemo<ViewRow[]>(
    () =>
      report.rows.map((r) => {
        if (values.location === ALL) return { ...r, viewQty: r.quantity, viewValue: r.value };
        const q = r.locations.find((l) => l.locationId === values.location)?.quantity ?? 0;
        return { ...r, viewQty: q, viewValue: Math.round(q * r.unitPrice) };
      }),
    [report.rows, values.location],
  );
  const data = useMemo(
    () =>
      all.filter((r) => {
        if (values.type !== ALL && r.itemType !== values.type) return false;
        if (values.location !== ALL && r.viewQty === 0) return false;
        if (values.state === "stock") return r.viewQty > 0;
        if (values.state === "slow") return r.slow;
        if (values.state === "long") return r.stockDays !== null && r.stockDays > 60;
        return true;
      }),
    [all, values.type, values.location, values.state],
  );

  const totals = useMemo(() => {
    const t = { value: 0, material: 0, product: 0, slow: 0, slowCount: 0, items: 0 };
    for (const r of all) {
      if (values.location !== ALL && r.viewQty === 0) continue;
      t.value += r.viewValue;
      if (r.itemType === "material") t.material += r.viewValue;
      else t.product += r.viewValue;
      if (r.viewQty > 0) t.items += 1;
      if (r.slow && r.viewQty > 0) {
        t.slow += r.viewValue;
        t.slowCount += 1;
      }
    }
    return t;
  }, [all, values.location]);
  const dataValue = data.reduce((s, r) => s + r.viewValue, 0);

  const categories = useMemo(() => {
    const map = new Map<string, { key: string; label: string; value: number; items: number }>();
    for (const r of data) {
      if (r.viewValue === 0) continue;
      const key = `${r.itemType}:${r.category}`;
      const cur = map.get(key) ?? { key, label: `${TYPE_LABEL[r.itemType]}・${r.category}`, value: 0, items: 0 };
      cur.value += r.viewValue;
      cur.items += 1;
      map.set(key, cur);
    }
    return [...map.values()].sort((a, b) => b.value - a.value).slice(0, 10);
  }, [data]);

  const locationName = values.location === ALL ? "" : (locations.find((l) => l.id === values.location)?.name ?? "");
  const condition = `${formatDate(asOf)} 時点${locationName ? `　${locationName}` : ""}${values.type !== ALL ? `　${TYPE_LABEL[values.type as keyof typeof TYPE_LABEL]}` : ""}`;
  const trendTicks = niceTicks(Math.max(1, ...report.trend.map((t) => t.material + t.product)));
  const categoryTicks = niceTicks(Math.max(1, ...categories.map((c) => c.value)));
  const trendConfig: ChartConfig = { material: { label: "材料", color: VIZ.series1 }, product: { label: "製品", color: VIZ.series2 } };

  const columns: DataTableColumn<ViewRow>[] = [
    {
      id: "type",
      header: "区分",
      cell: (r) => <span className={cn("rounded border px-1.5 py-0.5 text-[11px]", r.itemType === "material" ? "border-primary/30 bg-primary/5 text-primary" : "border-border bg-muted text-foreground")}>{TYPE_LABEL[r.itemType]}</span>,
      sortValue: (r) => r.itemType,
      csv: (r) => TYPE_LABEL[r.itemType],
      className: "w-16",
    },
    { id: "item", header: "品目", cell: (r) => <NameCell name={r.name} sub={r.code} href={r.itemType === "material" ? `/masters/materials/${r.itemId}` : `/masters/products/${r.itemId}`} />, sortValue: (r) => r.code, csv: (r) => r.name },
    { id: "category", header: "分類・材質", cell: (r) => <span className="text-muted-foreground">{r.category}</span>, sortValue: (r) => r.category, hideBelow: "lg" },
    { id: "location", header: "保管場所", cell: (r) => <span className="line-clamp-1 text-xs text-muted-foreground">{r.locations.map((l) => l.name).join("、") || "—"}</span>, sortValue: (r) => r.locations[0]?.name ?? "", csv: (r) => r.locations.map((l) => `${l.name}:${l.quantity}`).join(" / "), hideBelow: "xl" },
    { id: "qty", header: "在庫数", align: "right", cell: (r) => <span className={cn(r.viewQty === 0 && "text-muted-foreground")}>{formatNumber(r.viewQty, 3)}<span className="ml-1 text-[11px] text-muted-foreground">{r.unit}</span></span>, sortValue: (r) => r.viewQty, csv: (r) => r.viewQty },
    { id: "price", header: "評価単価", align: "right", cell: (r) => <span className="text-muted-foreground">{formatYen(r.unitPrice)}</span>, sortValue: (r) => r.unitPrice, hideBelow: "md" },
    { id: "value", header: "在庫金額", align: "right", cell: (r) => <span className="font-medium">{r.viewValue ? formatYen(r.viewValue) : "—"}</span>, sortValue: (r) => r.viewValue },
    { id: "share", header: "構成比", align: "right", cell: (r) => <span className="text-muted-foreground">{totals.value ? formatPercent(r.viewValue / totals.value) : "—"}</span>, sortValue: (r) => r.viewValue, csv: (r) => (totals.value ? Math.round((r.viewValue / totals.value) * 1000) / 10 : ""), hideBelow: "lg" },
    { id: "lastOut", header: "最終出庫日", cell: (r) => <span className="num text-muted-foreground">{formatDate(r.lastOutDate)}</span>, sortValue: (r) => r.lastOutDate, csv: (r) => r.lastOutDate ?? "", hideBelow: "md" },
    {
      id: "days",
      header: "在庫日数",
      align: "right",
      cell: (r) =>
        r.slow ? (
          <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-800 ring-1 ring-amber-200">滞留</span>
        ) : r.stockDays === null ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          <span className={cn(r.stockDays > 60 && "text-amber-700")}>{formatNumber(r.stockDays)}日</span>
        ),
      sortValue: (r) => (r.slow ? Number.MAX_SAFE_INTEGER : r.stockDays),
      csv: (r) => (r.slow ? "滞留" : (r.stockDays ?? "")),
    },
  ];

  return (
    <>
      <ReportHeader
        title="在庫評価レポート"
        description={`基準日の在庫を金額で評価します。評価単価は、材料が最終仕入単価、製品が標準原価です。在庫日数は在庫数 ÷ 直近${SLOW_MOVING_DAYS}日の1日あたり出庫数で、${SLOW_MOVING_DAYS}日間出庫のない在庫を「滞留」とします。`}
        condition={condition}
      />
      <ReportToolbar condition={condition}>
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          基準日
          <Input type="date" aria-label="基準日" value={asOf} max={today} onChange={(e) => dateFilter.set("asOf", e.target.value === today ? "" : e.target.value)} className="h-8 w-36 text-[13px]" />
        </span>
        {asOf !== today && (
          <Button variant="outline" size="sm" onClick={() => dateFilter.set("asOf", "")}>
            今日
          </Button>
        )}
        <FilterSelect label="区分" value={values.type} onChange={(v) => set("type", v)} options={[{ value: "material", label: "材料" }, { value: "product", label: "製品" }]} />
        <FilterSelect label="保管場所" value={values.location} onChange={(v) => set("location", v)} options={locations.map((l) => ({ value: l.id, label: l.name }))} />
        <FilterSelect label="状態" value={values.state} onChange={(v) => set("state", v)} options={STATE_FILTERS} />
        {filtered && (
          <button type="button" onClick={clear} className="text-xs text-primary hover:underline">
            条件をクリア
          </button>
        )}
      </ReportToolbar>

      <StatGrid className="mb-4">
        <Stat label="在庫金額" value={formatYen(totals.value)} note={`在庫のある品目 ${formatNumber(totals.items)}`} />
        <Stat label="材料" value={formatYen(totals.material)} note={`構成比 ${formatPercent(totals.value ? totals.material / totals.value : null)}`} />
        <Stat label="製品" value={formatYen(totals.product)} note={`構成比 ${formatPercent(totals.value ? totals.product / totals.value : null)}`} />
        <Stat label={`滞留在庫（${SLOW_MOVING_DAYS}日出庫なし）`} value={formatYen(totals.slow)} tone={totals.slowCount > 0 ? "warning" : "default"} note={totals.slowCount > 0 ? `${totals.slowCount}品目・在庫金額の ${formatPercent(totals.value ? totals.slow / totals.value : null)}` : "滞留している在庫はありません"} />
      </StatGrid>

      <div className="mb-4 grid gap-4 xl:grid-cols-2 print:grid-cols-2">
        <ChartPanel
          title="月末の在庫金額"
          description={`直近12か月（${formatYearMonth(report.trend[report.trend.length - 1]!.month)}は基準日時点）。単価は今の評価単価です`}
          legend={<ChartLegend items={[{ label: "材料", color: VIZ.series1 }, { label: "製品", color: VIZ.series2 }]} />}
          chart={
            <ChartContainer config={trendConfig} className="aspect-auto h-[240px] w-full">
              <BarChart data={report.trend} margin={{ top: 8, right: 4, bottom: 0, left: 0 }} barCategoryGap="28%" accessibilityLayer>
                <CartesianGrid vertical={false} stroke={VIZ.grid} />
                <XAxis dataKey="month" tickLine={false} axisLine={{ stroke: VIZ.axis }} tickMargin={6} interval={0} fontSize={10} tickFormatter={(m: string) => `${Number(m.slice(5, 7))}月`} />
                <YAxis tickLine={false} axisLine={false} width={56} fontSize={11} tickFormatter={yenAxisTick} ticks={trendTicks} domain={[0, trendTicks[trendTicks.length - 1]!]} />
                <Tooltip
                  cursor={{ fill: "rgba(37,125,224,0.06)" }}
                  content={(props: TooltipContentProps) => {
                    const p = props.active ? (props.payload?.[0]?.payload as InventoryTrendPoint | undefined) : undefined;
                    if (!p) return null;
                    return (
                      <TooltipBox title={`${formatYearMonth(p.month)}末`}>
                        <TooltipRow color={VIZ.series1} label="材料" value={formatYen(p.material)} />
                        <TooltipRow color={VIZ.series2} label="製品" value={formatYen(p.product)} />
                        <TooltipRow label="合計" value={formatYen(p.material + p.product)} strong />
                      </TooltipBox>
                    );
                  }}
                />
                <Bar dataKey="material" stackId="a" fill={VIZ.series1} stroke={VIZ.surface} strokeWidth={2} maxBarSize={24} isAnimationActive={false} />
                <Bar dataKey="product" stackId="a" fill={VIZ.series2} stroke={VIZ.surface} strokeWidth={2} maxBarSize={24} radius={[4, 4, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ChartContainer>
          }
          table={<MiniTable head={["月末", "材料", "製品", "合計"]} align={["left", "right", "right", "right"]} rows={report.trend.map((t) => [formatYearMonth(t.month), formatYen(t.material), formatYen(t.product), formatYen(t.material + t.product)])} />}
        />
        <ChartPanel
          title={`分類・材質別の在庫金額 上位${Math.min(10, categories.length)}`}
          description="製品は製品分類、材料は材質ごと（絞り込みの条件を反映）"
          chart={
            categories.length === 0 ? (
              <EmptyState compact title="条件に合う在庫はありません" />
            ) : (
              <ChartContainer config={{ value: { label: "在庫金額", color: VIZ.series1 } }} className="aspect-auto h-[240px] w-full">
                <BarChart data={categories} layout="vertical" margin={{ top: 4, right: 16, bottom: 0, left: 4 }} barCategoryGap="24%" accessibilityLayer>
                  <CartesianGrid horizontal={false} stroke={VIZ.grid} />
                  <XAxis type="number" tickLine={false} axisLine={false} fontSize={11} tickFormatter={yenAxisTick} ticks={categoryTicks} domain={[0, categoryTicks[categoryTicks.length - 1]!]} />
                  <YAxis type="category" dataKey="label" tickLine={false} axisLine={{ stroke: VIZ.axis }} width={130} fontSize={11} interval={0} tickFormatter={(v: string) => (v.length > 12 ? `${v.slice(0, 12)}…` : v)} />
                  <Tooltip
                    cursor={{ fill: "rgba(37,125,224,0.06)" }}
                    content={(props: TooltipContentProps) => {
                      const p = props.active ? (props.payload?.[0]?.payload as (typeof categories)[number] | undefined) : undefined;
                      if (!p) return null;
                      return (
                        <TooltipBox title={p.label}>
                          <TooltipRow color={VIZ.series1} label="在庫金額" value={formatYen(p.value)} strong />
                          <TooltipRow label="品目数" value={formatNumber(p.items)} />
                        </TooltipBox>
                      );
                    }}
                  />
                  <Bar dataKey="value" fill={VIZ.series1} maxBarSize={14} radius={[0, 4, 4, 0]} isAnimationActive={false} />
                </BarChart>
              </ChartContainer>
            )
          }
          table={<MiniTable head={["分類・材質", "品目数", "在庫金額"]} align={["left", "right", "right"]} rows={categories.map((c) => [c.label, formatNumber(c.items), formatYen(c.value)])} />}
        />
      </div>

      <DataTable
        data={data}
        columns={columns}
        getRowId={(r) => r.key}
        searchText={(r) => `${r.name} ${r.code} ${r.category}`}
        searchPlaceholder="品名・コード・分類"
        initialSort={{ id: "value", desc: true }}
        pageSize={100}
        unit="品目"
        empty={{ title: "品目がありません", description: "材料マスタ・製品マスタを登録してください。" }}
        footer={<TotalsFooter items={[{ label: "表示中の在庫金額", value: formatYen(dataValue) }, { label: "全体に占める割合", value: formatPercent(totals.value ? dataValue / totals.value : null) }]} />}
        csv={{ fileName: `在庫評価_${asOf.replaceAll("-", "")}`, extra: [{ header: "コード", value: (r) => r.code }, { header: "単位", value: (r) => r.unit }, { header: `直近${SLOW_MOVING_DAYS}日の出庫数`, value: (r) => r.outQty90 }] }}
      />
      <p className="mt-2 text-xs text-muted-foreground">基準日 {formatDateJa(asOf)} の終わりまでの入出庫から在庫数を求めています。</p>
    </>
  );
}

type InventoryTrendPoint = { month: string; material: number; product: number };
