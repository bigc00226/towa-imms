"use client";

import { useMemo } from "react";
import { Timer } from "lucide-react";
import { Bar, BarChart, CartesianGrid, Tooltip, XAxis, YAxis, type TooltipContentProps } from "recharts";
import { DataTable, type DataTableColumn } from "@/components/common/data-table";
import { EmptyState } from "@/components/common/empty-state";
import { ALL, FilterSelect } from "@/components/common/filter-select";
import { Stat, StatGrid } from "@/components/common/stat";
import { ChartLegend, niceTicks, VIZ } from "@/components/dashboard/charts";
import { Panel } from "@/components/dashboard/panel";
import { PageHeader } from "@/components/layout/page-header";
import { Input } from "@/components/ui/input";
import { ChartContainer, type ChartConfig } from "@/components/ui/chart";
import { useUrlFilters } from "@/hooks/use-url-filters";
import { minutesToHours } from "@/lib/calculations/time";
import { formatDate, formatNumber, formatPercent } from "@/lib/formatting";
import { cn } from "@/lib/utils";
import { workSummary, type WorkSummaryGroup, type WorkSummaryRow } from "@/selectors/production-views";
import { useDb, useToday } from "@/stores/db-store";
import { PERIOD_OPTIONS, periodRange } from "./work-record-list";

const GROUPS: { value: WorkSummaryGroup; label: string }[] = [
  { value: "employee", label: "作業者" },
  { value: "process", label: "工程" },
  { value: "department", label: "部署" },
  { value: "product", label: "製品" },
  { value: "order", label: "生産指示" },
];

const CHART_LIMIT = 12;

function efficiencyTone(rate: number): string | undefined {
  if (rate === 0) return undefined;
  if (rate < 0.8) return "font-medium text-red-700";
  if (rate < 0.95) return "text-amber-700";
  return undefined;
}

export function WorkSummaryView() {
  const today = useToday();
  const { values, set, clear, filtered } = useUrlFilters({ period: "month", from: "", to: "", group: ALL });
  const group = (GROUPS.some((g) => g.value === values.group) ? values.group : "employee") as WorkSummaryGroup;
  const range = useMemo(() => periodRange(values.period, today, values.from, values.to) ?? { from: "0000-01-01", to: today }, [values.period, today, values.from, values.to]);
  const rows = useDb((db) => workSummary(db, range.from, range.to, group));
  const groupLabel = GROUPS.find((g) => g.value === group)!.label;

  const totals = useMemo(() => {
    const t = rows.reduce(
      (acc, r) => {
        acc.minutes += r.minutes;
        acc.earned += r.earnedMinutes;
        acc.good += r.goodQty;
        acc.defect += r.defectQty;
        acc.records += r.records;
        return acc;
      },
      { minutes: 0, earned: 0, good: 0, defect: 0, records: 0 },
    );
    return t;
  }, [rows]);

  const chartData = useMemo(
    () =>
      [...rows]
        .sort((a, b) => b.minutes - a.minutes)
        .slice(0, CHART_LIMIT)
        .map((r) => ({ key: r.key, name: r.name, actual: minutesToHours(r.minutes), earned: minutesToHours(r.earnedMinutes) })),
    [rows],
  );

  const drill = (r: WorkSummaryRow): string | null => {
    const period = `period=custom&from=${range.from === "0000-01-01" ? "" : range.from}&to=${range.to}`;
    switch (group) {
      case "employee":
        return `/work-records?employee=${r.key}&${period}`;
      case "process":
        return `/work-records?process=${r.key}&${period}`;
      case "department":
        return r.key ? `/work-records?department=${r.key}&${period}` : null;
      case "order":
        return `/production/${r.key}`;
      case "product":
        return r.key ? `/masters/products/${r.key}` : null;
    }
  };

  const columns: DataTableColumn<WorkSummaryRow>[] = [
    {
      id: "name",
      header: groupLabel,
      cell: (r) => (
        <div className="min-w-0">
          <p className={cn("line-clamp-1 font-medium", group === "order" && "num")}>{r.name || "—"}</p>
          {r.sub && <p className="line-clamp-1 text-xs text-muted-foreground">{r.sub}</p>}
        </div>
      ),
      sortValue: (r) => r.name,
    },
    { id: "records", header: "件数", align: "right", cell: (r) => <span className="num">{formatNumber(r.records)}</span>, sortValue: (r) => r.records, hideBelow: "sm" },
    ...(group === "employee"
      ? [{ id: "days", header: "稼働日", align: "right" as const, cell: (r: WorkSummaryRow) => <span className="num">{formatNumber(r.days)}日</span>, sortValue: (r: WorkSummaryRow) => r.days, hideBelow: "md" as const, csvHeader: "稼働日数" }]
      : []),
    { id: "minutes", header: "実績工数", align: "right", cell: (r) => <span className="num">{formatNumber(minutesToHours(r.minutes), 1)}h</span>, sortValue: (r) => r.minutes, csvHeader: "実績工数（時間）", csv: (r) => minutesToHours(r.minutes) },
    { id: "earned", header: "標準時間", align: "right", cell: (r) => <span className="num text-muted-foreground">{formatNumber(minutesToHours(r.earnedMinutes), 1)}h</span>, sortValue: (r) => r.earnedMinutes, hideBelow: "md", csvHeader: "標準時間（時間）", csv: (r) => minutesToHours(r.earnedMinutes) },
    {
      id: "efficiency",
      header: "能率",
      align: "right",
      cell: (r) => {
        const rate = r.minutes ? r.earnedMinutes / r.minutes : 0;
        return <span className={cn("num", efficiencyTone(rate))}>{r.minutes ? formatPercent(rate, 0) : "—"}</span>;
      },
      sortValue: (r) => (r.minutes ? r.earnedMinutes / r.minutes : 0),
      csv: (r) => (r.minutes ? formatPercent(r.earnedMinutes / r.minutes, 0) : ""),
    },
    { id: "good", header: "良品", align: "right", cell: (r) => <span className="num">{formatNumber(r.goodQty)}</span>, sortValue: (r) => r.goodQty, hideBelow: "lg" },
    { id: "defect", header: "不良", align: "right", cell: (r) => <span className={cn("num", r.defectQty > 0 && "text-red-700")}>{formatNumber(r.defectQty)}</span>, sortValue: (r) => r.defectQty, hideBelow: "lg" },
    {
      id: "defectRate",
      header: "不良率",
      align: "right",
      cell: (r) => {
        const total = r.goodQty + r.defectQty;
        const rate = total ? r.defectQty / total : 0;
        return <span className={cn("num", rate > 0.03 && "font-medium text-red-700")}>{total ? formatPercent(rate) : "—"}</span>;
      },
      sortValue: (r) => (r.goodQty + r.defectQty ? r.defectQty / (r.goodQty + r.defectQty) : 0),
      csv: (r) => (r.goodQty + r.defectQty ? formatPercent(r.defectQty / (r.goodQty + r.defectQty)) : ""),
    },
    {
      id: "perUnit",
      header: "1個あたり",
      align: "right",
      cell: (r) => <span className="num text-muted-foreground">{r.goodQty + r.defectQty ? `${formatNumber(r.minutes / (r.goodQty + r.defectQty), 1)}分` : "—"}</span>,
      sortValue: (r) => (r.goodQty + r.defectQty ? r.minutes / (r.goodQty + r.defectQty) : 0),
      hideBelow: "xl",
      csvHeader: "1個あたりの実績（分）",
      csv: (r) => (r.goodQty + r.defectQty ? Math.round((r.minutes / (r.goodQty + r.defectQty)) * 10) / 10 : ""),
    },
  ];

  const config: ChartConfig = { actual: { label: "実績工数", color: VIZ.series1 }, earned: { label: "標準時間（出来高）", color: VIZ.series2 } };
  const ticks = niceTicks(Math.max(1, ...chartData.map((d) => Math.max(d.actual, d.earned))));

  return (
    <>
      <PageHeader
        title="工数集計"
        description="作業実績の工数を、作業者・工程・部署・製品・生産指示ごとに集計します。標準時間（出来高）は「良品数 × 1個あたりの時間」に、その工程の最初の実績へ段取時間を足したものです。能率 = 標準時間 ÷ 実績工数。"
      />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <FilterSelect label="集計単位" value={values.group} onChange={(v) => set("group", v)} allLabel="作業者" options={GROUPS.filter((g) => g.value !== "employee")} />
        <FilterSelect label="期間" value={values.period} onChange={(v) => set("period", v)} allLabel="全期間" options={PERIOD_OPTIONS} />
        {values.period === "custom" && (
          <span className="flex items-center gap-1">
            <Input type="date" value={values.from} onChange={(e) => set("from", e.target.value)} className="num h-8 w-36 text-[13px]" aria-label="期間の開始日" max={today} />
            <span className="text-muted-foreground">〜</span>
            <Input type="date" value={values.to} onChange={(e) => set("to", e.target.value)} className="num h-8 w-36 text-[13px]" aria-label="期間の終了日" max={today} />
          </span>
        )}
        <p className="num text-xs text-muted-foreground">
          {range.from === "0000-01-01" ? "全期間" : `${formatDate(range.from)}〜${formatDate(range.to)}`}
        </p>
        {filtered && (
          <button type="button" className="ml-auto text-xs text-primary hover:underline" onClick={clear}>
            条件を元に戻す
          </button>
        )}
      </div>
      <StatGrid className="mb-4">
        <Stat label="実績工数" value={`${formatNumber(minutesToHours(totals.minutes), 1)}時間`} note={`作業実績 ${formatNumber(totals.records)}件`} />
        <Stat label="標準時間（出来高）" value={`${formatNumber(minutesToHours(totals.earned), 1)}時間`} note="良品数から求めた、標準どおりなら掛かる時間" />
        <Stat label="能率" value={totals.minutes ? formatPercent(totals.earned / totals.minutes, 0) : "—"} tone={totals.minutes && totals.earned / totals.minutes < 0.8 ? "warning" : "default"} note="100% で標準どおり。低いほど標準より時間が掛かっています" />
        <Stat
          label="不良率"
          value={totals.good + totals.defect ? formatPercent(totals.defect / (totals.good + totals.defect)) : "—"}
          tone={totals.good + totals.defect > 0 && totals.defect / (totals.good + totals.defect) > 0.03 ? "warning" : "default"}
          note={`良品 ${formatNumber(totals.good)}・不良 ${formatNumber(totals.defect)}`}
        />
      </StatGrid>
      {rows.length === 0 ? (
        <div className="rounded-lg border bg-card">
          <EmptyState icon={Timer} title="この期間の作業実績はありません" description="期間を変えてください。" />
        </div>
      ) : (
        <div className="space-y-4">
          <Panel title={`${groupLabel}別の工数`} description={rows.length > CHART_LIMIT ? `実績工数の多い順に ${CHART_LIMIT}件（すべては下の表）` : "実績工数の多い順"}>
            <ChartLegend items={[{ label: "実績工数", color: VIZ.series1 }, { label: "標準時間（出来高）", color: VIZ.series2 }]} />
            <ChartContainer config={config} className="aspect-auto w-full" style={{ height: Math.max(160, chartData.length * 40 + 40) }}>
              <BarChart data={chartData} layout="vertical" margin={{ top: 4, right: 16, bottom: 0, left: 4 }} barCategoryGap="24%" barGap={2} accessibilityLayer>
                <CartesianGrid horizontal={false} stroke={VIZ.grid} />
                <XAxis type="number" tickLine={false} axisLine={false} fontSize={11} ticks={ticks} domain={[0, ticks[ticks.length - 1]!]} tickFormatter={(v: number) => `${formatNumber(v)}h`} />
                <YAxis type="category" dataKey="name" tickLine={false} axisLine={{ stroke: VIZ.axis }} width={group === "order" ? 110 : 140} fontSize={11} interval={0} tickFormatter={(v: string) => (v.length > 12 ? `${v.slice(0, 12)}…` : v)} />
                <Tooltip
                  cursor={{ fill: "rgba(37,125,224,0.06)" }}
                  content={(props: TooltipContentProps) => {
                    const p = props.active ? (props.payload?.[0]?.payload as (typeof chartData)[number] | undefined) : undefined;
                    if (!p) return null;
                    return (
                      <div className="min-w-40 rounded-md border bg-popover px-2.5 py-2 text-xs shadow-md">
                        <p className="mb-1 font-medium text-foreground">{p.name}</p>
                        <p className="flex items-center gap-1.5 text-muted-foreground">
                          <span className="inline-block size-2.5 rounded-[3px]" style={{ background: VIZ.series1 }} aria-hidden />
                          実績工数<span className="num ml-auto text-foreground">{formatNumber(p.actual, 1)}時間</span>
                        </p>
                        <p className="flex items-center gap-1.5 text-muted-foreground">
                          <span className="inline-block size-2.5 rounded-[3px]" style={{ background: VIZ.series2 }} aria-hidden />
                          標準時間<span className="num ml-auto text-foreground">{formatNumber(p.earned, 1)}時間</span>
                        </p>
                        <p className="mt-0.5 border-t pt-0.5 text-muted-foreground">
                          能率<span className="num float-right text-foreground">{p.actual ? formatPercent(p.earned / p.actual, 0) : "—"}</span>
                        </p>
                      </div>
                    );
                  }}
                />
                <Bar dataKey="actual" fill={VIZ.series1} maxBarSize={14} radius={[0, 4, 4, 0]} isAnimationActive={false} />
                <Bar dataKey="earned" fill={VIZ.series2} maxBarSize={14} radius={[0, 4, 4, 0]} isAnimationActive={false} />
              </BarChart>
            </ChartContainer>
          </Panel>
          <DataTable
            data={rows}
            columns={columns}
            getRowId={(r) => r.key || "none"}
            searchText={(r) => `${r.name} ${r.sub}`}
            searchPlaceholder={`${groupLabel}の名前`}
            initialSort={{ id: "minutes", desc: true }}
            rowHref={drill}
            empty={{ title: "該当するデータはありません" }}
            csv={{ fileName: `工数集計_${groupLabel}別`, extra: [{ header: "補足", value: (r) => r.sub }, { header: "件数", value: (r) => r.records }] }}
            footer={
              <span className="num">
                合計 実績 {formatNumber(minutesToHours(totals.minutes), 1)}h・標準 {formatNumber(minutesToHours(totals.earned), 1)}h・良品 {formatNumber(totals.good)}・不良 {formatNumber(totals.defect)}
              </span>
            }
          />
        </div>
      )}
    </>
  );
}
