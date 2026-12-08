"use client";

import Link from "next/link";
import { Boxes, ChevronRight, Factory, HandCoins, Timer, TrendingUp, type LucideIcon } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { salesPeriodRange } from "@/components/sales/records/sale-list";
import { formatDuration } from "@/lib/calculations/time";
import { toYearMonth } from "@/lib/dates";
import { formatNumber, formatPercent, formatYearMonth, formatYen } from "@/lib/formatting";
import { cn } from "@/lib/utils";
import { fiscalYearOf, inventoryValuation, productionReport, ratio, receivableReport, salesReport, workHoursReport } from "@/selectors/report-views";
import { useDb, useToday } from "@/stores/db-store";

interface Metric {
  label: string;
  value: string;
  tone?: "danger" | "warning";
}

function ReportCard({ href, icon: Icon, title, description, metrics }: { href: string; icon: LucideIcon; title: string; description: string; metrics: Metric[] }) {
  return (
    <Link href={href} className="group flex flex-col rounded-lg border bg-card transition-colors hover:border-primary/40 hover:bg-accent/30 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
      <div className="mb-4 flex items-start gap-3 px-4 pt-4">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
          <Icon className="size-4.5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="flex items-center gap-1 text-sm font-semibold text-foreground">
            {title}
            <ChevronRight className="size-3.5 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden />
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{description}</p>
        </div>
      </div>
      <dl className="mt-auto grid grid-cols-2 gap-3 border-t px-4 py-3">
        {metrics.map((m) => (
          <div key={m.label} className="min-w-0">
            <dt className="text-[11px] text-muted-foreground">{m.label}</dt>
            <dd className={cn("num truncate text-base font-semibold text-foreground", m.tone === "danger" && "text-red-700", m.tone === "warning" && "text-amber-700")}>{m.value}</dd>
          </div>
        ))}
      </dl>
    </Link>
  );
}

/** レポートの一覧。各レポートの今の要点を添える */
export function ReportIndex() {
  const today = useToday();
  const month = toYearMonth(today);
  const fiscalStart = useDb((db) => db.settings.fiscalYearStartMonth);
  const year = fiscalYearOf(today, fiscalStart);
  const [fyFrom, fyTo] = salesPeriodRange("fy", today, fiscalStart, "", "");
  const sales = useDb((db) => salesReport(db, year, today).totals);
  const production = useDb((db) => productionReport(db, fyFrom, fyTo).totals);
  const workHours = useDb((db) => workHoursReport(db, month, today).employees);
  const inventory = useDb((db) => inventoryValuation(db, today).rows);
  const receivables = useDb((db) => receivableReport(db, month, today).rows);

  let attendance = 0;
  let work = 0;
  for (const e of workHours) {
    if (e.attendanceMinutes > 0) {
      attendance += e.attendanceMinutes;
      work += e.workMinutes;
    }
  }
  const laborCost = workHours.reduce((s, e) => s + e.laborCost, 0);
  const stockValue = inventory.reduce((s, r) => s + r.value, 0);
  const slowValue = inventory.filter((r) => r.slow).reduce((s, r) => s + r.value, 0);
  const balance = receivables.reduce((s, r) => s + r.closing, 0);
  const overdue = receivables.reduce((s, r) => s + r.overdue, 0);

  return (
    <>
      <PageHeader title="レポート" description="経営と現場の数字を、目的ごとのレポートにまとめています。どのレポートも条件を変えて集計し直せ、印刷と CSV 出力ができます。" />
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        <ReportCard
          href="/reports/sales"
          icon={TrendingUp}
          title="売上レポート"
          description="年度の受注高・売上・粗利を月ごとに集計し、前年と比べます。顧客別の ABC 分析と製品分類別の売上も見られます。"
          metrics={[
            { label: `${year}年度の売上（今日まで）`, value: formatYen(sales.amount) },
            { label: "粗利率", value: formatPercent(ratio(sales.grossProfit, sales.amount)) },
          ]}
        />
        <ReportCard
          href="/reports/production"
          icon={Factory}
          title="生産実績レポート"
          description="完了した生産指示の完成数・不良率・納期遵守率と、計画工数に対する実績工数を、製品別・工程別に集計します。"
          metrics={[
            { label: "今期に完了した指示", value: `${formatNumber(production.orders)}件` },
            { label: "納期遵守率", value: formatPercent(ratio(production.onTime, production.orders)) },
          ]}
        />
        <ReportCard
          href="/reports/work-hours"
          icon={Timer}
          title="工数分析レポート"
          description="社員ごとの就業時間と作業時間から稼働率・能率を求め、生産指示ごとの労務費を集計します。"
          metrics={[
            { label: `${formatYearMonth(month)}の稼働率`, value: formatPercent(ratio(work, attendance)) },
            { label: "労務費（作業時間）", value: formatYen(laborCost) },
          ]}
        />
        <ReportCard
          href="/reports/inventory"
          icon={Boxes}
          title="在庫評価レポート"
          description="材料と製品の在庫を金額で評価し、分類・保管場所ごとの金額、在庫日数と滞留在庫を確かめます。"
          metrics={[
            { label: "在庫金額（今日時点）", value: formatYen(stockValue) },
            { label: "滞留在庫", value: formatYen(slowValue), tone: slowValue > 0 ? "warning" : undefined },
          ]}
        />
        <ReportCard
          href="/reports/receivables"
          icon={HandCoins}
          title="売掛金残高レポート"
          description="顧客ごとの請求残高の増減と、支払期限からの経過日数（年齢）、与信限度額に対する使用率を確かめます。"
          metrics={[
            { label: "売掛金残高（今日時点）", value: formatYen(balance) },
            { label: "期限超過", value: formatYen(overdue), tone: overdue > 0 ? "danger" : undefined },
          ]}
        />
      </div>
      <p className="mt-4 text-xs text-muted-foreground">
        金額は税抜（売掛金は税込）です。作業時間などの時間は「時:分」で表します（例：{formatDuration(450)} は7時間30分）。
      </p>
    </>
  );
}
