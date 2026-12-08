"use client";

import { useMemo } from "react";
import Link from "next/link";
import { BarChart3 } from "lucide-react";
import { Bar, BarChart, CartesianGrid, Cell, Tooltip, XAxis, YAxis, type TooltipContentProps } from "recharts";
import { DataTable, type DataTableColumn } from "@/components/common/data-table";
import { EmptyState } from "@/components/common/empty-state";
import { ALL, FilterSelect } from "@/components/common/filter-select";
import { Stat, StatGrid } from "@/components/common/stat";
import { ChartLegend, niceTicks, VIZ, yenAxisTick } from "@/components/dashboard/charts";
import { ChartPanel, MiniTable } from "@/components/dashboard/panel";
import { MarginText } from "@/components/sales/sales-parts";
import { Button } from "@/components/ui/button";
import { ChartContainer, type ChartConfig } from "@/components/ui/chart";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useUrlFilters } from "@/hooks/use-url-filters";
import { marginRate } from "@/lib/calculations/money";
import { formatDate, formatDateJa, formatNumber, formatPercent, formatYearMonth, formatYen } from "@/lib/formatting";
import { cn } from "@/lib/utils";
import { fiscalYearOf, fiscalYearOptions, ratio, salesReport, type SalesReportCategory, type SalesReportCustomer, type SalesReportMonth } from "@/selectors/report-views";
import { useDb, useToday } from "@/stores/db-store";
import { NameCell, ReportHeader, ReportToolbar, TooltipBox, TooltipRow, TotalsFooter } from "./report-parts";

const monthLabel = (m: string) => `${Number(m.slice(5, 7))}月`;

/** 前年比（前年の値がない・比べられないときは null） */
function yoy(value: number, prev: number | null): number | null {
  return prev === null ? null : ratio(value, prev);
}

/** CSV 用の前年比（%、小数第1位） */
function yoyCsv(value: number, prev: number | null): number | "" {
  const r = yoy(value, prev);
  return r === null ? "" : Math.round(r * 1000) / 10;
}

function YoyText({ value, prev }: { value: number; prev: number | null }) {
  const r = yoy(value, prev);
  if (r === null) return <span className="text-muted-foreground">—</span>;
  return <span className={cn("num", r < 1 && "text-red-700")}>{formatPercent(r)}</span>;
}

function RankBadge({ rank }: { rank: SalesReportCustomer["rank"] }) {
  return (
    <span
      className={cn(
        "inline-flex size-5 items-center justify-center rounded border text-[11px] font-semibold",
        rank === "A" ? "border-primary/50 bg-primary/10 text-primary" : rank === "B" ? "border-border bg-muted text-foreground" : "border-border text-muted-foreground",
      )}
      aria-label={`${rank}ランク`}
    >
      {rank}
    </span>
  );
}

export function SalesReport() {
  const today = useToday();
  const fiscalStart = useDb((db) => db.settings.fiscalYearStartMonth);
  const current = fiscalYearOf(today, fiscalStart);
  const years = useDb((db) => fiscalYearOptions(db, today));
  const filter = useUrlFilters({ year: ALL });
  const tab = useUrlFilters({ tab: "month" });
  const year = years.includes(Number(filter.values.year)) ? Number(filter.values.year) : current;
  const report = useDb((db) => salesReport(db, year, today));
  const { totals, months, customers, categories } = report;
  const thisMonth = today.slice(0, 7);
  const isCurrent = year === current;
  const prevLabel = `${year - 1}年度`;
  const condition = `${year}年度（${formatDate(report.from)}〜${formatDate(report.to)}）${isCurrent ? `　${formatDate(today)}まで` : ""}`;
  const aRank = customers.filter((c) => c.rank === "A");
  const compareNote = (value: number, prev: number | null, noun: string) => {
    if (prev === null) return report.dataFrom ? `前年比なし（記録は${formatDateJa(report.dataFrom)}から）` : "前年比なし";
    if (prev <= 0) return `前年同期の${noun}なし`;
    return `前年同期 ${formatYen(prev)}（前年比 ${formatPercent(value / prev)}）`;
  };

  const chartData = useMemo(() => months.map((m) => ({ ...m, current: m.future ? null : m.amount })), [months]);
  const monthTicks = niceTicks(Math.max(1, ...months.map((m) => Math.max(m.amount, m.prevAmount))));
  const top = customers.slice(0, 10);
  const rankTicks = niceTicks(Math.max(1, ...top.map((c) => c.amount)));
  const monthConfig: ChartConfig = { current: { label: `${year}年度`, color: VIZ.series1 }, prevAmount: { label: prevLabel, color: VIZ.series2 } };

  const monthColumns: DataTableColumn<SalesReportMonth>[] = [
    { id: "month", header: "月", cell: (r) => <span className={cn("font-medium whitespace-nowrap", r.future && "text-muted-foreground")}>{formatYearMonth(r.month)}{r.month === thisMonth && <span className="ml-1 text-[11px] font-normal text-muted-foreground">今日まで</span>}</span>, sortValue: (r) => r.month, csv: (r) => r.month },
    { id: "orders", header: "受注高", align: "right", cell: (r) => (r.future && r.orders === 0 ? "—" : formatYen(r.orders)), sortValue: (r) => r.orders },
    { id: "amount", header: "売上", align: "right", cell: (r) => <span className="font-medium">{r.future ? "—" : formatYen(r.amount)}</span>, sortValue: (r) => r.amount },
    { id: "gross", header: "粗利", align: "right", cell: (r) => (r.future ? "—" : formatYen(r.grossProfit)), sortValue: (r) => r.grossProfit, hideBelow: "sm" },
    { id: "margin", header: "粗利率", align: "right", cell: (r) => <MarginText rate={marginRate(r.amount, r.cost)} amount={r.amount} />, sortValue: (r) => marginRate(r.amount, r.cost), csv: (r) => (r.amount > 0 ? Math.round(marginRate(r.amount, r.cost) * 1000) / 10 : "") },
    { id: "prev", header: "前年同月", align: "right", cell: (r) => <span className="text-muted-foreground">{r.prevAmount ? formatYen(r.prevAmount) : "—"}</span>, sortValue: (r) => r.prevAmount, hideBelow: "md" },
    { id: "yoy", header: "前年比", align: "right", cell: (r) => (r.future ? "—" : <YoyText value={r.amount} prev={r.prevBasis} />), sortValue: (r) => (r.future ? null : yoy(r.amount, r.prevBasis)), csv: (r) => (r.future ? "" : yoyCsv(r.amount, r.prevBasis)), hideBelow: "md" },
    { id: "cum", header: "売上累計", align: "right", cell: (r) => (r.future ? "—" : formatYen(r.cumAmount)), sortValue: (r) => r.cumAmount, hideBelow: "lg" },
    { id: "cumYoy", header: "累計前年比", align: "right", cell: (r) => (r.future ? "—" : <YoyText value={r.cumAmount} prev={r.cumPrevBasis} />), sortValue: (r) => (r.future ? null : yoy(r.cumAmount, r.cumPrevBasis)), csv: (r) => (r.future ? "" : yoyCsv(r.cumAmount, r.cumPrevBasis)), hideBelow: "lg" },
  ];

  const customerColumns: DataTableColumn<SalesReportCustomer>[] = [
    { id: "rankNo", header: "順位", cell: (r) => <span className="num text-muted-foreground">{customers.indexOf(r) + 1}</span>, sortValue: (r) => customers.indexOf(r), className: "w-14" },
    { id: "rank", header: "ランク", align: "center", cell: (r) => <RankBadge rank={r.rank} />, sortValue: (r) => r.rank, className: "w-16" },
    { id: "name", header: "顧客", cell: (r) => <NameCell name={r.name} sub={r.code} href={`/masters/customers/${r.customerId}`} />, sortValue: (r) => r.code, csv: (r) => r.name },
    { id: "amount", header: "売上", align: "right", cell: (r) => <span className="font-medium">{formatYen(r.amount)}</span>, sortValue: (r) => r.amount },
    { id: "share", header: "構成比", align: "right", cell: (r) => formatPercent(r.share), sortValue: (r) => r.share, csv: (r) => Math.round(r.share * 1000) / 10 },
    { id: "cumShare", header: "累積構成比", align: "right", cell: (r) => <span className="text-muted-foreground">{formatPercent(r.cumulativeShare)}</span>, sortValue: (r) => r.cumulativeShare, csv: (r) => Math.round(r.cumulativeShare * 1000) / 10, hideBelow: "md" },
    { id: "gross", header: "粗利", align: "right", cell: (r) => formatYen(r.grossProfit), sortValue: (r) => r.grossProfit, hideBelow: "lg" },
    { id: "margin", header: "粗利率", align: "right", cell: (r) => <MarginText rate={marginRate(r.amount, r.cost)} amount={r.amount} />, sortValue: (r) => marginRate(r.amount, r.cost), csv: (r) => Math.round(marginRate(r.amount, r.cost) * 1000) / 10, hideBelow: "sm" },
    ...(totals.prevAmount === null
      ? []
      : ([
          { id: "prev", header: "前年同期", align: "right", cell: (r) => <span className="text-muted-foreground">{r.prevAmount ? formatYen(r.prevAmount) : "—"}</span>, sortValue: (r) => r.prevAmount, hideBelow: "lg" },
          { id: "yoy", header: "前年比", align: "right", cell: (r) => <YoyText value={r.amount} prev={r.prevAmount} />, sortValue: (r) => yoy(r.amount, r.prevAmount), csv: (r) => yoyCsv(r.amount, r.prevAmount), hideBelow: "md" },
        ] satisfies DataTableColumn<SalesReportCustomer>[])),
  ];

  const categoryColumns: DataTableColumn<SalesReportCategory>[] = [
    { id: "category", header: "製品分類", cell: (r) => <span className="font-medium">{r.category}</span>, sortValue: (r) => r.category },
    { id: "qty", header: "数量", align: "right", cell: (r) => formatNumber(r.quantity, 3), sortValue: (r) => r.quantity, hideBelow: "sm" },
    { id: "amount", header: "売上", align: "right", cell: (r) => <span className="font-medium">{formatYen(r.amount)}</span>, sortValue: (r) => r.amount },
    {
      id: "share",
      header: "構成比",
      align: "right",
      cell: (r) => (
        <div className="flex items-center justify-end gap-2">
          <span className="hidden h-1.5 w-20 overflow-hidden rounded-full bg-muted sm:block" aria-hidden>
            <span className="block h-full rounded-full" style={{ width: `${r.share * 100}%`, background: VIZ.series1 }} />
          </span>
          <span className="num w-12">{formatPercent(r.share)}</span>
        </div>
      ),
      sortValue: (r) => r.share,
      csv: (r) => Math.round(r.share * 1000) / 10,
    },
    { id: "gross", header: "粗利", align: "right", cell: (r) => formatYen(r.grossProfit), sortValue: (r) => r.grossProfit, hideBelow: "md" },
    { id: "margin", header: "粗利率", align: "right", cell: (r) => <MarginText rate={marginRate(r.amount, r.cost)} amount={r.amount} />, sortValue: (r) => marginRate(r.amount, r.cost), csv: (r) => Math.round(marginRate(r.amount, r.cost) * 1000) / 10 },
  ];

  const salesTotals = [
    { label: "売上", value: formatYen(totals.amount) },
    { label: "粗利", value: `${formatYen(totals.grossProfit)}（${formatPercent(marginRate(totals.amount, totals.cost))}）` },
  ];

  return (
    <>
      <ReportHeader
        title="売上レポート"
        description="年度の受注高・売上・粗利を月ごとに集計し、前年と比べます（今月は前年の同じ日までと比べ、前年の記録がそろっていない月は前年比を出しません）。顧客別の ABC 分析（売上の累積構成比 70% までを A、90% までを B）と製品分類別の売上も見られます。金額はすべて税抜です。"
        condition={condition}
        actions={
          <Button asChild variant="outline" size="sm">
            <Link href="/sales/analysis">
              <BarChart3 className="size-3.5" />
              売上分析
            </Link>
          </Button>
        }
      />
      <ReportToolbar condition={condition}>
        <FilterSelect label="年度" value={filter.values.year} onChange={(v) => filter.set("year", v)} options={years.filter((y) => y !== current).map((y) => ({ value: String(y), label: `${y}年度` }))} allLabel={`${current}年度（今期）`} />
        {filter.filtered && (
          <button type="button" onClick={filter.clear} className="text-xs text-primary hover:underline">
            今期に戻す
          </button>
        )}
      </ReportToolbar>

      <StatGrid className="mb-4">
        <Stat
          label={isCurrent ? "今期の売上（今日まで）" : "年度の売上"}
          value={formatYen(totals.amount)}
          note={compareNote(totals.amount, totals.prevAmount, "売上")}
        />
        <Stat label="粗利" value={formatYen(totals.grossProfit)} tone={totals.grossProfit < 0 ? "danger" : "default"} note={`粗利率 ${formatPercent(marginRate(totals.amount, totals.cost))}`} />
        <Stat label="受注高" value={formatYen(totals.orders)} note={compareNote(totals.orders, totals.prevOrders, "受注")} />
        <Stat label="A ランクの顧客" value={`${aRank.length}社`} note={customers.length > 0 ? `売上の ${formatPercent(aRank.reduce((s, c) => s + c.share, 0))}（取引 ${customers.length}社）` : "売上なし"} />
      </StatGrid>

      <div className="mb-4 grid gap-4 xl:grid-cols-2 print:grid-cols-2">
        <ChartPanel
          title="月別の売上"
          description={`${year}年度と前年度の同じ月${isCurrent ? "（今月は今日まで）" : ""}`}
          legend={<ChartLegend items={[{ label: `${year}年度`, color: VIZ.series1 }, { label: prevLabel, color: VIZ.series2 }]} />}
          chart={
            <ChartContainer config={monthConfig} className="aspect-auto h-[240px] w-full">
              <BarChart data={chartData} margin={{ top: 8, right: 4, bottom: 0, left: 0 }} barCategoryGap="20%" barGap={2} accessibilityLayer>
                <CartesianGrid vertical={false} stroke={VIZ.grid} />
                <XAxis dataKey="month" tickLine={false} axisLine={{ stroke: VIZ.axis }} tickMargin={6} interval={0} fontSize={10} tickFormatter={monthLabel} />
                <YAxis tickLine={false} axisLine={false} width={56} fontSize={11} tickFormatter={yenAxisTick} ticks={monthTicks} domain={[0, monthTicks[monthTicks.length - 1]!]} />
                <Tooltip
                  cursor={{ fill: "rgba(37,125,224,0.06)" }}
                  content={(props: TooltipContentProps) => {
                    const p = props.active ? (props.payload?.[0]?.payload as SalesReportMonth | undefined) : undefined;
                    if (!p) return null;
                    return (
                      <TooltipBox title={`${formatYearMonth(p.month)}${p.month === thisMonth ? "（今日まで）" : ""}`}>
                        <TooltipRow color={VIZ.series1} label="売上" value={p.future ? "—" : formatYen(p.amount)} strong />
                        <TooltipRow color={VIZ.series2} label="前年同月" value={p.prevAmount ? formatYen(p.prevAmount) : "—"} />
                        {!p.future && yoy(p.amount, p.prevBasis) !== null && <TooltipRow label={p.month === thisMonth ? "前年比（前年の同じ日まで）" : "前年比"} value={formatPercent(yoy(p.amount, p.prevBasis))} />}
                      </TooltipBox>
                    );
                  }}
                />
                <Bar dataKey="current" fill={VIZ.series1} maxBarSize={18} radius={[4, 4, 0, 0]} isAnimationActive={false}>
                  {chartData.map((d) => (
                    <Cell key={d.month} fillOpacity={d.month === thisMonth ? VIZ.partialOpacity : 1} />
                  ))}
                </Bar>
                <Bar dataKey="prevAmount" fill={VIZ.series2} maxBarSize={18} radius={[4, 4, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ChartContainer>
          }
          table={<MiniTable head={["月", `${year}年度`, prevLabel, "前年比"]} align={["left", "right", "right", "right"]} rows={months.map((m) => [formatYearMonth(m.month), m.future ? "—" : formatYen(m.amount), m.prevAmount ? formatYen(m.prevAmount) : "—", m.future ? "—" : formatPercent(yoy(m.amount, m.prevBasis))])} />}
        />
        <ChartPanel
          title={`顧客別の売上 上位${Math.min(10, top.length)}社`}
          description="ランク（A・B・C）は売上の多い順に累積した構成比で決めます"
          chart={
            top.length === 0 ? (
              <EmptyState compact title="この年度の売上はありません" />
            ) : (
              <ChartContainer config={{ amount: { label: "売上", color: VIZ.series1 } }} className="aspect-auto h-[240px] w-full">
                <BarChart data={top} layout="vertical" margin={{ top: 4, right: 16, bottom: 0, left: 4 }} barCategoryGap="24%" accessibilityLayer>
                  <CartesianGrid horizontal={false} stroke={VIZ.grid} />
                  <XAxis type="number" tickLine={false} axisLine={false} fontSize={11} tickFormatter={yenAxisTick} ticks={rankTicks} domain={[0, rankTicks[rankTicks.length - 1]!]} />
                  <YAxis type="category" dataKey="name" tickLine={false} axisLine={{ stroke: VIZ.axis }} width={150} fontSize={11} interval={0} tickFormatter={(v: string) => (v.length > 11 ? `${v.slice(0, 11)}…` : v)} />
                  <Tooltip
                    cursor={{ fill: "rgba(37,125,224,0.06)" }}
                    content={(props: TooltipContentProps) => {
                      const p = props.active ? (props.payload?.[0]?.payload as SalesReportCustomer | undefined) : undefined;
                      if (!p) return null;
                      return (
                        <TooltipBox title={p.name}>
                          <TooltipRow color={VIZ.series1} label="売上" value={formatYen(p.amount)} strong />
                          <TooltipRow label="構成比" value={formatPercent(p.share)} />
                          <TooltipRow label="累積構成比" value={`${formatPercent(p.cumulativeShare)}（${p.rank}ランク）`} />
                        </TooltipBox>
                      );
                    }}
                  />
                  <Bar dataKey="amount" fill={VIZ.series1} maxBarSize={14} radius={[0, 4, 4, 0]} isAnimationActive={false} />
                </BarChart>
              </ChartContainer>
            )
          }
          table={<MiniTable head={["ランク", "顧客", "売上", "累積構成比"]} align={["left", "left", "right", "right"]} rows={top.map((c) => [c.rank, c.name, formatYen(c.amount), formatPercent(c.cumulativeShare)])} />}
        />
      </div>

      <Tabs value={tab.values.tab} onValueChange={(v) => tab.set("tab", v)} className="gap-3">
        <TabsList className="no-print">
          <TabsTrigger value="month">月別</TabsTrigger>
          <TabsTrigger value="customer">顧客別（ABC）</TabsTrigger>
          <TabsTrigger value="category">製品分類別</TabsTrigger>
        </TabsList>
        <TabsContent value="month">
          <DataTable
            data={months}
            columns={monthColumns}
            getRowId={(r) => r.month}
            pageSize={20}
            unit="か月"
            rowClassName={(r) => (r.future ? "text-muted-foreground" : undefined)}
            footer={<TotalsFooter items={[{ label: "受注高", value: formatYen(totals.orders) }, ...salesTotals]} />}
            csv={{ fileName: `売上レポート_月別_${year}年度`, extra: [{ header: "原価", value: (r) => r.cost }] }}
          />
        </TabsContent>
        <TabsContent value="customer">
          <DataTable
            data={customers}
            columns={customerColumns}
            getRowId={(r) => r.customerId}
            searchText={(r) => `${r.name} ${r.code}`}
            searchPlaceholder="顧客名・コード"
            pageSize={100}
            unit="社"
            empty={{ title: "この年度の売上はありません", description: "年度を変えるか、出荷の売上を確定してください。" }}
            footer={<TotalsFooter items={salesTotals} />}
            csv={{ fileName: `売上レポート_顧客別_${year}年度`, extra: [{ header: "顧客コード", value: (r) => r.code }, { header: "原価", value: (r) => r.cost }] }}
          />
        </TabsContent>
        <TabsContent value="category">
          <DataTable
            data={categories}
            columns={categoryColumns}
            getRowId={(r) => r.category}
            initialSort={{ id: "amount", desc: true }}
            pageSize={100}
            unit="分類"
            empty={{ title: "この年度の売上はありません", description: "年度を変えるか、出荷の売上を確定してください。" }}
            footer={<TotalsFooter items={salesTotals} />}
            csv={{ fileName: `売上レポート_製品分類別_${year}年度`, extra: [{ header: "原価", value: (r) => r.cost }] }}
          />
        </TabsContent>
      </Tabs>
    </>
  );
}
