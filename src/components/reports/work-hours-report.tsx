"use client";

import { useMemo } from "react";
import Link from "next/link";
import { Timer } from "lucide-react";
import { Bar, BarChart, CartesianGrid, Tooltip, XAxis, YAxis, type TooltipContentProps } from "recharts";
import { DataTable, type DataTableColumn } from "@/components/common/data-table";
import { EmptyState } from "@/components/common/empty-state";
import { ALL, FilterSelect } from "@/components/common/filter-select";
import { Stat, StatGrid } from "@/components/common/stat";
import { ChartLegend, niceTicks, VIZ, yenAxisTick } from "@/components/dashboard/charts";
import { ChartPanel, MiniTable } from "@/components/dashboard/panel";
import { Button } from "@/components/ui/button";
import { ChartContainer, type ChartConfig } from "@/components/ui/chart";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useUrlFilters } from "@/hooks/use-url-filters";
import { formatDuration } from "@/lib/calculations/time";
import { toYearMonth } from "@/lib/dates";
import { formatNumber, formatPercent, formatYearMonth, formatYen } from "@/lib/formatting";
import { ratio, workHoursReport, type WorkHoursEmployeeRow, type WorkHoursOrderRow, type WorkHoursProcessRow } from "@/selectors/report-views";
import { useDb, useToday } from "@/stores/db-store";
import { MONTH_RE, MonthStepper, NameCell, pct, RateText, ReportHeader, ReportToolbar, toHours, TooltipBox, TooltipRow, TotalsFooter } from "./report-parts";

/** 稼働率の目安（これを下回ると黄、さらに下回ると赤） */
const UTILIZATION_WARNING = 0.6;
const UTILIZATION_DANGER = 0.4;
/** 能率の目安 */
const EFFICIENCY_WARNING = 0.9;
const EFFICIENCY_DANGER = 0.8;

const hm = (minutes: number) => (minutes ? formatDuration(minutes) : "—");

/** 稼働率（就業時間がない社員は求めない） */
function utilization(r: Pick<WorkHoursEmployeeRow, "workMinutes" | "attendanceMinutes">): number | null {
  return ratio(r.workMinutes, r.attendanceMinutes);
}

export function WorkHoursReport() {
  const today = useToday();
  const thisMonth = toYearMonth(today);
  const monthFilter = useUrlFilters({ month: "" });
  const month = MONTH_RE.test(monthFilter.values.month) && monthFilter.values.month <= thisMonth ? monthFilter.values.month : thisMonth;
  const { values, set, clear, filtered } = useUrlFilters({ dept: ALL });
  const tab = useUrlFilters({ tab: "employee" });
  const report = useDb((db) => workHoursReport(db, month, today));
  const departments = useDb((db) => db.departments);

  const usedDepartments = useMemo(() => {
    const ids = new Set(report.employees.map((e) => e.departmentId));
    return departments.filter((d) => ids.has(d.id));
  }, [report.employees, departments]);
  const employees = useMemo(() => report.employees.filter((e) => values.dept === ALL || e.departmentId === values.dept), [report.employees, values.dept]);

  const totals = useMemo(() => {
    const t = { attendance: 0, overtime: 0, work: 0, earned: 0, cost: 0, attendanceCost: 0, utilWork: 0, utilAttendance: 0, people: 0 };
    for (const e of employees) {
      t.attendance += e.attendanceMinutes;
      t.overtime += e.overtimeMinutes;
      t.work += e.workMinutes;
      t.earned += e.earnedMinutes;
      t.cost += e.laborCost;
      t.attendanceCost += e.attendanceCost;
      if (e.attendanceMinutes > 0) {
        t.utilWork += e.workMinutes;
        t.utilAttendance += e.attendanceMinutes;
        t.people += 1;
      }
    }
    return t;
  }, [employees]);
  const noAttendance = employees.length > 0 && totals.attendance === 0;

  const condition = `${formatYearMonth(month)}${month === thisMonth ? "（今日まで）" : ""}${values.dept !== ALL ? `　${departments.find((d) => d.id === values.dept)?.name ?? ""}` : ""}`;

  const breakdown = useMemo(
    () =>
      employees
        .filter((e) => e.attendanceMinutes > 0 || e.workMinutes > 0)
        .map((e) => ({ ...e, workHours: toHours(e.workMinutes), otherHours: toHours(Math.max(0, e.attendanceMinutes - e.workMinutes)) })),
    [employees],
  );
  const breakdownTicks = niceTicks(Math.max(1, ...breakdown.map((e) => e.workHours + e.otherHours)));
  const topOrders = report.orders.slice(0, 10);
  const orderTicks = niceTicks(Math.max(1, ...topOrders.map((o) => o.laborCost)));
  const breakdownConfig: ChartConfig = { workHours: { label: "作業時間", color: VIZ.series1 }, otherHours: { label: "作業以外", color: VIZ.series2 } };

  const employeeColumns: DataTableColumn<WorkHoursEmployeeRow>[] = [
    { id: "employee", header: "社員", cell: (r) => <NameCell name={r.name} sub={r.code} href={`/masters/employees/${r.employeeId}`} />, sortValue: (r) => r.code, csv: (r) => r.name },
    { id: "dept", header: "部署", cell: (r) => <span className="line-clamp-1 text-muted-foreground">{r.departmentName}</span>, sortValue: (r) => r.departmentName, hideBelow: "lg" },
    { id: "days", header: "出勤", align: "right", cell: (r) => (r.attendanceDays ? `${r.attendanceDays}日` : "—"), sortValue: (r) => r.attendanceDays, csv: (r) => r.attendanceDays, csvHeader: "出勤日数", hideBelow: "md" },
    { id: "attendance", header: "就業時間", align: "right", cell: (r) => hm(r.attendanceMinutes), sortValue: (r) => r.attendanceMinutes, csv: (r) => toHours(r.attendanceMinutes), csvHeader: "就業時間（時間）" },
    { id: "overtime", header: "残業", align: "right", cell: (r) => <span className="text-muted-foreground">{hm(r.overtimeMinutes)}</span>, sortValue: (r) => r.overtimeMinutes, csv: (r) => toHours(r.overtimeMinutes), csvHeader: "残業（時間）", hideBelow: "xl" },
    { id: "work", header: "作業時間", align: "right", cell: (r) => <span className="font-medium">{hm(r.workMinutes)}</span>, sortValue: (r) => r.workMinutes, csv: (r) => toHours(r.workMinutes), csvHeader: "作業時間（時間）" },
    { id: "utilization", header: "稼働率", align: "right", cell: (r) => <RateText value={utilization(r)} warning={UTILIZATION_WARNING} danger={UTILIZATION_DANGER} />, sortValue: (r) => utilization(r), csv: (r) => pct(utilization(r)) },
    { id: "earned", header: "標準時間", align: "right", cell: (r) => hm(r.earnedMinutes), sortValue: (r) => r.earnedMinutes, csv: (r) => toHours(r.earnedMinutes), csvHeader: "標準時間（時間）", hideBelow: "lg" },
    { id: "efficiency", header: "能率", align: "right", cell: (r) => <RateText value={r.workMinutes ? ratio(r.earnedMinutes, r.workMinutes) : null} warning={EFFICIENCY_WARNING} danger={EFFICIENCY_DANGER} />, sortValue: (r) => ratio(r.earnedMinutes, r.workMinutes), csv: (r) => pct(ratio(r.earnedMinutes, r.workMinutes)), hideBelow: "sm" },
    { id: "rate", header: "工数単価", align: "right", cell: (r) => <span className="text-muted-foreground">{formatYen(r.hourlyCost)}</span>, sortValue: (r) => r.hourlyCost, csvHeader: "工数単価（円/時間）", hideBelow: "xl" },
    { id: "cost", header: "労務費", align: "right", cell: (r) => (r.laborCost ? formatYen(r.laborCost) : "—"), sortValue: (r) => r.laborCost, csvHeader: "労務費（作業時間）", hideBelow: "md" },
  ];

  const orderColumns: DataTableColumn<WorkHoursOrderRow>[] = [
    { id: "number", header: "指示番号", cell: (r) => <span className="num font-medium text-primary">{r.number}</span>, sortValue: (r) => r.number },
    { id: "product", header: "製品", cell: (r) => <span className="line-clamp-1">{r.productName}</span>, sortValue: (r) => r.productName },
    { id: "people", header: "作業者", align: "right", cell: (r) => `${r.employees}名`, sortValue: (r) => r.employees, csv: (r) => r.employees, csvHeader: "作業者数", hideBelow: "md" },
    { id: "minutes", header: "作業時間", align: "right", cell: (r) => hm(r.minutes), sortValue: (r) => r.minutes, csv: (r) => toHours(r.minutes), csvHeader: "作業時間（時間）" },
    { id: "earned", header: "標準時間", align: "right", cell: (r) => hm(r.earnedMinutes), sortValue: (r) => r.earnedMinutes, csv: (r) => toHours(r.earnedMinutes), csvHeader: "標準時間（時間）", hideBelow: "sm" },
    { id: "efficiency", header: "能率", align: "right", cell: (r) => <RateText value={ratio(r.earnedMinutes, r.minutes)} warning={EFFICIENCY_WARNING} danger={EFFICIENCY_DANGER} />, sortValue: (r) => ratio(r.earnedMinutes, r.minutes), csv: (r) => pct(ratio(r.earnedMinutes, r.minutes)), hideBelow: "sm" },
    { id: "cost", header: "労務費", align: "right", cell: (r) => <span className="font-medium">{formatYen(r.laborCost)}</span>, sortValue: (r) => r.laborCost },
  ];

  const processColumns: DataTableColumn<WorkHoursProcessRow>[] = [
    { id: "name", header: "工程", cell: (r) => <span className="font-medium">{r.name}</span>, sortValue: (r) => r.name },
    { id: "records", header: "作業件数", align: "right", cell: (r) => `${formatNumber(r.records)}件`, sortValue: (r) => r.records, csv: (r) => r.records, hideBelow: "sm" },
    { id: "minutes", header: "作業時間", align: "right", cell: (r) => hm(r.minutes), sortValue: (r) => r.minutes, csv: (r) => toHours(r.minutes), csvHeader: "作業時間（時間）" },
    { id: "earned", header: "標準時間", align: "right", cell: (r) => hm(r.earnedMinutes), sortValue: (r) => r.earnedMinutes, csv: (r) => toHours(r.earnedMinutes), csvHeader: "標準時間（時間）", hideBelow: "sm" },
    { id: "efficiency", header: "能率", align: "right", cell: (r) => <RateText value={ratio(r.earnedMinutes, r.minutes)} warning={EFFICIENCY_WARNING} danger={EFFICIENCY_DANGER} />, sortValue: (r) => ratio(r.earnedMinutes, r.minutes), csv: (r) => pct(ratio(r.earnedMinutes, r.minutes)) },
    { id: "cost", header: "労務費", align: "right", cell: (r) => <span className="font-medium">{formatYen(r.laborCost)}</span>, sortValue: (r) => r.laborCost },
  ];

  const workFooter = (
    <TotalsFooter
      items={[
        { label: "作業時間", value: formatDuration(report.orders.reduce((s, o) => s + o.minutes, 0)) },
        { label: "労務費", value: formatYen(report.orders.reduce((s, o) => s + o.laborCost, 0)) },
      ]}
    />
  );
  const emptyWork = { title: "この月の作業実績はありません", description: "月を変えるか、作業実績を登録してください。" };
  const csvSuffix = month.replace("-", "");

  return (
    <>
      <ReportHeader
        title="工数分析レポート"
        description="製造部門の社員について、勤怠の就業時間と作業実績の作業時間を比べます。稼働率 = 作業時間 ÷ 就業時間、能率 = 標準時間 ÷ 作業時間、労務費 = 作業時間 × 工数単価（社員マスタ）です。"
        condition={condition}
        actions={
          <Button asChild variant="outline" size="sm">
            <Link href="/work-records/summary">
              <Timer className="size-3.5" />
              工数集計
            </Link>
          </Button>
        }
      />
      <ReportToolbar condition={condition}>
        <MonthStepper month={month} onChange={(m) => monthFilter.set("month", m === thisMonth ? "" : m)} />
        <FilterSelect label="部署" value={values.dept} onChange={(v) => set("dept", v)} options={usedDepartments.map((d) => ({ value: d.id, label: d.name }))} />
        {filtered && (
          <button type="button" onClick={clear} className="text-xs text-primary hover:underline">
            条件をクリア
          </button>
        )}
      </ReportToolbar>

      <StatGrid className="mb-4">
        <Stat label="就業時間" value={formatDuration(totals.attendance)} note={noAttendance ? "この月の勤怠の記録はありません" : `${totals.people}名・うち残業 ${formatDuration(totals.overtime)}`} />
        <Stat
          label="稼働率"
          value={formatPercent(ratio(totals.utilWork, totals.utilAttendance))}
          note={`作業 ${formatDuration(totals.work)} ／ 就業 ${formatDuration(totals.attendance)}`}
        />
        <Stat label="能率" value={formatPercent(ratio(totals.earned, totals.work))} note={`標準 ${formatDuration(totals.earned)} ／ 作業 ${formatDuration(totals.work)}`} />
        <Stat label="労務費（作業時間）" value={formatYen(totals.cost)} note={`就業時間で計算すると ${formatYen(totals.attendanceCost)}`} />
      </StatGrid>

      <div className="mb-4 grid gap-4 xl:grid-cols-2 print:grid-cols-2">
        <ChartPanel
          title="社員別の就業時間の内訳"
          description="就業時間のうち、作業実績のある時間と、それ以外（段取り待ち・会議・清掃など）"
          legend={<ChartLegend items={[{ label: "作業時間", color: VIZ.series1 }, { label: "作業以外", color: VIZ.series2 }]} />}
          chart={
            breakdown.length === 0 ? (
              <EmptyState compact title="この月の就業・作業の記録はありません" />
            ) : (
              <ChartContainer config={breakdownConfig} className="aspect-auto w-full" style={{ height: Math.max(200, breakdown.length * 22 + 40) }}>
                <BarChart data={breakdown} layout="vertical" margin={{ top: 4, right: 16, bottom: 0, left: 4 }} barCategoryGap="22%" accessibilityLayer>
                  <CartesianGrid horizontal={false} stroke={VIZ.grid} />
                  <XAxis type="number" tickLine={false} axisLine={false} fontSize={11} ticks={breakdownTicks} domain={[0, breakdownTicks[breakdownTicks.length - 1]!]} tickFormatter={(v: number) => `${formatNumber(v)}h`} />
                  <YAxis type="category" dataKey="name" tickLine={false} axisLine={{ stroke: VIZ.axis }} width={72} fontSize={11} interval={0} />
                  <Tooltip
                    cursor={{ fill: "rgba(37,125,224,0.06)" }}
                    content={(props: TooltipContentProps) => {
                      const p = props.active ? (props.payload?.[0]?.payload as WorkHoursEmployeeRow | undefined) : undefined;
                      if (!p) return null;
                      return (
                        <TooltipBox title={`${p.name}（${p.departmentName}）`}>
                          <TooltipRow color={VIZ.series1} label="作業時間" value={formatDuration(p.workMinutes)} />
                          <TooltipRow color={VIZ.series2} label="作業以外" value={formatDuration(Math.max(0, p.attendanceMinutes - p.workMinutes))} />
                          <TooltipRow label="就業時間" value={formatDuration(p.attendanceMinutes)} />
                          <TooltipRow label="稼働率" value={formatPercent(utilization(p))} />
                        </TooltipBox>
                      );
                    }}
                  />
                  <Bar dataKey="workHours" stackId="a" fill={VIZ.series1} stroke={VIZ.surface} strokeWidth={2} maxBarSize={14} isAnimationActive={false} />
                  <Bar dataKey="otherHours" stackId="a" fill={VIZ.series2} stroke={VIZ.surface} strokeWidth={2} maxBarSize={14} radius={[0, 4, 4, 0]} isAnimationActive={false} />
                </BarChart>
              </ChartContainer>
            )
          }
          table={<MiniTable head={["社員", "就業", "作業", "稼働率"]} align={["left", "right", "right", "right"]} rows={breakdown.map((e) => [e.name, hm(e.attendanceMinutes), hm(e.workMinutes), formatPercent(utilization(e))])} />}
        />
        <ChartPanel
          title={`労務費の多い生産指示 上位${Math.min(10, topOrders.length)}`}
          description="この月の作業時間 × 作業者の工数単価"
          chart={
            topOrders.length === 0 ? (
              <EmptyState compact title={emptyWork.title} />
            ) : (
              <ChartContainer config={{ laborCost: { label: "労務費", color: VIZ.series1 } }} className="aspect-auto h-[280px] w-full">
                <BarChart data={topOrders} layout="vertical" margin={{ top: 4, right: 16, bottom: 0, left: 4 }} barCategoryGap="24%" accessibilityLayer>
                  <CartesianGrid horizontal={false} stroke={VIZ.grid} />
                  <XAxis type="number" tickLine={false} axisLine={false} fontSize={11} tickFormatter={yenAxisTick} ticks={orderTicks} domain={[0, orderTicks[orderTicks.length - 1]!]} />
                  <YAxis type="category" dataKey="number" tickLine={false} axisLine={{ stroke: VIZ.axis }} width={96} fontSize={11} interval={0} />
                  <Tooltip
                    cursor={{ fill: "rgba(37,125,224,0.06)" }}
                    content={(props: TooltipContentProps) => {
                      const p = props.active ? (props.payload?.[0]?.payload as WorkHoursOrderRow | undefined) : undefined;
                      if (!p) return null;
                      return (
                        <TooltipBox title={`${p.number} ${p.productName}`}>
                          <TooltipRow color={VIZ.series1} label="労務費" value={formatYen(p.laborCost)} strong />
                          <TooltipRow label="作業時間" value={formatDuration(p.minutes)} />
                          <TooltipRow label="作業者" value={`${p.employees}名`} />
                        </TooltipBox>
                      );
                    }}
                  />
                  <Bar dataKey="laborCost" fill={VIZ.series1} maxBarSize={14} radius={[0, 4, 4, 0]} isAnimationActive={false} />
                </BarChart>
              </ChartContainer>
            )
          }
          table={<MiniTable head={["指示番号", "製品", "労務費"]} align={["left", "left", "right"]} rows={topOrders.map((o) => [o.number, o.productName, formatYen(o.laborCost)])} />}
        />
      </div>

      <Tabs value={tab.values.tab} onValueChange={(v) => tab.set("tab", v)} className="gap-3">
        <TabsList className="no-print">
          <TabsTrigger value="employee">社員別</TabsTrigger>
          <TabsTrigger value="order">生産指示別（{report.orders.length}）</TabsTrigger>
          <TabsTrigger value="process">工程別</TabsTrigger>
        </TabsList>
        <TabsContent value="employee">
          <DataTable
            data={employees}
            columns={employeeColumns}
            getRowId={(r) => r.employeeId}
            searchText={(r) => `${r.name} ${r.code} ${r.departmentName}`}
            searchPlaceholder="氏名・社員番号・部署"
            pageSize={100}
            unit="名"
            empty={{ title: "対象の社員がいません", description: "社員マスタで製造部門の社員を登録してください。" }}
            footer={
              <TotalsFooter
                items={[
                  { label: "就業", value: formatDuration(totals.attendance) },
                  { label: "作業", value: `${formatDuration(totals.work)}（稼働率 ${formatPercent(ratio(totals.utilWork, totals.utilAttendance))}）` },
                  { label: "労務費", value: formatYen(totals.cost) },
                ]}
              />
            }
            csv={{ fileName: `工数分析_社員別_${csvSuffix}`, extra: [{ header: "社員番号", value: (r) => r.code }, { header: "部署", value: (r) => r.departmentName }, { header: "労務費（就業時間）", value: (r) => r.attendanceCost }] }}
          />
        </TabsContent>
        <TabsContent value="order">
          <DataTable
            data={report.orders}
            columns={orderColumns}
            getRowId={(r) => r.productionOrderId}
            searchText={(r) => `${r.number} ${r.productName}`}
            searchPlaceholder="指示番号・製品名"
            rowHref={(r) => `/production/${r.productionOrderId}`}
            initialSort={{ id: "cost", desc: true }}
            pageSize={100}
            empty={emptyWork}
            footer={workFooter}
            csv={{ fileName: `工数分析_生産指示別_${csvSuffix}` }}
          />
        </TabsContent>
        <TabsContent value="process">
          <DataTable
            data={report.processes}
            columns={processColumns}
            getRowId={(r) => r.processId}
            initialSort={{ id: "minutes", desc: true }}
            pageSize={100}
            unit="工程"
            empty={emptyWork}
            footer={workFooter}
            csv={{ fileName: `工数分析_工程別_${csvSuffix}` }}
          />
        </TabsContent>
      </Tabs>
    </>
  );
}
