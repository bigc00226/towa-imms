"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { CalendarDays, LogIn, LogOut } from "lucide-react";
import { toast } from "sonner";
import { DataTable, type DataTableColumn } from "@/components/common/data-table";
import { ALL, FilterSelect } from "@/components/common/filter-select";
import { StatusBadge } from "@/components/common/status-badge";
import { Combobox } from "@/components/forms/combobox";
import { employeeOptions } from "@/components/masters/options";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useUrlFilters } from "@/hooks/use-url-filters";
import { summarizeAttendance } from "@/lib/calculations/attendance";
import { formatDuration, hmToMinutes, minutesToHM } from "@/lib/calculations/time";
import { formatDate } from "@/lib/formatting";
import { cn } from "@/lib/utils";
import { dailyAttendanceRows, dayOffLabel, type DailyAttendanceRow } from "@/selectors/attendance-views";
import { ATTENDANCE_KIND_LABEL, clockIn, clockOut } from "@/services/attendance";
import { useDb, useDbStore, useRun, useToday } from "@/stores/db-store";
import type { ID } from "@/types/common";
import { DAILY_STATE, hm } from "./attendance-parts";

/** 1秒ごとに進む現在時刻（画面はブラウザでだけ描くので、サーバーとの差は出ない） */
function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

const pad = (n: number) => String(n).padStart(2, "0");

export function ClockView() {
  const run = useRun();
  const today = useToday();
  const now = useNow();
  const db = useDbStore((s) => s.db);
  const currentUserId = useDb((d) => d.settings.currentUserId);
  const [picked, setPicked] = useState<ID | null>(null);
  const employeeId = picked ?? currentUserId ?? "";
  const employee = db.employees.find((e) => e.id === employeeId && e.active);
  const record = employee ? db.attendance.find((a) => a.employeeId === employee.id && a.date === today) : undefined;
  const dayOff = dayOffLabel(db, today);
  const [holidayChoice, setHolidayChoice] = useState<boolean | null>(null);
  const holidayWork = holidayChoice ?? dayOff !== null;
  const time = `${pad(now.getHours())}:${pad(now.getMinutes())}`;

  const working = record && record.clockIn && !record.clockOut;
  const finished = record && record.clockIn && record.clockOut;
  const leave = record && !record.clockIn;
  const elapsed = working && record.clockIn ? Math.max(0, now.getHours() * 60 + now.getMinutes() - hmToMinutes(record.clockIn)) : 0;
  const summary = finished && employee ? summarizeAttendance(record, employee) : null;

  const doClockIn = () => {
    if (!employee) return;
    const result = run(clockIn, { employeeId: employee.id, date: today, time, holidayWork });
    if (result.ok) toast.success(`${employee.name} さんの${holidayWork ? "休日出勤" : "出勤"}を ${time} で登録しました`);
    else toast.error(result.error);
  };
  const doClockOut = () => {
    if (!employee || !record?.clockIn) return;
    const result = run(clockOut, { employeeId: employee.id, date: today, time });
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    const saved = useDbStore.getState().db.attendance.find((a) => a.id === record.id);
    const s = saved ? summarizeAttendance(saved, employee) : null;
    toast.success(`${employee.name} さんの退勤を ${time} で登録しました${s ? `（実働 ${formatDuration(s.workMinutes)}${s.overtimeMinutes > 0 ? `・残業 ${formatDuration(s.overtimeMinutes)}` : ""}）` : ""}`);
  };

  return (
    <>
      <PageHeader
        title="出退勤登録"
        description="社員を選んで「出勤」「退勤」を押すと、押した時刻で登録します。打刻を忘れたときや休暇は、日別勤怠から登録・修正します。"
        actions={
          <Button asChild variant="outline" size="sm">
            <Link href="/attendance">
              <CalendarDays className="size-3.5" />
              日別勤怠
            </Link>
          </Button>
        }
      />
      <div className="grid items-start gap-4 lg:grid-cols-[380px_minmax(0,1fr)]">
        <section className="rounded-lg border bg-card p-5" aria-label="打刻">
          <p className="text-sm text-muted-foreground">
            {formatDate(today, "yyyy年M月d日（E）")}
            {dayOff && <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-xs">{dayOff}</span>}
          </p>
          <p className="num mt-1 text-5xl font-semibold tracking-tight tabular-nums" aria-live="off">
            {time}
            <span className="ml-1 text-2xl text-muted-foreground">:{pad(now.getSeconds())}</span>
          </p>
          <div className="mt-5 space-y-1.5">
            <label htmlFor="clock-employee" className="block text-sm font-medium">
              社員
            </label>
            <Combobox id="clock-employee" value={employee?.id ?? ""} onChange={(v) => setPicked(v || null)} options={employeeOptions(db)} placeholder="名前・社員番号で探す" />
          </div>
          <div className="mt-4 rounded-md border bg-muted/30 px-3 py-2.5 text-sm" role="status">
            {!employee ? (
              <p className="text-muted-foreground">社員を選んでください</p>
            ) : !record ? (
              <p>
                <span className="font-medium">未出勤</span>
                <span className="ml-2 text-xs text-muted-foreground">
                  所定 {employee.workStart}〜{employee.workEnd}
                </span>
              </p>
            ) : working ? (
              <p>
                <span className="font-medium text-sky-800">勤務中</span>
                <span className="num ml-2">出勤 {record.clockIn}</span>
                <span className="num ml-2 text-xs text-muted-foreground">（{formatDuration(elapsed)} 経過）</span>
              </p>
            ) : finished ? (
              <p>
                <span className="font-medium text-emerald-800">退勤済み</span>
                <span className="num ml-2">
                  {record.clockIn}〜{record.clockOut}
                </span>
                {summary && <span className="num ml-2 text-xs text-muted-foreground">実働 {formatDuration(summary.workMinutes)}</span>}
              </p>
            ) : leave ? (
              <p>
                <span className="font-medium">{ATTENDANCE_KIND_LABEL[record.kind]}</span>
                <span className="ml-2 text-xs text-muted-foreground">の登録があります</span>
              </p>
            ) : null}
          </div>
          {employee && !record && (
            <label className="mt-3 flex items-center gap-2 text-sm">
              <Checkbox checked={holidayWork} onCheckedChange={(v) => setHolidayChoice(v === true)} />
              休日出勤として登録する
              {dayOff && <span className="text-xs text-muted-foreground">（今日は{dayOff}）</span>}
            </label>
          )}
          <div className="mt-4 grid grid-cols-2 gap-3">
            <Button type="button" size="lg" className="h-14 text-base" disabled={!employee || Boolean(record)} onClick={doClockIn}>
              <LogIn className="size-5" />
              出勤
            </Button>
            <Button type="button" size="lg" variant="outline" className="h-14 text-base" disabled={!working} onClick={doClockOut}>
              <LogOut className="size-5" />
              退勤
            </Button>
          </div>
          {leave && (
            <p className="mt-3 text-xs text-muted-foreground">
              休暇・欠勤の日に出勤したときは、
              <Link href={`/attendance?date=${today}`} className="text-primary hover:underline">
                日別勤怠
              </Link>
              で区分を直してください。
            </p>
          )}
        </section>
        <TodayBoard selectedId={employee?.id ?? null} onSelect={setPicked} now={now} />
      </div>
    </>
  );
}

function TodayBoard({ selectedId, onSelect, now }: { selectedId: ID | null; onSelect: (id: ID) => void; now: Date }) {
  const today = useToday();
  const rows = useDb((db) => dailyAttendanceRows(db, today, today));
  const departments = useDb((db) => db.departments);
  const { values, set, clear, filtered } = useUrlFilters({ dept: ALL });
  const data = useMemo(() => rows.filter((r) => values.dept === ALL || r.employee.departmentId === values.dept), [rows, values.dept]);
  const counts = useMemo(() => {
    let working = 0;
    let done = 0;
    let leave = 0;
    let none = 0;
    for (const r of data) {
      if (r.state === "勤務中") working += 1;
      else if (r.record?.clockOut) done += 1;
      else if (r.record && !r.record.clockIn) leave += 1;
      else if (!r.record) none += 1;
    }
    return { working, done, leave, none };
  }, [data]);
  const nowMinutes = now.getHours() * 60 + now.getMinutes();

  const columns: DataTableColumn<DailyAttendanceRow>[] = [
    {
      id: "employee",
      header: "社員",
      cell: (r) => (
        <div className="leading-tight">
          <p className="whitespace-nowrap">{r.employee.name}</p>
          <p className="num text-[11px] text-muted-foreground">{r.employee.code}</p>
        </div>
      ),
      sortValue: (r) => r.employee.code,
      csv: (r) => r.employee.name,
    },
    { id: "dept", header: "部署", cell: (r) => <span className="line-clamp-1 text-muted-foreground">{r.departmentName}</span>, sortValue: (r) => r.departmentName, hideBelow: "md" },
    {
      id: "state",
      header: "状態",
      cell: (r) => {
        // 所定の始業時刻を過ぎても出勤していない人は「未出勤」と分かるようにする
        const notYet = !r.record && r.state === "未登録";
        return notYet ? <StatusBadge status={{ label: nowMinutes > hmToMinutes(r.employee.workStart) ? "未出勤" : "出勤前", tone: nowMinutes > hmToMinutes(r.employee.workStart) ? "warning" : "muted" }} /> : <StatusBadge status={r.record?.clockOut && r.state !== "休日出勤" ? { label: "退勤", tone: "success" } : DAILY_STATE[r.state]} />;
      },
      sortValue: (r) => r.state,
      csv: (r) => r.state,
    },
    { id: "in", header: "出勤", cell: (r) => <span className="num">{r.record?.clockIn ?? "—"}</span>, sortValue: (r) => r.record?.clockIn ?? "99:99" },
    { id: "out", header: "退勤", cell: (r) => <span className="num">{r.record?.clockOut ?? "—"}</span>, sortValue: (r) => r.record?.clockOut ?? "99:99" },
    { id: "work", header: "実働・経過", align: "right", cell: (r) => <span className="num text-muted-foreground">{r.record?.clockOut ? hm(r.summary?.workMinutes) : r.state === "勤務中" && r.record?.clockIn ? `${formatDuration(Math.max(0, nowMinutes - hmToMinutes(r.record.clockIn)))} 経過` : "—"}</span>, sortValue: (r) => r.summary?.workMinutes ?? 0, hideBelow: "lg" },
  ];

  return (
    <section aria-label="本日の出勤状況">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold">本日の出勤状況</h2>
        <p className="text-xs text-muted-foreground">
          勤務中 <span className="num font-medium text-foreground">{counts.working}</span>人・退勤 <span className="num font-medium text-foreground">{counts.done}</span>人・休暇など <span className="num font-medium text-foreground">{counts.leave}</span>人・未出勤 <span className="num font-medium text-foreground">{counts.none}</span>人
        </p>
      </div>
      <DataTable
        data={data}
        columns={columns}
        getRowId={(r) => r.employee.id}
        searchText={(r) => [r.employee.name, r.employee.kana, r.employee.code, r.departmentName].join(" ")}
        searchPlaceholder="名前・社員番号・部署"
        filters={<FilterSelect label="部署" value={values.dept} onChange={(v) => set("dept", v)} options={departments.filter((d) => d.active).map((d) => ({ value: d.id, label: d.name }))} />}
        filtered={filtered}
        onClearFilters={clear}
        initialSort={{ id: "employee" }}
        onRowClick={(r) => onSelect(r.employee.id)}
        selectedRowId={selectedId ?? undefined}
        pageSize={50}
        unit="人"
        empty={{ title: "在籍している社員がいません" }}
        csv={{ fileName: "本日の出勤状況", extra: [{ header: "社員番号", value: (r) => r.employee.code }, { header: "部署", value: (r) => r.departmentName }] }}
      />
      <p className={cn("mt-2 text-xs text-muted-foreground")}>行を押すと、その社員を打刻の欄で選びます。時刻は {minutesToHM(nowMinutes)} 現在。</p>
    </section>
  );
}
