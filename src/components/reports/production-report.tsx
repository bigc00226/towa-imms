"use client";

import { useMemo } from "react";
import { Bar, BarChart, CartesianGrid, Tooltip, XAxis, YAxis, type TooltipContentProps } from "recharts";
import { DataTable, type DataTableColumn } from "@/components/common/data-table";
import { EmptyState } from "@/components/common/empty-state";
import { Stat, StatGrid } from "@/components/common/stat";
import { ChartLegend, niceTicks, VIZ } from "@/components/dashboard/charts";
import { ChartPanel, MiniTable } from "@/components/dashboard/panel";
import { salesPeriodRange, SALES_PERIODS } from "@/components/sales/records/sale-list";
import { ChartContainer, type ChartConfig } from "@/components/ui/chart";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useUrlFilters } from "@/hooks/use-url-filters";
import { formatDuration } from "@/lib/calculations/time";
import { formatDate, formatNumber, formatPercent, formatYearMonth } from "@/lib/formatting";
import { cn } from "@/lib/utils";
import { productionReport, ratio, type ProductionMonth, type ProductionProcessRow, type ProductionResultGroup, type ProductionResultOrder } from "@/selectors/report-views";
import { useDb, useToday } from "@/stores/db-store";
import { NameCell, PeriodFilter, periodText, RateText, ReportHeader, ReportToolbar, TooltipBox, TooltipRow, TotalsFooter, pct, toHours } from "./report-parts";

/** 納期遵守率の目安（これを下回ると黄、さらに下回ると赤） */
const ON_TIME_WARNING = 0.9;
const ON_TIME_DANGER = 0.8;
/** 不良率の目安（これを超えると黄、さらに超えると赤） */
const DEFECT_WARNING = 0.02;
const DEFECT_DANGER = 0.05;

const hm = (minutes: number) => (minutes ? formatDuration(minutes) : "—");

/** 実績工数 ÷ 計画工数（100% を超えると計画より時間がかかった。110% 超は黄、120% 超は赤） */
function PlanRatio({ actual, planned }: { actual: number; planned: number }) {
  const r = ratio(actual, planned);
  if (r === null || actual === 0) return <span className="text-muted-foreground">—</span>;
  return <span className={cn("num", r > 1.2 ? "font-medium text-red-700" : r > 1.1 ? "text-amber-700" : undefined)}>{formatPercent(r)}</span>;
}

function defectRate(defect: number, good: number): number | null {
  return ratio(defect, good + defect);
}

export function ProductionReport() {
  const today = useToday();
  const fiscalStart = useDb((db) => db.settings.fiscalYearStartMonth);
  const { values, set, clear, filtered } = useUrlFilters({ period: "fy", from: "", to: "" });
  const tab = useUrlFilters({ tab: "product" });
  const [from, to] = salesPeriodRange(values.period, today, fiscalStart, values.from, values.to);
  const report = useDb((db) => productionReport(db, from, to));
  const { totals, months, products, processes, orders } = report;
  const periodLabel = SALES_PERIODS.find((p) => p.value === values.period)?.label ?? "全期間";
  const condition = `${values.period === "custom" ? "期間を指定" : periodLabel}（${periodText(from, to)}）`;
  const late = totals.orders - totals.onTime;

  const monthConfig: ChartConfig = { onTime: { label: "納期内", color: VIZ.series1 }, late: { label: "遅れ", color: VIZ.series2 } };
  const monthTicks = niceTicks(Math.max(1, ...months.map((m) => m.onTime + m.late)));
  const processData = useMemo(() => processes.map((p) => ({ ...p, actualHours: toHours(p.minutes), earnedHours: toHours(p.earnedMinutes) })), [processes]);
  const processTicks = niceTicks(Math.max(1, ...processData.map((p) => Math.max(p.actualHours, p.earnedHours))));

  const productColumns: DataTableColumn<ProductionResultGroup>[] = [
    { id: "name", header: "製品", cell: (r) => <NameCell name={r.name} sub={r.sub} href={`/masters/products/${r.key}`} />, sortValue: (r) => r.sub, csv: (r) => r.name },
    { id: "orders", header: "指示数", align: "right", cell: (r) => `${r.orders}件`, sortValue: (r) => r.orders, csv: (r) => r.orders },
    { id: "qty", header: "完成数", align: "right", cell: (r) => <span className="font-medium">{formatNumber(r.completedQty, 3)}</span>, sortValue: (r) => r.completedQty },
    { id: "defect", header: "不良数", align: "right", cell: (r) => (r.defectQty ? formatNumber(r.defectQty) : "—"), sortValue: (r) => r.defectQty, hideBelow: "md" },
    { id: "defectRate", header: "不良率", align: "right", cell: (r) => <RateText value={defectRate(r.defectQty, r.completedQty)} warning={DEFECT_WARNING} danger={DEFECT_DANGER} higherIsBetter={false} />, sortValue: (r) => defectRate(r.defectQty, r.completedQty), csv: (r) => pct(defectRate(r.defectQty, r.completedQty)) },
    { id: "planned", header: "計画工数", align: "right", cell: (r) => hm(r.plannedMinutes), sortValue: (r) => r.plannedMinutes, csv: (r) => toHours(r.plannedMinutes), csvHeader: "計画工数（時間）", hideBelow: "lg" },
    { id: "actual", header: "実績工数", align: "right", cell: (r) => hm(r.actualMinutes), sortValue: (r) => r.actualMinutes, csv: (r) => toHours(r.actualMinutes), csvHeader: "実績工数（時間）", hideBelow: "sm" },
    { id: "planRatio", header: "計画比", align: "right", cell: (r) => <PlanRatio actual={r.actualMinutes} planned={r.plannedMinutes} />, sortValue: (r) => ratio(r.actualMinutes, r.plannedMinutes), csv: (r) => pct(ratio(r.actualMinutes, r.plannedMinutes)), hideBelow: "md" },
    { id: "onTime", header: "納期遵守率", align: "right", cell: (r) => <RateText value={ratio(r.onTime, r.orders)} warning={ON_TIME_WARNING} danger={ON_TIME_DANGER} />, sortValue: (r) => ratio(r.onTime, r.orders), csv: (r) => pct(ratio(r.onTime, r.orders)) },
  ];

  const processColumns: DataTableColumn<ProductionProcessRow>[] = [
    { id: "name", header: "工程", cell: (r) => <span className="font-medium">{r.name}</span>, sortValue: (r) => processes.indexOf(r), csv: (r) => r.name },
    { id: "records", header: "作業件数", align: "right", cell: (r) => `${formatNumber(r.records)}件`, sortValue: (r) => r.records, csv: (r) => r.records, hideBelow: "md" },
    { id: "good", header: "良品数", align: "right", cell: (r) => formatNumber(r.goodQty), sortValue: (r) => r.goodQty },
    { id: "defect", header: "不良数", align: "right", cell: (r) => (r.defectQty ? formatNumber(r.defectQty) : "—"), sortValue: (r) => r.defectQty },
    { id: "defectRate", header: "不良率", align: "right", cell: (r) => <RateText value={defectRate(r.defectQty, r.goodQty)} warning={DEFECT_WARNING} danger={DEFECT_DANGER} higherIsBetter={false} />, sortValue: (r) => defectRate(r.defectQty, r.goodQty), csv: (r) => pct(defectRate(r.defectQty, r.goodQty)) },
    { id: "minutes", header: "作業時間", align: "right", cell: (r) => hm(r.minutes), sortValue: (r) => r.minutes, csv: (r) => toHours(r.minutes), csvHeader: "作業時間（時間）" },
    { id: "earned", header: "標準時間", align: "right", cell: (r) => hm(r.earnedMinutes), sortValue: (r) => r.earnedMinutes, csv: (r) => toHours(r.earnedMinutes), csvHeader: "標準時間（時間）", hideBelow: "sm" },
    { id: "efficiency", header: "能率", align: "right", cell: (r) => <RateText value={ratio(r.earnedMinutes, r.minutes)} warning={0.9} danger={0.8} />, sortValue: (r) => ratio(r.earnedMinutes, r.minutes), csv: (r) => pct(ratio(r.earnedMinutes, r.minutes)) },
  ];

  const orderColumns: DataTableColumn<ProductionResultOrder>[] = [
    { id: "number", header: "指示番号", cell: (r) => <span className="num font-medium text-primary">{r.number}</span>, sortValue: (r) => r.number },
    { id: "product", header: "製品", cell: (r) => <NameCell name={r.productName} sub={r.productCode} />, sortValue: (r) => r.productCode, csv: (r) => r.productName },
    { id: "completed", header: "完了日", cell: (r) => <span className="num">{formatDate(r.completedDate)}</span>, sortValue: (r) => r.completedDate },
    { id: "plannedEnd", header: "計画完了日", cell: (r) => <span className="num text-muted-foreground">{formatDate(r.plannedEnd)}</span>, sortValue: (r) => r.plannedEnd, hideBelow: "lg" },
    { id: "delay", header: "遅れ", align: "right", cell: (r) => (r.onTime ? <span className="text-muted-foreground">納期内</span> : <span className="font-medium text-red-700">{r.delayDays}日</span>), sortValue: (r) => r.delayDays, csv: (r) => r.delayDays, csvHeader: "遅れ（日）" },
    { id: "qty", header: "完成数", align: "right", cell: (r) => formatNumber(r.completedQty, 3), sortValue: (r) => r.completedQty },
    { id: "defect", header: "不良数", align: "right", cell: (r) => (r.defectQty ? formatNumber(r.defectQty) : "—"), sortValue: (r) => r.defectQty, hideBelow: "md" },
    { id: "planned", header: "計画工数", align: "right", cell: (r) => hm(r.plannedMinutes), sortValue: (r) => r.plannedMinutes, csv: (r) => toHours(r.plannedMinutes), csvHeader: "計画工数（時間）", hideBelow: "lg" },
    { id: "actual", header: "実績工数", align: "right", cell: (r) => hm(r.actualMinutes), sortValue: (r) => r.actualMinutes, csv: (r) => toHours(r.actualMinutes), csvHeader: "実績工数（時間）", hideBelow: "sm" },
    { id: "planRatio", header: "計画比", align: "right", cell: (r) => <PlanRatio actual={r.actualMinutes} planned={r.plannedMinutes} />, sortValue: (r) => ratio(r.actualMinutes, r.plannedMinutes), csv: (r) => pct(ratio(r.actualMinutes, r.plannedMinutes)), hideBelow: "md" },
  ];

  const footer = (
    <TotalsFooter
      items={[
        { label: "完了", value: `${formatNumber(totals.orders)}件` },
        { label: "完成数", value: formatNumber(totals.completedQty, 3) },
        { label: "不良率", value: formatPercent(defectRate(totals.defectQty, totals.completedQty)) },
        { label: "実績工数", value: `${formatDuration(totals.actualMinutes)}（計画比 ${formatPercent(ratio(totals.actualMinutes, totals.plannedMinutes))}）` },
      ]}
    />
  );
  const empty = { title: "この期間に完了した生産指示はありません", description: "期間を広げてください。" };

  return (
    <>
      <ReportHeader
        title="生産実績レポート"
        description="期間内に完了した生産指示の完成数・不良率・納期遵守率と、計画工数に対する実績工数を集計します。工程別は期間内の作業実績から集計し、能率は標準時間 ÷ 作業時間です。"
        condition={condition}
      />
      <ReportToolbar condition={periodText(from, to)}>
        <PeriodFilter period={values.period} from={values.from} to={values.to} onChange={set} allLabel="全期間" />
        {filtered && (
          <button type="button" onClick={clear} className="text-xs text-primary hover:underline">
            今期に戻す
          </button>
        )}
      </ReportToolbar>

      <StatGrid className="mb-4">
        <Stat label="完了した生産指示" value={`${formatNumber(totals.orders)}件`} note={`完成数 ${formatNumber(totals.completedQty, 3)}`} />
        <Stat
          label="納期遵守率"
          value={formatPercent(ratio(totals.onTime, totals.orders))}
          tone={totals.orders > 0 && totals.onTime / totals.orders < ON_TIME_DANGER ? "danger" : totals.orders > 0 && totals.onTime / totals.orders < ON_TIME_WARNING ? "warning" : "default"}
          note={late > 0 ? `計画完了日より遅れた指示 ${late}件` : "すべて計画完了日までに完了"}
        />
        <Stat label="不良率" value={formatPercent(defectRate(totals.defectQty, totals.completedQty))} note={`不良 ${formatNumber(totals.defectQty)}（不良 ÷（完成＋不良））`} />
        <Stat label="実績工数の計画比" value={formatPercent(ratio(totals.actualMinutes, totals.plannedMinutes))} note={`実績 ${formatDuration(totals.actualMinutes)} ／ 計画 ${formatDuration(totals.plannedMinutes)}`} />
      </StatGrid>

      <div className="mb-4 grid gap-4 xl:grid-cols-2 print:grid-cols-2">
        <ChartPanel
          title="月別の完了件数"
          description="計画完了日までに完了した指示と、遅れた指示"
          legend={<ChartLegend items={[{ label: "納期内", color: VIZ.series1 }, { label: "遅れ", color: VIZ.series2 }]} />}
          chart={
            months.length === 0 ? (
              <EmptyState compact title={empty.title} />
            ) : (
              <ChartContainer config={monthConfig} className="aspect-auto h-[240px] w-full">
                <BarChart data={months} margin={{ top: 8, right: 4, bottom: 0, left: 0 }} barCategoryGap="28%" accessibilityLayer>
                  <CartesianGrid vertical={false} stroke={VIZ.grid} />
                  <XAxis dataKey="month" tickLine={false} axisLine={{ stroke: VIZ.axis }} tickMargin={6} interval={months.length > 14 ? "preserveStartEnd" : 0} fontSize={10} tickFormatter={(m: string) => `${Number(m.slice(5, 7))}月`} />
                  <YAxis tickLine={false} axisLine={false} width={40} fontSize={11} allowDecimals={false} ticks={monthTicks} domain={[0, monthTicks[monthTicks.length - 1]!]} />
                  <Tooltip
                    cursor={{ fill: "rgba(37,125,224,0.06)" }}
                    content={(props: TooltipContentProps) => {
                      const p = props.active ? (props.payload?.[0]?.payload as ProductionMonth | undefined) : undefined;
                      if (!p) return null;
                      return (
                        <TooltipBox title={formatYearMonth(p.month)}>
                          <TooltipRow color={VIZ.series1} label="納期内" value={`${p.onTime}件`} />
                          <TooltipRow color={VIZ.series2} label="遅れ" value={`${p.late}件`} />
                          <TooltipRow label="完成数" value={formatNumber(p.completedQty, 3)} />
                        </TooltipBox>
                      );
                    }}
                  />
                  <Bar dataKey="onTime" stackId="a" fill={VIZ.series1} stroke={VIZ.surface} strokeWidth={2} maxBarSize={24} isAnimationActive={false} />
                  <Bar dataKey="late" stackId="a" fill={VIZ.series2} stroke={VIZ.surface} strokeWidth={2} maxBarSize={24} radius={[4, 4, 0, 0]} isAnimationActive={false} />
                </BarChart>
              </ChartContainer>
            )
          }
          table={<MiniTable head={["月", "納期内", "遅れ", "完成数"]} align={["left", "right", "right", "right"]} rows={months.map((m) => [formatYearMonth(m.month), `${m.onTime}件`, `${m.late}件`, formatNumber(m.completedQty, 3)])} />}
        />
        <ChartPanel
          title="工程別の作業時間と標準時間"
          description="期間内の作業実績（能率 = 標準時間 ÷ 作業時間）"
          legend={<ChartLegend items={[{ label: "作業時間", color: VIZ.series1 }, { label: "標準時間", color: VIZ.series2 }]} />}
          chart={
            processData.length === 0 ? (
              <EmptyState compact title="この期間の作業実績はありません" />
            ) : (
              <ChartContainer config={{ actualHours: { label: "作業時間", color: VIZ.series1 }, earnedHours: { label: "標準時間", color: VIZ.series2 } }} className="aspect-auto h-[240px] w-full">
                <BarChart data={processData} layout="vertical" margin={{ top: 4, right: 16, bottom: 0, left: 4 }} barCategoryGap="22%" barGap={2} accessibilityLayer>
                  <CartesianGrid horizontal={false} stroke={VIZ.grid} />
                  <XAxis type="number" tickLine={false} axisLine={false} fontSize={11} ticks={processTicks} domain={[0, processTicks[processTicks.length - 1]!]} tickFormatter={(v: number) => `${formatNumber(v)}h`} />
                  <YAxis type="category" dataKey="name" tickLine={false} axisLine={{ stroke: VIZ.axis }} width={80} fontSize={11} interval={0} />
                  <Tooltip
                    cursor={{ fill: "rgba(37,125,224,0.06)" }}
                    content={(props: TooltipContentProps) => {
                      const p = props.active ? (props.payload?.[0]?.payload as ProductionProcessRow | undefined) : undefined;
                      if (!p) return null;
                      return (
                        <TooltipBox title={p.name}>
                          <TooltipRow color={VIZ.series1} label="作業時間" value={formatDuration(p.minutes)} />
                          <TooltipRow color={VIZ.series2} label="標準時間" value={formatDuration(p.earnedMinutes)} />
                          <TooltipRow label="能率" value={formatPercent(ratio(p.earnedMinutes, p.minutes))} />
                        </TooltipBox>
                      );
                    }}
                  />
                  <Bar dataKey="actualHours" fill={VIZ.series1} maxBarSize={10} radius={[0, 4, 4, 0]} isAnimationActive={false} />
                  <Bar dataKey="earnedHours" fill={VIZ.series2} maxBarSize={10} radius={[0, 4, 4, 0]} isAnimationActive={false} />
                </BarChart>
              </ChartContainer>
            )
          }
          table={<MiniTable head={["工程", "作業時間", "標準時間", "能率"]} align={["left", "right", "right", "right"]} rows={processes.map((p) => [p.name, formatDuration(p.minutes), formatDuration(p.earnedMinutes), formatPercent(ratio(p.earnedMinutes, p.minutes))])} />}
        />
      </div>

      <Tabs value={tab.values.tab} onValueChange={(v) => tab.set("tab", v)} className="gap-3">
        <TabsList className="no-print">
          <TabsTrigger value="product">製品別</TabsTrigger>
          <TabsTrigger value="process">工程別</TabsTrigger>
          <TabsTrigger value="order">生産指示別（{orders.length}）</TabsTrigger>
        </TabsList>
        <TabsContent value="product">
          <DataTable
            data={products}
            columns={productColumns}
            getRowId={(r) => r.key}
            searchText={(r) => `${r.name} ${r.sub}`}
            searchPlaceholder="製品名・品番"
            initialSort={{ id: "qty", desc: true }}
            pageSize={100}
            unit="製品"
            empty={empty}
            footer={footer}
            csv={{ fileName: "生産実績_製品別", extra: [{ header: "品番", value: (r) => r.sub }, { header: "納期内の指示数", value: (r) => r.onTime }] }}
          />
        </TabsContent>
        <TabsContent value="process">
          <DataTable
            data={processes}
            columns={processColumns}
            getRowId={(r) => r.processId}
            pageSize={100}
            unit="工程"
            empty={{ title: "この期間の作業実績はありません", description: "期間を広げてください。" }}
            footer={
              <TotalsFooter
                items={[
                  { label: "作業時間", value: formatDuration(totals.workMinutes) },
                  { label: "標準時間", value: formatDuration(totals.earnedMinutes) },
                  { label: "能率", value: formatPercent(ratio(totals.earnedMinutes, totals.workMinutes)) },
                ]}
              />
            }
            csv={{ fileName: "生産実績_工程別" }}
          />
        </TabsContent>
        <TabsContent value="order">
          <DataTable
            data={orders}
            columns={orderColumns}
            getRowId={(r) => r.id}
            searchText={(r) => `${r.number} ${r.productName} ${r.productCode}`}
            searchPlaceholder="指示番号・製品名・品番"
            rowHref={(r) => `/production/${r.id}`}
            pageSize={100}
            empty={empty}
            footer={footer}
            csv={{ fileName: "生産実績_生産指示別", extra: [{ header: "品番", value: (r) => r.productCode }, { header: "指示数量", value: (r) => r.quantity }] }}
          />
        </TabsContent>
      </Tabs>
    </>
  );
}

