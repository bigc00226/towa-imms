"use client";

import { useMemo } from "react";
import Link from "next/link";
import { ReceiptJapaneseYen } from "lucide-react";
import { Bar, BarChart, CartesianGrid, Tooltip, XAxis, YAxis, type TooltipContentProps } from "recharts";
import { DataTable, type DataTableColumn } from "@/components/common/data-table";
import { ALL, FilterSelect } from "@/components/common/filter-select";
import { Stat, StatGrid } from "@/components/common/stat";
import { ChartLegend, niceTicks, VIZ, yenAxisTick } from "@/components/dashboard/charts";
import { ChartPanel, MiniTable } from "@/components/dashboard/panel";
import { Button } from "@/components/ui/button";
import { ChartContainer, type ChartConfig } from "@/components/ui/chart";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useUrlFilters } from "@/hooks/use-url-filters";
import { toYearMonth } from "@/lib/dates";
import { formatDate, formatDateJa, formatPercent, formatYearMonth, formatYen } from "@/lib/formatting";
import { cn } from "@/lib/utils";
import { AGING_BUCKETS, ratio, receivableReport, type ReceivableReportRow } from "@/selectors/report-views";
import { useDb, useToday } from "@/stores/db-store";
import { MONTH_RE, MonthStepper, NameCell, pct, RateText, ReportHeader, ReportToolbar, TooltipBox, TooltipRow, TotalsFooter } from "./report-parts";

/** 与信の使用率の目安（これを超えると黄、100% を超えると赤） */
const CREDIT_WARNING = 0.8;

const CHECK_FILTERS = [
  { value: "overdue", label: "期限超過あり" },
  { value: "credit", label: `与信の${CREDIT_WARNING * 100}%超` },
  { value: "open", label: "残高あり" },
];

/** 与信の使用率 =（請求残高 ＋ 未請求の売上）÷ 与信限度額 */
function creditUsage(r: ReceivableReportRow): number | null {
  return ratio(r.closing + r.unbilled, r.creditLimit);
}

function Yen({ value, muted }: { value: number; muted?: boolean }) {
  return <span className={cn(value === 0 && "text-muted-foreground", muted && "text-muted-foreground", value < 0 && "text-red-700")}>{value === 0 ? "—" : formatYen(value)}</span>;
}

export function ReceivablesReport() {
  const today = useToday();
  const thisMonth = toYearMonth(today);
  const monthFilter = useUrlFilters({ month: "" });
  const month = MONTH_RE.test(monthFilter.values.month) && monthFilter.values.month <= thisMonth ? monthFilter.values.month : thisMonth;
  const { values, set, clear, filtered } = useUrlFilters({ check: ALL });
  const tab = useUrlFilters({ tab: "balance" });
  const report = useDb((db) => receivableReport(db, month, today));

  const rows = useMemo(
    () =>
      report.rows.filter((r) => {
        if (values.check === "overdue") return r.overdue > 0;
        if (values.check === "credit") return (creditUsage(r) ?? 0) > CREDIT_WARNING;
        if (values.check === "open") return r.closing !== 0;
        return true;
      }),
    [report.rows, values.check],
  );

  const totals = useMemo(() => {
    const t = { opening: 0, billed: 0, received: 0, closing: 0, overdue: 0, unbilled: 0, aging: { current: 0, d30: 0, d60: 0, d90: 0, over: 0 } };
    for (const r of rows) {
      t.opening += r.opening;
      t.billed += r.billed;
      t.received += r.received;
      t.closing += r.closing;
      t.overdue += r.overdue;
      t.unbilled += r.unbilled;
      for (const b of AGING_BUCKETS) t.aging[b.key] += r.aging[b.key];
    }
    return t;
  }, [rows]);
  const overCredit = report.rows.filter((r) => (creditUsage(r) ?? 0) > 1);
  const overdueCustomers = report.rows.filter((r) => r.overdue > 0);
  const isCurrent = month === thisMonth;
  const condition = `${formatYearMonth(month)}（${formatDate(report.asOf)} 時点）`;

  const agingData = AGING_BUCKETS.map((b) => ({ key: b.key, label: b.label, amount: totals.aging[b.key] }));
  const agingTicks = niceTicks(Math.max(1, ...agingData.map((a) => a.amount)));
  const trendTicks = niceTicks(Math.max(1, ...report.trend.map((t) => t.current + t.overdue)));
  const trendConfig: ChartConfig = { current: { label: "期限内", color: VIZ.series1 }, overdue: { label: "期限超過", color: VIZ.series2 } };

  const balanceColumns: DataTableColumn<ReceivableReportRow>[] = [
    { id: "customer", header: "顧客", cell: (r) => <NameCell name={r.name} sub={r.code} href={`/masters/customers/${r.customerId}`} />, sortValue: (r) => r.code, csv: (r) => r.name },
    { id: "opening", header: "前月末残高", align: "right", cell: (r) => <Yen value={r.opening} muted />, sortValue: (r) => r.opening, hideBelow: "lg" },
    { id: "billed", header: "当月請求", align: "right", cell: (r) => <Yen value={r.billed} />, sortValue: (r) => r.billed, hideBelow: "md" },
    { id: "received", header: "当月入金", align: "right", cell: (r) => <Yen value={r.received} />, sortValue: (r) => r.received, hideBelow: "md" },
    { id: "closing", header: isCurrent ? "現在の残高" : "当月末残高", align: "right", cell: (r) => <span className="font-medium"><Yen value={r.closing} /></span>, sortValue: (r) => r.closing },
    { id: "overdue", header: "うち期限超過", align: "right", cell: (r) => (r.overdue > 0 ? <span className="font-medium text-red-700">{formatYen(r.overdue)}</span> : <span className="text-muted-foreground">—</span>), sortValue: (r) => r.overdue },
    { id: "unbilled", header: "未請求の売上", align: "right", cell: (r) => <Yen value={r.unbilled} muted />, sortValue: (r) => r.unbilled, hideBelow: "lg" },
    { id: "limit", header: "与信限度額", align: "right", cell: (r) => <span className="text-muted-foreground">{r.creditLimit ? formatYen(r.creditLimit) : "—"}</span>, sortValue: (r) => r.creditLimit, hideBelow: "xl" },
    { id: "usage", header: "与信使用率", align: "right", cell: (r) => <RateText value={creditUsage(r)} warning={CREDIT_WARNING} danger={1} higherIsBetter={false} />, sortValue: (r) => creditUsage(r), csv: (r) => pct(creditUsage(r)), hideBelow: "sm" },
  ];

  const agingColumns: DataTableColumn<ReceivableReportRow>[] = [
    { id: "customer", header: "顧客", cell: (r) => <NameCell name={r.name} sub={r.code} href={`/masters/customers/${r.customerId}`} />, sortValue: (r) => r.code, csv: (r) => r.name },
    ...AGING_BUCKETS.map(
      (b): DataTableColumn<ReceivableReportRow> => ({
        id: b.key,
        header: b.key === "current" ? b.label : `超過 ${b.label}`,
        align: "right",
        cell: (r) => (r.aging[b.key] === 0 ? <span className="text-muted-foreground">—</span> : <span className={cn(b.key !== "current" && "text-red-700", (b.key === "d90" || b.key === "over") && "font-medium")}>{formatYen(r.aging[b.key])}</span>),
        sortValue: (r) => r.aging[b.key],
        hideBelow: b.key === "d60" || b.key === "d90" ? "md" : undefined,
      }),
    ),
    { id: "closing", header: "合計", align: "right", cell: (r) => <span className="font-medium"><Yen value={r.closing} /></span>, sortValue: (r) => r.closing },
    { id: "oldest", header: "最も古い期限", cell: (r) => <span className={cn("num", r.oldestDueDate ? "text-red-700" : "text-muted-foreground")}>{formatDate(r.oldestDueDate)}</span>, sortValue: (r) => r.oldestDueDate, csv: (r) => r.oldestDueDate ?? "", hideBelow: "lg" },
  ];

  const empty = { title: "この月の売掛金はありません", description: "請求書を発行すると、ここに残高が表示されます。" };
  const csvSuffix = month.replace("-", "");

  return (
    <>
      <ReportHeader
        title="売掛金残高レポート"
        description="顧客ごとに、前月末の請求残高に当月の請求を足し、当月の入金（消込額）を引いた残高と、支払期限からの経過日数（年齢）を示します。今月は今日時点の残高です。与信使用率は（残高 ＋ 未請求の売上）÷ 与信限度額です。"
        condition={condition}
        actions={
          <Button asChild variant="outline" size="sm">
            <Link href="/invoices?filter=overdue">
              <ReceiptJapaneseYen className="size-3.5" />
              期限超過の請求
            </Link>
          </Button>
        }
      />
      <ReportToolbar condition={condition}>
        <MonthStepper month={month} onChange={(m) => monthFilter.set("month", m === thisMonth ? "" : m)} />
        <FilterSelect label="確認" value={values.check} onChange={(v) => set("check", v)} options={CHECK_FILTERS} />
        {filtered && (
          <button type="button" onClick={clear} className="text-xs text-primary hover:underline">
            条件をクリア
          </button>
        )}
      </ReportToolbar>

      <StatGrid className="mb-4">
        <Stat label={isCurrent ? "売掛金残高（今日時点）" : "当月末の売掛金残高"} value={formatYen(totals.closing)} note={`前月末 ${formatYen(totals.opening)}・当月請求 ${formatYen(totals.billed)}`} />
        <Stat label="当月の入金（消込額）" value={formatYen(totals.received)} note={`回収率 ${formatPercent(ratio(totals.received, totals.opening))}（入金 ÷ 前月末残高）`} />
        <Stat label="期限超過" value={formatYen(totals.overdue)} tone={totals.overdue > 0 ? "danger" : "default"} note={overdueCustomers.length > 0 ? `${overdueCustomers.length}社・残高の ${formatPercent(ratio(totals.overdue, totals.closing))}` : "期日を過ぎた残高はありません"} />
        <Stat label="未請求の売上（税込）" value={formatYen(totals.unbilled)} tone={overCredit.length > 0 ? "warning" : "default"} note={overCredit.length > 0 ? `与信限度額を超えた顧客 ${overCredit.length}社` : "与信限度額を超えた顧客なし"} />
      </StatGrid>

      <div className="mb-4 grid gap-4 xl:grid-cols-2 print:grid-cols-2">
        <ChartPanel
          title="年齢別の残高"
          description={`支払期限からの経過日数ごとの請求残高（${formatDate(report.asOf)} 時点）`}
          chart={
            <ChartContainer config={{ amount: { label: "残高", color: VIZ.series1 } }} className="aspect-auto h-[240px] w-full">
              <BarChart data={agingData} margin={{ top: 8, right: 4, bottom: 0, left: 0 }} barCategoryGap="32%" accessibilityLayer>
                <CartesianGrid vertical={false} stroke={VIZ.grid} />
                <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: VIZ.axis }} tickMargin={6} interval={0} fontSize={11} />
                <YAxis tickLine={false} axisLine={false} width={56} fontSize={11} tickFormatter={yenAxisTick} ticks={agingTicks} domain={[0, agingTicks[agingTicks.length - 1]!]} />
                <Tooltip
                  cursor={{ fill: "rgba(37,125,224,0.06)" }}
                  content={(props: TooltipContentProps) => {
                    const p = props.active ? (props.payload?.[0]?.payload as (typeof agingData)[number] | undefined) : undefined;
                    if (!p) return null;
                    return (
                      <TooltipBox title={p.key === "current" ? "期限内" : `期限を ${p.label} 超過`}>
                        <TooltipRow color={VIZ.series1} label="残高" value={formatYen(p.amount)} strong />
                        <TooltipRow label="構成比" value={formatPercent(ratio(p.amount, totals.closing))} />
                      </TooltipBox>
                    );
                  }}
                />
                <Bar dataKey="amount" fill={VIZ.series1} maxBarSize={40} radius={[4, 4, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ChartContainer>
          }
          table={<MiniTable head={["区分", "残高", "構成比"]} align={["left", "right", "right"]} rows={agingData.map((a) => [a.label, formatYen(a.amount), formatPercent(ratio(a.amount, totals.closing))])} />}
        />
        <ChartPanel
          title="月末の売掛金残高"
          description="直近12か月の請求残高（今月は今日時点）"
          legend={<ChartLegend items={[{ label: "期限内", color: VIZ.series1 }, { label: "期限超過", color: VIZ.series2 }]} />}
          chart={
            <ChartContainer config={trendConfig} className="aspect-auto h-[240px] w-full">
              <BarChart data={report.trend} margin={{ top: 8, right: 4, bottom: 0, left: 0 }} barCategoryGap="28%" accessibilityLayer>
                <CartesianGrid vertical={false} stroke={VIZ.grid} />
                <XAxis dataKey="month" tickLine={false} axisLine={{ stroke: VIZ.axis }} tickMargin={6} interval={0} fontSize={10} tickFormatter={(m: string) => `${Number(m.slice(5, 7))}月`} />
                <YAxis tickLine={false} axisLine={false} width={56} fontSize={11} tickFormatter={yenAxisTick} ticks={trendTicks} domain={[0, trendTicks[trendTicks.length - 1]!]} />
                <Tooltip
                  cursor={{ fill: "rgba(37,125,224,0.06)" }}
                  content={(props: TooltipContentProps) => {
                    const p = props.active ? (props.payload?.[0]?.payload as ReceivableTrendPoint | undefined) : undefined;
                    if (!p) return null;
                    return (
                      <TooltipBox title={`${formatYearMonth(p.month)}${p.month === thisMonth ? "（今日時点）" : "末"}`}>
                        <TooltipRow color={VIZ.series1} label="期限内" value={formatYen(p.current)} />
                        <TooltipRow color={VIZ.series2} label="期限超過" value={formatYen(p.overdue)} />
                        <TooltipRow label="合計" value={formatYen(p.current + p.overdue)} strong />
                      </TooltipBox>
                    );
                  }}
                />
                <Bar dataKey="current" stackId="a" fill={VIZ.series1} stroke={VIZ.surface} strokeWidth={2} maxBarSize={24} isAnimationActive={false} />
                <Bar dataKey="overdue" stackId="a" fill={VIZ.series2} stroke={VIZ.surface} strokeWidth={2} maxBarSize={24} radius={[4, 4, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ChartContainer>
          }
          table={<MiniTable head={["月", "期限内", "期限超過", "合計"]} align={["left", "right", "right", "right"]} rows={report.trend.map((t) => [formatYearMonth(t.month), formatYen(t.current), formatYen(t.overdue), formatYen(t.current + t.overdue)])} />}
        />
      </div>

      <Tabs value={tab.values.tab} onValueChange={(v) => tab.set("tab", v)} className="gap-3">
        <TabsList className="no-print">
          <TabsTrigger value="balance">残高一覧</TabsTrigger>
          <TabsTrigger value="aging">年齢表</TabsTrigger>
        </TabsList>
        <TabsContent value="balance">
          <DataTable
            data={rows}
            columns={balanceColumns}
            getRowId={(r) => r.customerId}
            searchText={(r) => `${r.name} ${r.code}`}
            searchPlaceholder="顧客名・コード"
            pageSize={100}
            unit="社"
            empty={empty}
            footer={
              <TotalsFooter
                items={[
                  { label: "前月末", value: formatYen(totals.opening) },
                  { label: "請求", value: formatYen(totals.billed) },
                  { label: "入金", value: formatYen(totals.received) },
                  { label: "残高", value: formatYen(totals.closing) },
                  { label: "うち期限超過", value: formatYen(totals.overdue) },
                ]}
              />
            }
            csv={{ fileName: `売掛金残高_${csvSuffix}`, extra: [{ header: "顧客コード", value: (r) => r.code }] }}
          />
        </TabsContent>
        <TabsContent value="aging">
          <DataTable
            data={rows}
            columns={agingColumns}
            getRowId={(r) => r.customerId}
            searchText={(r) => `${r.name} ${r.code}`}
            searchPlaceholder="顧客名・コード"
            initialSort={{ id: "closing", desc: true }}
            pageSize={100}
            unit="社"
            empty={empty}
            footer={<TotalsFooter items={AGING_BUCKETS.map((b) => ({ label: b.label, value: formatYen(totals.aging[b.key]) }))} />}
            csv={{ fileName: `売掛金年齢表_${csvSuffix}`, extra: [{ header: "顧客コード", value: (r) => r.code }] }}
          />
        </TabsContent>
      </Tabs>
      <p className="mt-2 text-xs text-muted-foreground">
        入金は請求に消し込んだ額（振込手数料を含む）です。{isCurrent ? `${formatDateJa(report.asOf)}時点` : `${formatDateJa(report.asOf)}（月末）時点`}の残高で年齢を数えています。
      </p>
    </>
  );
}

type ReceivableTrendPoint = { month: string; current: number; overdue: number };
