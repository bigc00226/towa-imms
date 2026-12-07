"use client";

import Link from "next/link";
import {
  AlarmClock,
  ArrowDownLeft,
  ArrowUpRight,
  Boxes,
  CalendarClock,
  ClipboardList,
  Coins,
  Factory,
  FileWarning,
  PackageCheck,
  ReceiptText,
  Repeat2,
  TrendingUp,
} from "lucide-react";
import { EmptyState } from "@/components/common/empty-state";
import { NoticeList } from "@/components/common/notice-list";
import { StatusBadge } from "@/components/common/status-badge";
import { formatDate, formatNumber, formatPercent, formatYen, formatYenCompact } from "@/lib/formatting";
import { INVENTORY_TX_TYPE, PRODUCTION_STATUS, SALES_ORDER_STATUS, STEP_STATUS } from "@/lib/status";
import { cn } from "@/lib/utils";
import {
  dashboardKpis,
  departmentWorkHours,
  monthlyTrends,
  processProgress,
  recentInventory,
  recentOrders,
  todaysProduction,
} from "@/selectors/dashboard";
import { businessNotices } from "@/selectors/notifications";
import { useDb, useToday } from "@/stores/db-store";
import { ChartLegend, DepartmentHoursChart, MonthlyAmountChart, VIZ } from "./charts";
import { KpiTile } from "./kpi-tile";
import { ChartPanel, MiniTable, Panel } from "./panel";

const count = (n: number) => `${formatNumber(n)}件`;

/** 工程の予定の時間帯。今日の中で始まる・終わるなら時刻、日をまたぐなら日付で示す */
function stepWindow(start: string, end: string, today: string): string {
  const part = (value: string) => (value.slice(0, 10) === today ? value.slice(11, 16) : formatDate(value.slice(0, 10), "M/d"));
  return `${part(start)}〜${part(end)}`;
}

export function DashboardView() {
  const today = useToday();
  const k = useDb((db) => dashboardKpis(db, today));
  const trends = useDb((db) => monthlyTrends(db, today));
  const progress = useDb(processProgress);
  const hours = useDb((db) => departmentWorkHours(db, today));
  const orders = useDb((db) => recentOrders(db, today, 7));
  const steps = useDb((db) => todaysProduction(db, today));
  const inventory = useDb((db) => recentInventory(db, 8));
  const notices = useDb((db) => businessNotices(db, today));

  return (
    <div className="space-y-4">
      {/* 主要な指標 */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-9">
        <KpiTile
          label="今月の売上高（税抜）"
          value={formatYenCompact(k.salesThisMonth)}
          exact={formatYen(k.salesThisMonth)}
          icon={TrendingUp}
          href="/sales"
          delta={{ current: k.salesThisMonth, previous: k.salesPrevMonthToDate, format: formatYenCompact }}
        />
        <KpiTile
          label="今月の受注金額（税抜）"
          value={formatYenCompact(k.orderAmountThisMonth)}
          exact={formatYen(k.orderAmountThisMonth)}
          icon={ClipboardList}
          href="/orders"
          delta={{ current: k.orderAmountThisMonth, previous: k.orderAmountPrevMonthToDate, format: formatYenCompact }}
        />
        <KpiTile
          label="今月の受注件数"
          value={count(k.orderCountThisMonth)}
          icon={Repeat2}
          href="/orders"
          delta={{ current: k.orderCountThisMonth, previous: k.orderCountPrevMonthToDate, format: count }}
        />
        <KpiTile
          label="生産中の案件"
          value={count(k.inProduction)}
          icon={Factory}
          href="/production?status=in_progress"
          note={`指示済み ${k.released}件・計画 ${k.planned}件`}
        />
        <KpiTile
          label="今月の生産完了"
          value={count(k.completedThisMonth)}
          icon={PackageCheck}
          href="/production?status=completed"
          delta={{ current: k.completedThisMonth, previous: k.completedPrevMonthToDate, format: count }}
        />
        <KpiTile
          label="納期遅延"
          value={count(k.delayedOrders)}
          icon={AlarmClock}
          href="/orders?filter=delayed"
          alert={k.delayedOrders > 0}
          note={k.delayedOrders > 0 ? "確定納期を過ぎて未出荷" : "遅延している受注はありません"}
        />
        <KpiTile
          label="材料の在庫不足"
          value={count(k.materialAlerts)}
          icon={Boxes}
          href="/inventory/materials?filter=alert"
          alert={k.materialShortages > 0}
          note={k.materialAlerts > 0 ? `発注点以下・うち安全在庫割れ ${k.materialShortages}件` : "発注点を下回った材料はありません"}
        />
        <KpiTile
          label="未請求金額（税込）"
          value={formatYenCompact(k.unbilledAmount)}
          exact={formatYen(k.unbilledAmount)}
          icon={ReceiptText}
          href="/sales?filter=unbilled"
          note={`請求書未作成の売上 ${k.unbilledCount}件`}
        />
        <KpiTile
          label="未入金金額（税込）"
          value={formatYenCompact(k.receivableAmount)}
          exact={formatYen(k.receivableAmount)}
          icon={Coins}
          href="/invoices?filter=unpaid"
          alert={k.overdueCount > 0}
          note={k.overdueCount > 0 ? `うち期限超過 ${formatYenCompact(k.overdueAmount)}（${k.overdueCount}件）` : "期限を過ぎた請求はありません"}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
        <ChartPanel
          title="月別売上推移"
          description="税抜・直近12か月（今月は今日まで）"
          href="/reports/sales"
          chart={<MonthlyAmountChart data={trends.sales} amountLabel="売上高" countLabel="売上件数" />}
          table={
            <MiniTable
              head={["月", "売上高（税抜）", "件数"]}
              align={["left", "right", "right"]}
              rows={[...trends.sales].reverse().map((p) => [`${p.month.replace("-", "年")}月${p.current ? "（途中）" : ""}`, formatYen(p.amount), count(p.count)])}
            />
          }
        />
        <ChartPanel
          title="月別受注推移"
          description="税抜・受注日で集計・直近12か月"
          href="/orders"
          chart={<MonthlyAmountChart data={trends.orders} amountLabel="受注金額" countLabel="受注件数" />}
          table={
            <MiniTable
              head={["月", "受注金額（税抜）", "件数"]}
              align={["left", "right", "right"]}
              rows={[...trends.orders].reverse().map((p) => [`${p.month.replace("-", "年")}月${p.current ? "（途中）" : ""}`, formatYen(p.amount), count(p.count)])}
            />
          }
        />

        <Panel
          id="notices"
          title="対応が必要な業務"
          description={notices.length > 0 ? `${notices.length}件・重要なものから表示` : undefined}
          // 広い画面では右の列に置き、隣のグラフ2段の高さに合わせて中をスクロールさせる（高さを押し広げない）
          className="max-h-[480px] lg:col-span-2 xl:col-span-1 xl:row-span-2 xl:h-0 xl:max-h-none xl:min-h-full"
          bodyClassName="overflow-y-auto"
        >
          {notices.length === 0 ? (
            <EmptyState icon={FileWarning} title="対応が必要な業務はありません" compact />
          ) : (
            <NoticeList notices={notices} />
          )}
        </Panel>

        <Panel title="生産工程別進捗率" description="生産中・指示済みの指示の良品数 ÷ 計画数" href="/production/processes" hrefLabel="工程管理へ">
          {progress.length === 0 ? (
            <EmptyState icon={Factory} title="進行中の生産指示はありません" compact />
          ) : (
            <ul className="space-y-2.5 px-4 py-3" aria-label="工程ごとの進捗率">
              {progress.map((r) => (
                <li key={r.processId} className="grid grid-cols-[5.5rem_1fr_3rem] items-center gap-x-3 gap-y-0.5 text-xs sm:grid-cols-[5.5rem_1fr_3rem_6.5rem]">
                  <span className="truncate text-foreground">{r.name}</span>
                  <span
                    className="h-2 overflow-hidden rounded-full bg-[#cce3fd]"
                    role="meter"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(r.progress * 100)}
                    aria-label={`${r.name}の進捗率`}
                  >
                    <span className="block h-full rounded-full" style={{ width: `${Math.max(r.progress > 0 ? 2 : 0, r.progress * 100)}%`, background: VIZ.series1 }} />
                  </span>
                  <span className="num text-right font-medium text-foreground">{formatPercent(r.progress, 0)}</span>
                  <span className="col-span-3 text-muted-foreground sm:col-span-1 sm:text-right">
                    {r.orders}件{r.working > 0 && `・作業中 ${r.working}`}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <ChartPanel
          title="部門別作業工数"
          description="作業実績の実作業時間・直近6か月"
          href="/work-records/summary"
          legend={<ChartLegend items={hours.departments.map((d, i) => ({ label: d.name, color: i === 0 ? VIZ.series1 : VIZ.series2 }))} />}
          chart={<DepartmentHoursChart departments={hours.departments} months={hours.months} />}
          table={
            <MiniTable
              head={["月", ...hours.departments.map((d) => d.name), "合計"]}
              align={["left", ...hours.departments.map(() => "right" as const), "right"]}
              rows={[...hours.months].reverse().map((m) => {
                const values = hours.departments.map((d) => m.hours[d.id] ?? 0);
                return [`${m.month.replace("-", "年")}月${m.current ? "（途中）" : ""}`, ...values.map((v) => `${formatNumber(v, 1)}h`), `${formatNumber(values.reduce((a, b) => a + b, 0), 1)}h`];
              })}
            />
          }
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
        <Panel title="最近の受注" href="/orders">
          {orders.length === 0 ? (
            <EmptyState title="受注はまだありません" compact />
          ) : (
            <ul className="divide-y">
              {orders.map((r) => (
                <li key={r.order.id}>
                  <Link href={`/orders/${r.order.id}`} className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 px-4 py-2 hover:bg-accent/60 focus-visible:bg-accent/60 focus-visible:outline-none">
                    <span className="min-w-0">
                      <span className="block truncate text-[13px] font-medium">{r.customerName}</span>
                      <span className="num block text-xs text-muted-foreground">
                        {r.order.number}・受注 {formatDate(r.order.orderDate, "M/d")}
                        {r.dueDate && `・納期 ${formatDate(r.dueDate, "M/d")}`}
                      </span>
                    </span>
                    <span className="flex flex-col items-end gap-1">
                      <span className="num text-[13px] font-medium">{formatYen(r.amount)}</span>
                      {r.delayed ? <StatusBadge status={{ label: "納期遅延", tone: "danger" }} /> : <StatusBadge status={SALES_ORDER_STATUS[r.status]} />}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="本日の生産予定" description={`${formatDate(today, "M月d日")}の予定に入っている工程と作業中の工程`} href="/production/schedule" hrefLabel="生産計画へ">
          {steps.length === 0 ? (
            <EmptyState icon={CalendarClock} title="本日予定の工程はありません" description="休日、または予定がすべて完了しています" compact />
          ) : (
            <ul className="max-h-[420px] divide-y overflow-y-auto">
              {steps.map((r) => (
                <li key={r.step.id}>
                  <Link href={`/production/${r.order.id}`} className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 px-4 py-2 hover:bg-accent/60 focus-visible:bg-accent/60 focus-visible:outline-none">
                    <span className="min-w-0">
                      <span className="block truncate text-[13px] font-medium">
                        {r.processName}
                        <span className="font-normal text-muted-foreground">・{r.productName}</span>
                      </span>
                      <span className="num block text-xs text-muted-foreground">
                        {r.order.number}・{stepWindow(r.step.plannedStart, r.step.plannedEnd, today)}
                        {r.assigneeName && `・${r.assigneeName}`}
                      </span>
                    </span>
                    <span className="flex flex-col items-end gap-1">
                      <span className="num text-xs text-muted-foreground">
                        {formatNumber(r.goodQty)} / {formatNumber(r.step.plannedQty)}
                      </span>
                      {r.order.status === "on_hold" ? <StatusBadge status={PRODUCTION_STATUS.on_hold} /> : <StatusBadge status={STEP_STATUS[r.step.status]} />}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="直近の入出庫" href="/inventory/transactions" className="lg:col-span-2 xl:col-span-1">
          {inventory.length === 0 ? (
            <EmptyState icon={Boxes} title="入出庫の記録はまだありません" compact />
          ) : (
            <ul className="divide-y">
              {inventory.map((r) => {
                const inbound = r.tx.quantity > 0;
                const Icon = inbound ? ArrowDownLeft : ArrowUpRight;
                return (
                  <li key={r.tx.id} className="grid grid-cols-[auto_1fr_auto] items-center gap-x-2.5 px-4 py-2">
                    <span className={cn("flex size-6 items-center justify-center rounded-full", inbound ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600")} aria-hidden>
                      <Icon className="size-3.5" />
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-[13px]">{r.itemName}</span>
                      <span className="num block truncate text-xs text-muted-foreground">
                        {INVENTORY_TX_TYPE[r.tx.type].label}・{formatDate(r.tx.datetime.slice(0, 10), "M/d")} {r.tx.datetime.slice(11, 16)}・{r.locationName}
                      </span>
                    </span>
                    <span className="num text-right text-[13px] font-medium">
                      {inbound ? "+" : "−"}
                      {formatNumber(Math.abs(r.tx.quantity), 3)}
                      <span className="ml-0.5 text-xs font-normal text-muted-foreground">{r.unit}</span>
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}
