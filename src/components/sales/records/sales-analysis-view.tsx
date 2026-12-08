"use client";

import { useMemo } from "react";
import Link from "next/link";
import { Bar, BarChart, CartesianGrid, Tooltip, XAxis, YAxis, type TooltipContentProps } from "recharts";
import { DataTable, type DataTableColumn } from "@/components/common/data-table";
import { EmptyState } from "@/components/common/empty-state";
import { ALL, FilterSelect } from "@/components/common/filter-select";
import { Stat, StatGrid } from "@/components/common/stat";
import { ChartLegend, niceTicks, VIZ, yenAxisTick } from "@/components/dashboard/charts";
import { ChartPanel, MiniTable } from "@/components/dashboard/panel";
import { PageHeader } from "@/components/layout/page-header";
import { MarginText } from "@/components/sales/sales-parts";
import { ChartContainer, type ChartConfig } from "@/components/ui/chart";
import { Input } from "@/components/ui/input";
import { useUrlFilters } from "@/hooks/use-url-filters";
import { marginRate } from "@/lib/calculations/money";
import { formatNumber, formatPercent, formatYen } from "@/lib/formatting";
import { monthStart } from "@/selectors/masters";
import { monthlySales, salesAnalysis, type SalesAnalysisRow, type SalesGroup } from "@/selectors/shipping-views";
import { useDb, useToday } from "@/stores/db-store";
import { SALES_PERIODS, salesPeriodRange } from "./sale-list";

const GROUPS: { value: SalesGroup; label: string; noun: string }[] = [
  { value: "customer", label: "顧客別", noun: "顧客" },
  { value: "product", label: "製品別", noun: "製品" },
  { value: "category", label: "製品分類別", noun: "分類" },
  { value: "rep", label: "営業担当別", noun: "担当者" },
  { value: "month", label: "月別", noun: "月" },
];

function TooltipBox({ title, children }: { title: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="min-w-40 rounded-md border bg-popover px-2.5 py-2 text-xs shadow-md">
      <p className="mb-1 font-medium text-foreground">{title}</p>
      <div className="space-y-0.5 text-muted-foreground">{children}</div>
    </div>
  );
}

function Swatch({ color }: { color: string }) {
  return <span className="inline-block size-2.5 shrink-0 rounded-[3px]" style={{ background: color }} aria-hidden />;
}

export function SalesAnalysisView() {
  const today = useToday();
  const fiscalStart = useDb((db) => db.settings.fiscalYearStartMonth);
  // 期間の初期値は今期。group の初期値（ALL）は顧客別
  const { values, set, clear, filtered } = useUrlFilters({ period: "fy", from: "", to: "", group: ALL });
  const group = (GROUPS.some((g) => g.value === values.group) ? values.group : "customer") as SalesGroup;
  const meta = GROUPS.find((g) => g.value === group)!;
  const [from, to] = salesPeriodRange(values.period, today, fiscalStart, values.from, values.to);
  const rows = useDb((db) => salesAnalysis(db, from, to, group));
  const monthly = useDb((db) => monthlySales(db, monthStart(today).slice(0, 7), 12));

  // 前年同期（期間を1年前にずらす）
  const shiftYear = (d: string) => (d.startsWith("0000") || d.startsWith("9999") ? d : `${Number(d.slice(0, 4)) - 1}${d.slice(4)}`);
  const prevRows = useDb((db) => salesAnalysis(db, shiftYear(from), shiftYear(to), "month"));

  const totals = useMemo(() => {
    const amount = rows.reduce((s, r) => s + r.amount, 0);
    const cost = rows.reduce((s, r) => s + r.cost, 0);
    return { amount, cost, gross: amount - cost, count: group === "product" || group === "category" ? null : rows.reduce((s, r) => s + r.count, 0) };
  }, [rows, group]);
  const prevAmount = prevRows.reduce((s, r) => s + r.amount, 0);
  const top = rows.filter((r) => r.amount > 0).slice(0, 10);

  const columns: DataTableColumn<SalesAnalysisRow>[] = [
    {
      id: "rank",
      header: "順位",
      cell: (r) => <span className="num text-muted-foreground">{group === "month" ? "" : rows.indexOf(r) + 1}</span>,
      sortValue: (r) => rows.indexOf(r),
      className: "w-14",
      csv: (r) => (group === "month" ? "" : rows.indexOf(r) + 1),
    },
    {
      id: "name",
      header: meta.noun,
      cell: (r) => (
        <div className="min-w-0">
          {r.href ? (
            <Link href={r.href} className="line-clamp-1 font-medium hover:text-primary hover:underline">
              {r.name}
            </Link>
          ) : (
            <p className="line-clamp-1 font-medium">{r.name}</p>
          )}
          {r.sub && <p className="num text-xs text-muted-foreground">{r.sub}</p>}
        </div>
      ),
      sortValue: (r) => (group === "month" ? r.key : r.name),
      csv: (r) => r.name,
    },
    ...(group === "product" ? [{ id: "qty", header: "数量", align: "right" as const, cell: (r: SalesAnalysisRow) => <span className="num">{formatNumber(r.quantity, 3)}</span>, sortValue: (r: SalesAnalysisRow) => r.quantity }] : []),
    { id: "amount", header: "売上（税抜）", align: "right", cell: (r) => <span className="num font-medium">{formatYen(r.amount)}</span>, sortValue: (r) => r.amount, csv: (r) => r.amount },
    {
      id: "share",
      header: "構成比",
      align: "right",
      cell: (r) => (
        <div className="flex items-center justify-end gap-2">
          <span className="hidden h-1.5 w-20 overflow-hidden rounded-full bg-muted sm:block" aria-hidden>
            <span className="block h-full rounded-full" style={{ width: `${totals.amount ? (r.amount / totals.amount) * 100 : 0}%`, background: VIZ.series1 }} />
          </span>
          <span className="num w-12">{formatPercent(totals.amount ? r.amount / totals.amount : 0)}</span>
        </div>
      ),
      sortValue: (r) => r.amount,
      csv: (r) => (totals.amount ? Math.round((r.amount / totals.amount) * 1000) / 10 : 0),
      hideBelow: "md",
    },
    { id: "gross", header: "粗利", align: "right", cell: (r) => <span className="num">{formatYen(r.grossProfit)}</span>, sortValue: (r) => r.grossProfit, hideBelow: "sm" },
    { id: "margin", header: "粗利率", align: "right", cell: (r) => <MarginText rate={marginRate(r.amount, r.cost)} amount={r.amount} />, sortValue: (r) => marginRate(r.amount, r.cost), csv: (r) => Math.round(marginRate(r.amount, r.cost) * 1000) / 10 },
    { id: "count", header: group === "product" || group === "category" ? "明細数" : "売上件数", align: "right", cell: (r) => <span className="num">{formatNumber(r.count)}</span>, sortValue: (r) => r.count, hideBelow: "lg" },
  ];

  const monthConfig: ChartConfig = { amount: { label: "売上", color: VIZ.series1 }, grossProfit: { label: "粗利", color: VIZ.series2 } };
  const monthTicks = niceTicks(Math.max(1, ...monthly.map((m) => m.amount)));
  const rankConfig: ChartConfig = { amount: { label: "売上", color: VIZ.series1 } };
  const rankTicks = niceTicks(Math.max(1, ...top.map((r) => r.amount)));
  const monthLabel = (m: string) => `${Number(m.slice(5, 7))}月`;

  return (
    <>
      <PageHeader title="売上分析" description="確定した売上を、顧客・製品・分類・営業担当・月ごとに集計します（金額はすべて税抜）。名前を押すと、マスタの詳細へ移ります。" />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <FilterSelect label="期間" value={values.period} onChange={(v) => set("period", v)} options={SALES_PERIODS} allLabel="全期間" />
        {values.period === "custom" && (
          <span className="flex items-center gap-1">
            <Input type="date" aria-label="期間の開始日" value={values.from} max={values.to || undefined} onChange={(e) => set("from", e.target.value)} className="h-8 w-36 text-[13px]" />
            <span className="text-xs text-muted-foreground">〜</span>
            <Input type="date" aria-label="期間の終了日" value={values.to} min={values.from || undefined} onChange={(e) => set("to", e.target.value)} className="h-8 w-36 text-[13px]" />
          </span>
        )}
        <FilterSelect label="集計の単位" value={values.group} onChange={(v) => set("group", v)} options={GROUPS.filter((g) => g.value !== "customer").map((g) => ({ value: g.value, label: g.label }))} allLabel="顧客別" />
        {filtered && (
          <button type="button" onClick={clear} className="text-xs text-primary hover:underline">
            条件をクリア
          </button>
        )}
        <span className="num ml-auto text-xs text-muted-foreground">
          {from.startsWith("0000") ? "全期間" : `${from.replaceAll("-", "/")} 〜 ${to.replaceAll("-", "/")}`}
        </span>
      </div>
      <StatGrid className="mb-4">
        <Stat label="売上（税抜）" value={formatYen(totals.amount)} note={prevAmount > 0 ? `前年同期 ${formatYen(prevAmount)}（${formatPercent(totals.amount / prevAmount, 0)}）` : "前年同期の売上なし"} />
        <Stat label="粗利" value={formatYen(totals.gross)} tone={totals.gross < 0 ? "danger" : "default"} note={`原価 ${formatYen(totals.cost)}`} />
        <Stat label="粗利率" value={formatPercent(marginRate(totals.amount, totals.cost))} note="粗利 ÷ 売上" />
        <Stat label={`${meta.noun}の数`} value={`${formatNumber(rows.length)}`} note={totals.count !== null ? `売上 ${formatNumber(totals.count)}件` : `明細 ${formatNumber(rows.reduce((s, r) => s + r.count, 0))}件`} />
      </StatGrid>
      <div className="mb-4 grid gap-4 xl:grid-cols-2">
        <ChartPanel
          title="月別の売上と粗利"
          description="直近12か月（今月は今日まで）"
          legend={<ChartLegend items={[{ label: "売上", color: VIZ.series1 }, { label: "粗利", color: VIZ.series2 }]} />}
          chart={
            <ChartContainer config={monthConfig} className="aspect-auto h-[240px] w-full">
              <BarChart data={monthly} margin={{ top: 8, right: 4, bottom: 0, left: 0 }} barCategoryGap="22%" barGap={2} accessibilityLayer>
                <CartesianGrid vertical={false} stroke={VIZ.grid} />
                <XAxis dataKey="month" tickLine={false} axisLine={{ stroke: VIZ.axis }} tickMargin={6} interval={0} fontSize={10} tickFormatter={monthLabel} />
                <YAxis tickLine={false} axisLine={false} width={56} fontSize={11} tickFormatter={yenAxisTick} ticks={monthTicks} domain={[0, monthTicks[monthTicks.length - 1]!]} />
                <Tooltip
                  cursor={{ fill: "rgba(37,125,224,0.06)" }}
                  content={(props: TooltipContentProps) => {
                    const p = props.active ? (props.payload?.[0]?.payload as { month: string; amount: number; grossProfit: number } | undefined) : undefined;
                    if (!p) return null;
                    return (
                      <TooltipBox title={`${p.month.replace("-", "年")}月`}>
                        <p className="flex items-center gap-1.5">
                          <Swatch color={VIZ.series1} />
                          売上
                          <span className="num ml-auto font-medium text-foreground">{formatYen(p.amount)}</span>
                        </p>
                        <p className="flex items-center gap-1.5">
                          <Swatch color={VIZ.series2} />
                          粗利
                          <span className="num ml-auto text-foreground">{formatYen(p.grossProfit)}</span>
                        </p>
                        <p className="pl-4">
                          粗利率 <span className="num text-foreground">{formatPercent(marginRate(p.amount, p.amount - p.grossProfit))}</span>
                        </p>
                      </TooltipBox>
                    );
                  }}
                />
                <Bar dataKey="amount" fill={VIZ.series1} maxBarSize={18} radius={[4, 4, 0, 0]} isAnimationActive={false} />
                <Bar dataKey="grossProfit" fill={VIZ.series2} maxBarSize={18} radius={[4, 4, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ChartContainer>
          }
          table={<MiniTable head={["月", "売上", "粗利", "粗利率"]} align={["left", "right", "right", "right"]} rows={monthly.map((m) => [`${m.month.replace("-", "年")}月`, formatYen(m.amount), formatYen(m.grossProfit), formatPercent(marginRate(m.amount, m.amount - m.grossProfit))])} />}
        />
        {group === "month" ? (
          <ChartPanel
            title="選んだ期間の月別売上"
            description={`${rows.length}か月`}
            chart={
              rows.length === 0 ? (
                <EmptyState compact title="この期間の売上はありません" />
              ) : (
                <ChartContainer config={rankConfig} className="aspect-auto h-[240px] w-full">
                  <BarChart data={rows} margin={{ top: 8, right: 4, bottom: 0, left: 0 }} barCategoryGap="28%" accessibilityLayer>
                    <CartesianGrid vertical={false} stroke={VIZ.grid} />
                    <XAxis dataKey="key" tickLine={false} axisLine={{ stroke: VIZ.axis }} tickMargin={6} interval={0} fontSize={10} tickFormatter={monthLabel} />
                    <YAxis tickLine={false} axisLine={false} width={56} fontSize={11} tickFormatter={yenAxisTick} ticks={rankTicks.length > 1 ? niceTicks(Math.max(1, ...rows.map((r) => r.amount))) : rankTicks} />
                    <Tooltip
                      cursor={{ fill: "rgba(37,125,224,0.06)" }}
                      content={(props: TooltipContentProps) => {
                        const p = props.active ? (props.payload?.[0]?.payload as SalesAnalysisRow | undefined) : undefined;
                        if (!p) return null;
                        return (
                          <TooltipBox title={p.name}>
                            <p className="flex gap-2">
                              売上<span className="num ml-auto font-medium text-foreground">{formatYen(p.amount)}</span>
                            </p>
                          </TooltipBox>
                        );
                      }}
                    />
                    <Bar dataKey="amount" fill={VIZ.series1} maxBarSize={24} radius={[4, 4, 0, 0]} isAnimationActive={false} />
                  </BarChart>
                </ChartContainer>
              )
            }
            table={<MiniTable head={["月", "売上"]} align={["left", "right"]} rows={rows.map((r) => [r.name, formatYen(r.amount)])} />}
          />
        ) : (
          <ChartPanel
            title={`${meta.label}の売上 上位${Math.min(10, top.length)}`}
            description="選んだ期間の売上（税抜）の多い順"
            chart={
              top.length === 0 ? (
                <EmptyState compact title="この期間の売上はありません" />
              ) : (
                <ChartContainer config={rankConfig} className="aspect-auto h-[240px] w-full">
                  <BarChart data={top} layout="vertical" margin={{ top: 4, right: 16, bottom: 0, left: 4 }} barCategoryGap="24%" accessibilityLayer>
                    <CartesianGrid horizontal={false} stroke={VIZ.grid} />
                    <XAxis type="number" tickLine={false} axisLine={false} fontSize={11} tickFormatter={yenAxisTick} ticks={rankTicks} domain={[0, rankTicks[rankTicks.length - 1]!]} />
                    <YAxis type="category" dataKey="name" tickLine={false} axisLine={{ stroke: VIZ.axis }} width={140} fontSize={11} interval={0} tickFormatter={(v: string) => (v.length > 11 ? `${v.slice(0, 11)}…` : v)} />
                    <Tooltip
                      cursor={{ fill: "rgba(37,125,224,0.06)" }}
                      content={(props: TooltipContentProps) => {
                        const p = props.active ? (props.payload?.[0]?.payload as SalesAnalysisRow | undefined) : undefined;
                        if (!p) return null;
                        return (
                          <TooltipBox title={p.name}>
                            <p className="flex gap-2">
                              売上<span className="num ml-auto font-medium text-foreground">{formatYen(p.amount)}</span>
                            </p>
                            <p className="flex gap-2">
                              構成比<span className="num ml-auto text-foreground">{formatPercent(totals.amount ? p.amount / totals.amount : 0)}</span>
                            </p>
                            <p className="flex gap-2">
                              粗利率<span className="num ml-auto text-foreground">{formatPercent(marginRate(p.amount, p.cost))}</span>
                            </p>
                          </TooltipBox>
                        );
                      }}
                    />
                    <Bar dataKey="amount" fill={VIZ.series1} maxBarSize={14} radius={[0, 4, 4, 0]} isAnimationActive={false} />
                  </BarChart>
                </ChartContainer>
              )
            }
            table={<MiniTable head={[meta.noun, "売上", "構成比"]} align={["left", "right", "right"]} rows={top.map((r) => [r.name, formatYen(r.amount), formatPercent(totals.amount ? r.amount / totals.amount : 0)])} />}
          />
        )}
      </div>
      <DataTable
        data={rows}
        columns={columns}
        getRowId={(r) => r.key}
        searchText={(r) => `${r.name} ${r.sub}`}
        searchPlaceholder={`${meta.noun}の名前・コード`}
        initialSort={group === "month" ? { id: "name" } : { id: "amount", desc: true }}
        unit={group === "month" ? "か月" : "件"}
        empty={{ title: "この期間の売上はありません", description: "期間を広げるか、出荷の売上を確定してください。" }}
        footer={
          rows.length > 0 ? (
            <div className="flex flex-wrap justify-end gap-x-6 gap-y-1 px-3 py-2 text-xs text-muted-foreground">
              <span>
                売上 <span className="num font-medium text-foreground">{formatYen(totals.amount)}</span>
              </span>
              <span>
                粗利 <span className="num font-medium text-foreground">{formatYen(totals.gross)}</span>（{formatPercent(marginRate(totals.amount, totals.cost))}）
              </span>
            </div>
          ) : undefined
        }
        csv={{ fileName: `売上分析_${meta.label}`, extra: [{ header: "原価", value: (r) => r.cost }, { header: "コード", value: (r) => r.sub }] }}
      />
    </>
  );
}
