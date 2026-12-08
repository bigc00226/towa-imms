"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { CalendarDays, ChevronLeft, ChevronRight, Download, Pencil, Plus } from "lucide-react";
import { Callout } from "@/components/common/callout";
import { DataTable, type DataTableColumn } from "@/components/common/data-table";
import { ALL, FilterSelect } from "@/components/common/filter-select";
import { Stat, StatGrid } from "@/components/common/stat";
import { StatusBadge } from "@/components/common/status-badge";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useUrlFilters } from "@/hooks/use-url-filters";
import { formatDuration } from "@/lib/calculations/time";
import { csvFileName, downloadText, toCsv } from "@/lib/csv";
import { parseDate, toISODate, toYearMonth } from "@/lib/dates";
import { formatDateShort, formatYearMonth } from "@/lib/formatting";
import { cn } from "@/lib/utils";
import { employeeMonthDays, monthlyAttendanceRows, type EmployeeDayRow, type MonthlyAttendanceRow } from "@/selectors/attendance-views";
import { ATTENDANCE_KIND_LABEL } from "@/services/attendance";
import { useDb, useDbStore, useToday } from "@/stores/db-store";
import type { ID } from "@/types/common";
import type { Attendance } from "@/types/transactions";
import { AttendanceDialog, DAILY_STATE, hm, hours } from "./attendance-parts";

/** 36協定の原則の上限（月45時間） */
const OVERTIME_LIMIT_MINUTES = 45 * 60;
/** 上限に近づいた目安（月36時間＝上限の8割） */
const OVERTIME_WATCH_MINUTES = 36 * 60;

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

function shiftMonth(month: string, delta: number): string {
  const d = parseDate(`${month}-01`);
  d.setMonth(d.getMonth() + delta);
  return toYearMonth(toISODate(d));
}

function overtimeTone(minutes: number): string | undefined {
  if (minutes > OVERTIME_LIMIT_MINUTES) return "font-semibold text-red-700";
  if (minutes >= OVERTIME_WATCH_MINUTES) return "font-medium text-amber-700";
  return undefined;
}

export function MonthlyAttendanceView() {
  const today = useToday();
  const thisMonth = toYearMonth(today);
  const monthFilter = useUrlFilters({ month: "" });
  const month = MONTH_RE.test(monthFilter.values.month) ? monthFilter.values.month : thisMonth;
  const { values, set, clear, filtered } = useUrlFilters({ dept: ALL, check: ALL });
  const rows = useDb((db) => monthlyAttendanceRows(db, month, today));
  const departments = useDb((db) => db.departments);
  const [openId, setOpenId] = useState<ID | null>(null);

  const inDept = useMemo(() => rows.filter((r) => values.dept === ALL || r.employee.departmentId === values.dept), [rows, values.dept]);
  const data = useMemo(
    () =>
      inDept.filter((r) => {
        if (values.check === "over") return r.overtimeMinutes > OVERTIME_LIMIT_MINUTES;
        if (values.check === "watch") return r.overtimeMinutes >= OVERTIME_WATCH_MINUTES;
        if (values.check === "attention") return r.missing > 0 || r.unrecorded > 0;
        return true;
      }),
    [inDept, values.check],
  );
  const totals = useMemo(() => {
    const t = { workDays: 0, holidayWorkDays: 0, paidLeave: 0, specialLeave: 0, absence: 0, lateCount: 0, earlyCount: 0, workMinutes: 0, overtimeMinutes: 0, lateNightMinutes: 0, missing: 0, unrecorded: 0 };
    for (const r of data) for (const k of Object.keys(t) as (keyof typeof t)[]) t[k] += r[k];
    return t;
  }, [data]);
  const over = inDept.filter((r) => r.overtimeMinutes > OVERTIME_LIMIT_MINUTES);
  const watch = inDept.filter((r) => r.overtimeMinutes >= OVERTIME_WATCH_MINUTES && r.overtimeMinutes <= OVERTIME_LIMIT_MINUTES);
  const deptWork = inDept.reduce((s, r) => s + r.workMinutes, 0);
  const deptOvertime = inDept.reduce((s, r) => s + r.overtimeMinutes, 0);
  const attention = inDept.filter((r) => r.missing > 0 || r.unrecorded > 0);

  const goTo = (next: string) => monthFilter.set("month", next === thisMonth ? "" : next);

  const columns: DataTableColumn<MonthlyAttendanceRow>[] = [
    {
      id: "employee",
      header: "社員",
      cell: (r) => (
        <div className="leading-tight">
          <p className="whitespace-nowrap font-medium">{r.employee.name}</p>
          <p className="num text-[11px] text-muted-foreground">{r.employee.code}</p>
        </div>
      ),
      sortValue: (r) => r.employee.code,
      csv: (r) => r.employee.name,
    },
    { id: "dept", header: "部署", cell: (r) => <span className="line-clamp-1 text-muted-foreground">{r.departmentName}</span>, sortValue: (r) => r.departmentName, hideBelow: "lg" },
    { id: "workDays", header: "出勤", align: "right", cell: (r) => <span className="num">{r.workDays}日</span>, sortValue: (r) => r.workDays, csv: (r) => r.workDays, csvHeader: "出勤日数" },
    { id: "holidayWork", header: "休出", align: "right", cell: (r) => <span className="num text-muted-foreground">{r.holidayWorkDays || "—"}</span>, sortValue: (r) => r.holidayWorkDays, csv: (r) => r.holidayWorkDays, csvHeader: "休日出勤日数", hideBelow: "md" },
    { id: "leave", header: "有給・特休", align: "right", cell: (r) => <span className="num text-muted-foreground">{r.paidLeave + r.specialLeave > 0 ? `${r.paidLeave}・${r.specialLeave}` : "—"}</span>, sortValue: (r) => r.paidLeave + r.specialLeave, csv: (r) => r.paidLeave, csvHeader: "有給休暇日数", hideBelow: "md" },
    { id: "absence", header: "欠勤", align: "right", cell: (r) => <span className={cn("num", r.absence > 0 ? "text-red-700" : "text-muted-foreground")}>{r.absence || "—"}</span>, sortValue: (r) => r.absence, csv: (r) => r.absence, csvHeader: "欠勤日数", hideBelow: "md" },
    { id: "lateEarly", header: "遅刻・早退", align: "right", cell: (r) => <span className={cn("num", r.lateCount + r.earlyCount > 0 ? "text-amber-700" : "text-muted-foreground")}>{r.lateCount + r.earlyCount > 0 ? `${r.lateCount}・${r.earlyCount}` : "—"}</span>, sortValue: (r) => r.lateCount + r.earlyCount, csv: (r) => r.lateCount, csvHeader: "遅刻回数", hideBelow: "lg" },
    { id: "work", header: "実働", align: "right", cell: (r) => <span className="num">{hm(r.workMinutes)}</span>, sortValue: (r) => r.workMinutes, csv: (r) => hours(r.workMinutes), csvHeader: "実働（時間）" },
    { id: "overtime", header: "残業", align: "right", cell: (r) => <span className={cn("num", overtimeTone(r.overtimeMinutes))}>{hm(r.overtimeMinutes)}</span>, sortValue: (r) => r.overtimeMinutes, csv: (r) => hours(r.overtimeMinutes), csvHeader: "残業（時間）" },
    { id: "night", header: "深夜", align: "right", cell: (r) => <span className="num text-muted-foreground">{hm(r.lateNightMinutes)}</span>, sortValue: (r) => r.lateNightMinutes, csv: (r) => hours(r.lateNightMinutes), csvHeader: "深夜（時間）", hideBelow: "xl" },
    {
      id: "attention",
      header: "要確認",
      align: "right",
      cell: (r) => (r.missing + r.unrecorded > 0 ? <span className="num text-xs font-medium text-red-700">{[r.missing > 0 ? `打刻漏れ${r.missing}` : "", r.unrecorded > 0 ? `未登録${r.unrecorded}` : ""].filter(Boolean).join("・")}</span> : <span className="text-muted-foreground">—</span>),
      sortValue: (r) => r.missing + r.unrecorded,
      csv: (r) => r.missing,
      csvHeader: "打刻漏れ日数",
      hideBelow: "sm",
    },
  ];

  return (
    <>
      <PageHeader
        title="月別勤怠集計"
        description="社員ごとの1か月の出勤日数・実働・残業を集計します。行を押すと日ごとの勤怠を開き、その場で修正できます。残業は法定（1日8時間）を超えた時間と休日出勤の時間です。"
        actions={
          <Button asChild variant="outline" size="sm">
            <Link href="/attendance">
              <CalendarDays className="size-3.5" />
              日別勤怠
            </Link>
          </Button>
        }
      />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1">
          <Button variant="outline" size="icon-sm" onClick={() => goTo(shiftMonth(month, -1))} aria-label="前の月へ">
            <ChevronLeft className="size-4" />
          </Button>
          <Button variant="outline" size="sm" onClick={() => goTo(thisMonth)} disabled={month === thisMonth}>
            今月
          </Button>
          <Button variant="outline" size="icon-sm" onClick={() => goTo(shiftMonth(month, 1))} disabled={month >= thisMonth} aria-label="次の月へ">
            <ChevronRight className="size-4" />
          </Button>
        </div>
        <Input type="month" value={month} max={thisMonth} onChange={(e) => MONTH_RE.test(e.target.value) && e.target.value <= thisMonth && goTo(e.target.value)} className="num h-8 w-40" aria-label="集計する月" />
        <p className="num text-sm font-medium" aria-live="polite">
          {formatYearMonth(month)}
          {month === thisMonth && <span className="ml-2 text-xs font-normal text-muted-foreground">（{formatDateShort(today)}までの集計）</span>}
        </p>
      </div>
      {over.length > 0 && (
        <Callout tone="danger" title={`残業が月45時間を超えた社員が ${over.length}人 います`} className="mb-3" action={values.check !== "over" ? <Button size="sm" variant="outline" onClick={() => set("check", "over")}>この社員だけ表示</Button> : undefined}>
          {over.map((r) => `${r.employee.name}（${formatDuration(r.overtimeMinutes)}）`).join("・")}。36協定の原則の上限です。業務の割り振りを見直してください。
        </Callout>
      )}
      {over.length === 0 && watch.length > 0 && (
        <Callout tone="warning" title={`残業が月36時間を超えた社員が ${watch.length}人 います`} className="mb-3">
          {watch.map((r) => `${r.employee.name}（${formatDuration(r.overtimeMinutes)}）`).join("・")}。月45時間の上限に近づいています。
        </Callout>
      )}
      <StatGrid className="mb-4">
        <Stat label="実働の合計" value={formatDuration(deptWork)} note={`${inDept.length}人・1人平均 ${formatDuration(inDept.length ? Math.round(deptWork / inDept.length) : 0)}`} />
        <Stat label="残業の合計" value={formatDuration(deptOvertime)} note={`1人平均 ${formatDuration(inDept.length ? Math.round(deptOvertime / inDept.length) : 0)}`} />
        <Stat label="月45時間超え" value={`${over.length}人`} tone={over.length > 0 ? "danger" : "default"} note={watch.length > 0 ? `36時間以上 ${watch.length}人` : "36時間以上の人はいません"} />
        <Stat label="要確認" value={`${attention.length}人`} tone={attention.length > 0 ? "warning" : "default"} note={attention.length > 0 ? "打刻漏れ・未登録の日があります" : "打刻漏れ・未登録はありません"} />
      </StatGrid>
      <DataTable
        data={data}
        columns={columns}
        getRowId={(r) => r.employee.id}
        searchText={(r) => [r.employee.name, r.employee.kana, r.employee.code, r.departmentName].join(" ")}
        searchPlaceholder="名前・社員番号・部署"
        filters={
          <>
            <FilterSelect label="部署" value={values.dept} onChange={(v) => set("dept", v)} options={departments.filter((d) => d.active).map((d) => ({ value: d.id, label: d.name }))} />
            <FilterSelect
              label="確認"
              value={values.check}
              onChange={(v) => set("check", v)}
              allLabel="すべての社員"
              options={[
                { value: "over", label: "残業 45時間超え" },
                { value: "watch", label: "残業 36時間以上" },
                { value: "attention", label: "打刻漏れ・未登録あり" },
              ]}
            />
          </>
        }
        filtered={filtered}
        onClearFilters={clear}
        initialSort={{ id: "employee" }}
        onRowClick={(r) => setOpenId(r.employee.id)}
        selectedRowId={openId}
        pageSize={50}
        unit="人"
        empty={filtered ? { title: "条件に合う社員がいません" } : { title: "この月に在籍している社員がいません" }}
        footer={
          <div className="flex flex-wrap justify-end gap-x-6 gap-y-1 text-xs text-muted-foreground">
            <span>
              出勤 <span className="num font-medium text-foreground">{totals.workDays}日</span>
            </span>
            <span>
              休日出勤 <span className="num text-foreground">{totals.holidayWorkDays}日</span>
            </span>
            <span>
              有給 <span className="num text-foreground">{totals.paidLeave}日</span>
            </span>
            <span>
              欠勤 <span className="num text-foreground">{totals.absence}日</span>
            </span>
            <span>
              実働 <span className="num font-medium text-foreground">{formatDuration(totals.workMinutes)}</span>
            </span>
            <span>
              残業 <span className="num font-medium text-foreground">{formatDuration(totals.overtimeMinutes)}</span>
            </span>
          </div>
        }
        csv={{
          fileName: `月別勤怠_${month.replace("-", "")}`,
          extra: [
            { header: "対象月", value: () => month },
            { header: "社員番号", value: (r) => r.employee.code },
            { header: "部署", value: (r) => r.departmentName },
            { header: "特別休暇日数", value: (r) => r.specialLeave },
            { header: "早退回数", value: (r) => r.earlyCount },
            { header: "未登録日数", value: (r) => r.unrecorded },
          ],
        }}
      />
      <EmployeeMonthSheet employeeId={openId} month={month} onClose={() => setOpenId(null)} />
    </>
  );
}

type DialogState = { record: Attendance } | { date: string } | null;

/** 社員の1か月の日ごとの勤怠（横から開く） */
function EmployeeMonthSheet({ employeeId, month, onClose }: { employeeId: ID | null; month: string; onClose: () => void }) {
  const today = useToday();
  const employee = useDb((db) => db.employees.find((e) => e.id === employeeId));
  const db = useDbStore((s) => s.db);
  const days = useMemo(() => (employeeId ? employeeMonthDays(db, employeeId, month) : []), [db, employeeId, month]);
  const row = useDb((d) => monthlyAttendanceRows(d, month, today).find((r) => r.employee.id === employeeId));
  const [dialog, setDialog] = useState<DialogState>(null);

  const download = () => {
    if (!employee) return;
    const headers = ["日付", "休日", "区分", "状態", "出勤", "退勤", "休憩（分）", "実働（時間）", "残業（時間）", "深夜（時間）", "遅刻（分）", "早退（分）", "備考"];
    const lines = days.map((d) => [d.date, d.dayOff ?? "", d.record ? ATTENDANCE_KIND_LABEL[d.record.kind] : "", d.summary?.status ?? "", d.record?.clockIn ?? "", d.record?.clockOut ?? "", d.record?.clockIn ? d.record.breakMinutes : "", hours(d.summary?.workMinutes ?? 0), hours(d.summary?.overtimeMinutes ?? 0), hours(d.summary?.lateNightMinutes ?? 0), d.summary?.lateMinutes ?? 0, d.summary?.earlyLeaveMinutes ?? 0, d.record?.note ?? ""]);
    downloadText(csvFileName(`勤怠_${employee.code}_${employee.name}_${month.replace("-", "")}`, today), toCsv(headers, lines));
  };

  const dayState = (d: EmployeeDayRow) => {
    if (d.record) return d.record.clockIn && !d.record.clockOut ? (d.date === today ? DAILY_STATE["勤務中"] : DAILY_STATE["打刻漏れ"]) : DAILY_STATE[d.summary!.status];
    if (d.dayOff || d.date > today || (employee && d.date < employee.hireDate)) return null;
    return DAILY_STATE["未登録"];
  };

  return (
    <Sheet open={Boolean(employeeId)} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="gap-0 overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-2xl">
        <SheetHeader className="border-b">
          <SheetTitle>
            {employee?.name ?? ""} さんの勤怠（{formatYearMonth(month)}）
          </SheetTitle>
          <SheetDescription>{row ? `出勤 ${row.workDays + row.holidayWorkDays}日・実働 ${formatDuration(row.workMinutes)}・残業 ${formatDuration(row.overtimeMinutes)}` : ""}</SheetDescription>
        </SheetHeader>
        <div className="flex items-center justify-between gap-2 px-4 pt-3">
          <p className="text-xs text-muted-foreground">
            所定 {employee?.workStart}〜{employee?.workEnd}・休憩 {employee?.breakMinutes}分
          </p>
          <Button size="sm" variant="outline" onClick={download}>
            <Download className="size-3.5" />
            CSV
          </Button>
        </div>
        <div className="p-4">
          <table className="w-full text-sm">
            <thead className="bg-muted/60 text-xs text-muted-foreground">
              <tr>
                <th className="px-2 py-1.5 text-left font-medium">日付</th>
                <th className="px-2 py-1.5 text-left font-medium">状態</th>
                <th className="px-2 py-1.5 text-left font-medium">出勤〜退勤</th>
                <th className="px-2 py-1.5 text-right font-medium">実働</th>
                <th className="px-2 py-1.5 text-right font-medium">残業</th>
                <th className="w-20 px-2 py-1.5">
                  <span className="sr-only">操作</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {days.map((d) => {
                const state = dayState(d);
                const canAdd = !d.record && employee && d.date >= employee.hireDate;
                return (
                  <tr key={d.date} className={cn(d.dayOff && "bg-muted/30", state?.label === "打刻漏れ" && "bg-red-50/60")}>
                    <td className="num px-2 py-1.5 whitespace-nowrap">
                      <span className={cn(d.dayOff && "text-muted-foreground")}>{formatDateShort(d.date)}</span>
                      {d.dayOff && !d.dayOff.endsWith("曜日") && <span className="ml-1 text-[11px] text-muted-foreground">{d.dayOff}</span>}
                    </td>
                    <td className="px-2 py-1.5">{state ? <StatusBadge status={state} /> : <span className="text-xs text-muted-foreground">{d.dayOff ? "休日" : ""}</span>}</td>
                    <td className="num px-2 py-1.5 whitespace-nowrap">{d.record?.clockIn ? `${d.record.clockIn}〜${d.record.clockOut ?? ""}` : "—"}</td>
                    <td className="num px-2 py-1.5 text-right">{hm(d.summary?.workMinutes)}</td>
                    <td className="num px-2 py-1.5 text-right">{hm(d.summary?.overtimeMinutes)}</td>
                    <td className="px-2 py-1 text-right">
                      {d.record ? (
                        <Button size="icon-xs" variant="ghost" onClick={() => setDialog({ record: d.record! })} aria-label={`${formatDateShort(d.date)} の勤怠を修正`}>
                          <Pencil className="size-3.5" />
                        </Button>
                      ) : canAdd ? (
                        <Button size="icon-xs" variant="ghost" onClick={() => setDialog({ date: d.date })} aria-label={`${formatDateShort(d.date)} の勤怠を登録`}>
                          <Plus className="size-3.5" />
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {dialog && employee && <AttendanceDialog {...("record" in dialog ? { record: dialog.record } : { employeeId: employee.id, date: dialog.date, lockEmployee: true })} onClose={() => setDialog(null)} />}
      </SheetContent>
    </Sheet>
  );
}
