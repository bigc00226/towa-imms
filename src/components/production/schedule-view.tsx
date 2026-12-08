"use client";

import { useMemo } from "react";
import Link from "next/link";
import { addDays, format, startOfWeek } from "date-fns";
import { ja } from "date-fns/locale";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { EmptyState } from "@/components/common/empty-state";
import { ALL, FilterSelect } from "@/components/common/filter-select";
import { ProgressBar } from "@/components/common/progress-bar";
import { StatusBadge } from "@/components/common/status-badge";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { useUrlFilters } from "@/hooks/use-url-filters";
import { hmToMinutes } from "@/lib/calculations/time";
import { daysBetween, holidayName, isBusinessDay, isValidISODate, parseDate, toISODate } from "@/lib/dates";
import { formatDate, formatDateTime, formatNumber } from "@/lib/formatting";
import { PRIORITY, STEP_STATUS } from "@/lib/status";
import { cn } from "@/lib/utils";
import { isOpenProduction, isStepDelayed, productionOrderRows, stepActualsIndex, type ProductionOrderRow } from "@/selectors/production-views";
import { useDb, useDbStore, useToday } from "@/stores/db-store";
import type { ProcessStep } from "@/types/transactions";

const DAY_START = 8 * 60 + 30;
const DAY_LENGTH = 9 * 60;

/** 日時を、期間の始まりからの日数（小数）にする。就業時間 8:30〜17:30 を1日の幅に広げる */
function position(from: string, datetime: string): number {
  const day = daysBetween(from, datetime.slice(0, 10));
  const minutes = hmToMinutes(datetime.slice(11, 16));
  return day + Math.min(1, Math.max(0, (minutes - DAY_START) / DAY_LENGTH));
}

const BAR_TONE: Record<ProcessStep["status"], string> = {
  completed: "bg-emerald-600/85 text-white",
  in_progress: "bg-indigo-600 text-white",
  pending: "bg-sky-100 text-sky-900 ring-1 ring-inset ring-sky-300",
  on_hold: "bg-amber-200 text-amber-950",
};

export function ScheduleView() {
  const today = useToday();
  const rows = useDb((db) => productionOrderRows(db, today));
  const actuals = useDb((db) => stepActualsIndex(db));
  const db = useDbStore((s) => s.db);
  const { values, set, clear, filtered } = useUrlFilters({ from: "", weeks: ALL, status: "open", process: ALL, assignee: ALL });

  const thisWeek = toISODate(startOfWeek(parseDate(today), { weekStartsOn: 1 }));
  const from = values.from && isValidISODate(values.from) ? values.from : thisWeek;
  const weeks = values.weeks === "4" ? 4 : 2;
  const totalDays = weeks * 7;
  const to = toISODate(addDays(parseDate(from), totalDays - 1));
  const holidays = useMemo(() => new Set(db.settings.companyHolidays), [db.settings.companyHolidays]);
  const days = useMemo(
    () =>
      Array.from({ length: totalDays }, (_, i) => {
        const d = addDays(parseDate(from), i);
        const iso = toISODate(d);
        return { iso, date: d, business: isBusinessDay(d, holidays), holiday: holidayName(d) ?? (holidays.has(iso) ? "会社休日" : null) };
      }),
    [from, totalDays, holidays],
  );

  const visible = useMemo(
    () =>
      rows
        .filter((r) => {
          if (r.order.status === "cancelled") return false;
          if (values.status === "open" && !isOpenProduction(r.order)) return false;
          const first = r.order.steps[0];
          const last = r.order.steps[r.order.steps.length - 1];
          if (!first || !last) return false;
          const start = first.plannedStart.slice(0, 10) < r.order.plannedStart ? first.plannedStart.slice(0, 10) : r.order.plannedStart;
          const end = last.plannedEnd.slice(0, 10) > r.order.plannedEnd ? last.plannedEnd.slice(0, 10) : r.order.plannedEnd;
          if (end < from || start > to) return false;
          if (values.process !== ALL && !r.order.steps.some((s) => s.processId === values.process)) return false;
          if (values.assignee !== ALL && !r.order.steps.some((s) => s.assigneeId === values.assignee)) return false;
          return true;
        })
        .sort((a, b) => (a.order.steps[0]?.plannedStart ?? "").localeCompare(b.order.steps[0]?.plannedStart ?? "") || a.order.number.localeCompare(b.order.number)),
    [rows, values, from, to],
  );

  const shift = (delta: number) => set("from", toISODate(addDays(parseDate(from), delta * 7)));
  const todayPos = today >= from && today <= to ? daysBetween(from, today) : null;
  const dayWidth = weeks === 2 ? 56 : 32;
  const gridWidth = dayWidth * totalDays;
  const processOptions = useMemo(() => [...db.processes].sort((a, b) => a.sortOrder - b.sortOrder).map((p) => ({ value: p.id, label: p.name })), [db.processes]);
  const assigneeOptions = useMemo(() => {
    const used = new Set(rows.flatMap((r) => r.order.steps.map((s) => s.assigneeId)));
    return db.employees.filter((e) => used.has(e.id)).map((e) => ({ value: e.id, label: e.name }));
  }, [db.employees, rows]);

  return (
    <>
      <PageHeader title="生産スケジュール" description="生産指示の工程の予定を日程表で表示します。棒は工程の予定期間（就業時間 8:30〜17:30 を1日の幅で表示）、◆は受注の確定納期です。棒を選ぶと生産指示の詳細を開きます。" />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1">
          <Button variant="outline" size="icon-sm" onClick={() => shift(-1)} aria-label="前の週へ">
            <ChevronLeft className="size-4" />
          </Button>
          <Button variant="outline" size="sm" onClick={() => set("from", "")} disabled={from === thisWeek}>
            <CalendarDays className="size-3.5" />
            今週
          </Button>
          <Button variant="outline" size="icon-sm" onClick={() => shift(1)} aria-label="次の週へ">
            <ChevronRight className="size-4" />
          </Button>
        </div>
        <p className="num text-sm font-medium" aria-live="polite">
          {formatDate(from, "yyyy年M月d日")}〜{formatDate(to, "M月d日")}
        </p>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <FilterSelect label="期間" value={values.weeks} onChange={(v) => set("weeks", v)} allLabel="2週間" options={[{ value: "4", label: "4週間" }]} />
          <FilterSelect label="状態" value={values.status} onChange={(v) => set("status", v)} allLabel="完了を含む" options={[{ value: "open", label: "進行中のみ" }]} />
          <FilterSelect label="工程" value={values.process} onChange={(v) => set("process", v)} options={processOptions} />
          <FilterSelect label="担当" value={values.assignee} onChange={(v) => set("assignee", v)} options={assigneeOptions} />
          {filtered && (
            <Button variant="ghost" size="sm" onClick={clear}>
              条件をクリア
            </Button>
          )}
        </div>
      </div>

      <Legend />

      {visible.length === 0 ? (
        <div className="rounded-lg border bg-card">
          <EmptyState icon={CalendarDays} title="この期間の予定はありません" description="期間を移動するか、絞り込みの条件を変えてください。" />
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card" role="region" aria-label="生産スケジュールの日程表" tabIndex={0}>
          <div style={{ width: 280 + gridWidth }} className="text-sm">
            {/* 日付の見出し */}
            <div className="sticky top-0 z-20 flex border-b bg-muted/70 text-xs text-muted-foreground backdrop-blur">
              <div className="sticky left-0 z-10 w-[280px] shrink-0 border-r bg-muted px-3 py-2 font-medium">生産指示</div>
              <div className="flex" style={{ width: gridWidth }}>
                {days.map((d) => (
                  <div
                    key={d.iso}
                    title={d.holiday ?? undefined}
                    className={cn("shrink-0 border-r py-1 text-center last:border-r-0", !d.business && "bg-slate-200/60", d.iso === today && "bg-primary/10 font-semibold text-primary")}
                    style={{ width: dayWidth }}
                  >
                    <p className="num leading-tight">{weeks === 2 || d.date.getDate() === 1 || d.date.getDay() === 1 ? format(d.date, "M/d") : format(d.date, "d")}</p>
                    <p className={cn("leading-tight", d.date.getDay() === 0 && "text-red-700", d.date.getDay() === 6 && "text-sky-700")}>{format(d.date, "E", { locale: ja })}</p>
                  </div>
                ))}
              </div>
            </div>
            {visible.map((r) => (
              <GanttRow key={r.order.id} row={r} from={from} totalDays={totalDays} gridWidth={gridWidth} dayWidth={dayWidth} days={days} todayPos={todayPos} today={today} actuals={actuals} highlightProcess={values.process} highlightAssignee={values.assignee} />
            ))}
          </div>
        </div>
      )}
      <p className="mt-2 text-xs text-muted-foreground">{formatNumber(visible.length)}件の生産指示。工程の担当・日程は生産指示の詳細画面の「担当・日程」で変更できます。</p>
    </>
  );
}

function Legend() {
  return (
    <ul className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-label="凡例">
      {(["pending", "in_progress", "completed"] as const).map((s) => (
        <li key={s} className="flex items-center gap-1.5">
          <span className={cn("inline-block h-3 w-6 rounded-sm", BAR_TONE[s])} aria-hidden />
          {STEP_STATUS[s].label}
        </li>
      ))}
      <li className="flex items-center gap-1.5">
        <span className="inline-block h-3 w-6 rounded-sm bg-sky-100 ring-2 ring-red-600 ring-inset" aria-hidden />
        予定を過ぎて未完了
      </li>
      <li className="flex items-center gap-1.5">
        <span className="text-amber-600" aria-hidden>
          ◆
        </span>
        受注の確定納期
      </li>
      <li className="flex items-center gap-1.5">
        <span className="inline-block h-3 w-0.5 bg-red-500" aria-hidden />
        今日
      </li>
    </ul>
  );
}

function GanttRow({
  row,
  from,
  totalDays,
  gridWidth,
  dayWidth,
  days,
  todayPos,
  today,
  actuals,
  highlightProcess,
  highlightAssignee,
}: {
  row: ProductionOrderRow;
  from: string;
  totalDays: number;
  gridWidth: number;
  dayWidth: number;
  days: { iso: string; business: boolean }[];
  todayPos: number | null;
  today: string;
  actuals: Map<string, { goodQty: number }>;
  highlightProcess: string;
  highlightAssignee: string;
}) {
  const db = useDbStore((s) => s.db);
  const order = row.order;
  const duePos = row.dueDate && row.dueDate >= from && daysBetween(from, row.dueDate) < totalDays ? daysBetween(from, row.dueDate) + 0.5 : null;
  return (
    <div className="flex border-b last:border-b-0 hover:bg-accent/30">
      <div className="sticky left-0 z-10 w-[280px] shrink-0 border-r bg-card px-3 py-1.5">
        <div className="flex items-center gap-2">
          <Link href={`/production/${order.id}`} className="num text-[13px] font-medium hover:text-primary hover:underline">
            {order.number}
          </Link>
          {order.priority === "urgent" || order.priority === "high" ? <StatusBadge status={PRIORITY[order.priority]} className="h-4 px-1.5 text-[10px]" /> : null}
          {row.delayed && <span className="text-[11px] font-medium text-red-700">遅れ</span>}
        </div>
        <p className="line-clamp-1 text-xs text-muted-foreground">
          {row.productName}・{formatNumber(order.quantity)}
          {row.unit}
        </p>
        <ProgressBar value={row.progress} label={`${order.number} の進捗`} className="mt-0.5" tone={row.delayed ? "danger" : order.status === "completed" ? "success" : "default"} />
      </div>
      <div className="relative" style={{ width: gridWidth, minHeight: 64 }}>
        {/* 休日の背景 */}
        {days.map((d, i) => (
          <div key={d.iso} className={cn("absolute inset-y-0 border-r border-border/50", !d.business && "bg-slate-100")} style={{ left: i * dayWidth, width: dayWidth }} aria-hidden />
        ))}
        {todayPos !== null && <div className="absolute inset-y-0 z-[1] w-0.5 bg-red-500/70" style={{ left: `${((todayPos + 0.5) / totalDays) * 100}%` }} aria-hidden />}
        {order.steps.map((step) => {
          const start = Math.max(0, position(from, step.plannedStart));
          const end = Math.min(totalDays, position(from, step.plannedEnd));
          if (end <= 0 || start >= totalDays || end < start) return null;
          const name = db.processes.find((p) => p.id === step.processId)?.name ?? "";
          const assignee = db.employees.find((e) => e.id === step.assigneeId)?.name ?? "未定";
          const late = isOpenProduction(order) && isStepDelayed(step, today);
          const dim = (highlightProcess !== ALL && step.processId !== highlightProcess) || (highlightAssignee !== ALL && step.assigneeId !== highlightAssignee);
          const width = Math.max(((end - start) / totalDays) * 100, (6 / gridWidth) * 100);
          const good = actuals.get(step.id)?.goodQty ?? 0;
          const label = `${order.number} 工程${step.seq} ${name}（${assignee}）予定 ${formatDateTime(step.plannedStart)}〜${formatDateTime(step.plannedEnd)}・${STEP_STATUS[step.status].label}・良品 ${good}／${step.plannedQty}${late ? "・予定を過ぎています" : ""}`;
          return (
            <Link
              key={step.id}
              href={`/production/${order.id}`}
              title={label}
              aria-label={label}
              className={cn(
                "absolute top-[22px] z-[2] flex h-6 items-center overflow-hidden rounded px-1 text-[11px] leading-none font-medium whitespace-nowrap shadow-sm transition-opacity hover:brightness-95 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                BAR_TONE[step.status],
                late && "ring-2 ring-red-600 ring-inset",
                dim && "opacity-25",
              )}
              style={{ left: `${(start / totalDays) * 100}%`, width: `calc(${width}% - 2px)` }}
            >
              <span className="truncate">{name}</span>
            </Link>
          );
        })}
        {duePos !== null && (
          <span className="absolute top-[4px] z-[3] -translate-x-1/2 text-sm leading-none text-amber-600" style={{ left: `${(duePos / totalDays) * 100}%` }} title={`受注の確定納期 ${formatDate(row.dueDate)}`} aria-label={`受注の確定納期 ${formatDate(row.dueDate)}`}>
            ◆
          </span>
        )}
      </div>
    </div>
  );
}
