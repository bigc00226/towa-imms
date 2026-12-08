"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { CalendarDays, ChevronLeft, ChevronRight, Clock, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useConfirm } from "@/components/common/confirm-dialog";
import { DataTable, type DataTableColumn } from "@/components/common/data-table";
import { ALL, FilterSelect } from "@/components/common/filter-select";
import { Stat, StatGrid } from "@/components/common/stat";
import { StatusBadge } from "@/components/common/status-badge";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useUrlFilters } from "@/hooks/use-url-filters";
import { addDaysISO, isValidISODate } from "@/lib/dates";
import { formatDate, formatDateShort } from "@/lib/formatting";
import { dailyAttendanceRows, dayOffLabel, type DailyAttendanceRow } from "@/selectors/attendance-views";
import { ATTENDANCE_KIND_LABEL, deleteAttendance } from "@/services/attendance";
import { useDb, useRun, useToday } from "@/stores/db-store";
import type { Attendance } from "@/types/transactions";
import { AttendanceDialog, DAILY_STATE, hm } from "./attendance-parts";

const STATE_FILTERS = [
  { value: "attention", label: "要確認（打刻漏れ・未登録）" },
  { value: "work", label: "出勤した人" },
  { value: "late", label: "遅刻・早退" },
  { value: "leave", label: "休暇・欠勤" },
];

function matchesState(row: DailyAttendanceRow, filter: string): boolean {
  switch (filter) {
    case "attention":
      return row.state === "打刻漏れ" || row.state === "未登録";
    case "work":
      return Boolean(row.record?.clockIn);
    case "late":
      return row.state === "遅刻" || row.state === "早退" || row.state === "遅刻・早退";
    case "leave":
      return row.state === "有給休暇" || row.state === "特別休暇" || row.state === "欠勤";
    default:
      return true;
  }
}

type DialogState = { record: Attendance } | { employeeId: string } | null;

export function DailyAttendanceView() {
  const today = useToday();
  const run = useRun();
  const confirm = useConfirm();
  // 日付は絞り込みとは別に持つ（「条件をクリア」で日付を戻さない）
  const day = useUrlFilters({ date: "" });
  const date = isValidISODate(day.values.date) ? day.values.date : today;
  const { values, set, clear, filtered } = useUrlFilters({ dept: ALL, state: ALL });
  const rows = useDb((db) => dailyAttendanceRows(db, date, today));
  const departments = useDb((db) => db.departments);
  const dayOff = useDb((db) => dayOffLabel(db, date));
  const [dialog, setDialog] = useState<DialogState>(null);

  const data = useMemo(() => rows.filter((r) => (values.dept === ALL || r.employee.departmentId === values.dept) && matchesState(r, values.state)), [rows, values.dept, values.state]);
  const stats = useMemo(() => {
    const inDept = rows.filter((r) => values.dept === ALL || r.employee.departmentId === values.dept);
    return {
      total: inDept.length,
      work: inDept.filter((r) => r.record?.clockIn).length,
      late: inDept.filter((r) => matchesState(r, "late")).length,
      leave: inDept.filter((r) => matchesState(r, "leave")).length,
      attention: inDept.filter((r) => matchesState(r, "attention")).length,
      missing: inDept.filter((r) => r.state === "打刻漏れ").length,
    };
  }, [rows, values.dept]);

  const goTo = (next: string) => day.set("date", next === today ? "" : next);

  const remove = async (row: DailyAttendanceRow) => {
    if (!row.record) return;
    const ok = await confirm({
      title: "勤怠を削除しますか？",
      description: `${row.employee.name} さんの ${formatDate(date)} の勤怠（${ATTENDANCE_KIND_LABEL[row.record.kind]}${row.record.clockIn ? ` ${row.record.clockIn}〜${row.record.clockOut ?? ""}` : ""}）を削除します。削除の記録は操作ログに残ります。`,
      confirmLabel: "削除する",
      destructive: true,
    });
    if (!ok) return;
    const result = run(deleteAttendance, { id: row.record.id });
    if (result.ok) toast.success(`${row.employee.name} さんの ${formatDate(date)} の勤怠を削除しました`);
    else toast.error(result.error);
  };

  const columns: DataTableColumn<DailyAttendanceRow>[] = [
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
    { id: "dept", header: "部署", cell: (r) => <span className="line-clamp-1 text-muted-foreground">{r.departmentName}</span>, sortValue: (r) => r.departmentName, hideBelow: "md" },
    { id: "state", header: "状態", cell: (r) => <StatusBadge status={DAILY_STATE[r.state]} />, sortValue: (r) => r.state, csv: (r) => r.state },
    { id: "in", header: "出勤", cell: (r) => <span className="num">{r.record?.clockIn ?? "—"}</span>, sortValue: (r) => r.record?.clockIn ?? "99:99", csv: (r) => r.record?.clockIn ?? "" },
    { id: "out", header: "退勤", cell: (r) => <span className="num">{r.record?.clockOut ?? "—"}</span>, sortValue: (r) => r.record?.clockOut ?? "99:99", csv: (r) => r.record?.clockOut ?? "" },
    { id: "break", header: "休憩", align: "right", cell: (r) => <span className="num text-muted-foreground">{r.record?.clockIn ? `${r.record.breakMinutes}分` : "—"}</span>, sortValue: (r) => r.record?.breakMinutes ?? 0, csv: (r) => (r.record?.clockIn ? r.record.breakMinutes : ""), csvHeader: "休憩（分）", hideBelow: "lg" },
    { id: "work", header: "実働", align: "right", cell: (r) => <span className="num">{hm(r.summary?.workMinutes)}</span>, sortValue: (r) => r.summary?.workMinutes ?? 0, csv: (r) => r.summary?.workMinutes ?? 0, csvHeader: "実働（分）" },
    { id: "overtime", header: "残業", align: "right", cell: (r) => <span className="num">{hm(r.summary?.overtimeMinutes)}</span>, sortValue: (r) => r.summary?.overtimeMinutes ?? 0, csv: (r) => r.summary?.overtimeMinutes ?? 0, csvHeader: "残業（分）", hideBelow: "sm" },
    {
      id: "lateEarly",
      header: "遅刻・早退",
      align: "right",
      cell: (r) => <span className="num text-muted-foreground">{r.summary && (r.summary.lateMinutes > 0 || r.summary.earlyLeaveMinutes > 0) ? [r.summary.lateMinutes > 0 ? `遅${r.summary.lateMinutes}分` : "", r.summary.earlyLeaveMinutes > 0 ? `早${r.summary.earlyLeaveMinutes}分` : ""].filter(Boolean).join("・") : "—"}</span>,
      sortValue: (r) => (r.summary?.lateMinutes ?? 0) + (r.summary?.earlyLeaveMinutes ?? 0),
      csv: (r) => (r.summary ? `${r.summary.lateMinutes}/${r.summary.earlyLeaveMinutes}` : ""),
      csvHeader: "遅刻/早退（分）",
      hideBelow: "xl",
    },
    { id: "note", header: "備考", cell: (r) => <span className="line-clamp-1 max-w-48 text-xs text-muted-foreground">{r.record?.note || ""}</span>, csv: (r) => r.record?.note ?? "", hideBelow: "xl" },
    {
      id: "action",
      header: "操作",
      headerClassName: "text-right",
      className: "w-36 text-right",
      csv: false,
      cell: (r) =>
        r.record ? (
          <div className="flex justify-end gap-1">
            <Button size="xs" variant={r.state === "打刻漏れ" ? "default" : "outline"} onClick={() => setDialog({ record: r.record! })} aria-label={`${r.employee.name} さんの勤怠を修正`}>
              <Pencil className="size-3.5" />
              修正
            </Button>
            <Button size="icon-xs" variant="ghost" onClick={() => void remove(r)} aria-label={`${r.employee.name} さんの勤怠を削除`}>
              <Trash2 className="size-3.5" />
            </Button>
          </div>
        ) : (
          <Button size="xs" variant={r.state === "未登録" ? "default" : "outline"} onClick={() => setDialog({ employeeId: r.employee.id })} aria-label={`${r.employee.name} さんの勤怠を登録`}>
            <Plus className="size-3.5" />
            登録
          </Button>
        ),
    },
  ];

  return (
    <>
      <PageHeader
        title="日別勤怠"
        description="1日分の出退勤を社員ごとに表示します。打刻漏れ・打刻の誤りは「修正」、休暇・欠勤や打刻しなかった日は「登録」から入力します。"
        actions={
          <>
            <Button asChild variant="outline" size="sm">
              <Link href="/attendance/monthly">
                <CalendarDays className="size-3.5" />
                月別集計
              </Link>
            </Button>
            <Button asChild size="sm">
              <Link href="/attendance/clock">
                <Clock className="size-3.5" />
                出退勤登録
              </Link>
            </Button>
          </>
        }
      />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1">
          <Button variant="outline" size="icon-sm" onClick={() => goTo(addDaysISO(date, -1))} aria-label="前の日へ">
            <ChevronLeft className="size-4" />
          </Button>
          <Button variant="outline" size="sm" onClick={() => goTo(today)} disabled={date === today}>
            今日
          </Button>
          <Button variant="outline" size="icon-sm" onClick={() => goTo(addDaysISO(date, 1))} aria-label="次の日へ">
            <ChevronRight className="size-4" />
          </Button>
        </div>
        <Input type="date" value={date} onChange={(e) => isValidISODate(e.target.value) && goTo(e.target.value)} className="num h-8 w-40" aria-label="表示する日" />
        <p className="num text-sm font-medium" aria-live="polite">
          {formatDateShort(date)}
          {dayOff && <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-xs font-normal text-muted-foreground">{dayOff}</span>}
          {date > today && <span className="ml-2 text-xs font-normal text-muted-foreground">（先の日付：休暇の予定を登録できます）</span>}
        </p>
      </div>
      <StatGrid className="mb-4">
        <Stat label="出勤" value={`${stats.work}人`} note={`在籍 ${stats.total}人`} />
        <Stat label="遅刻・早退" value={`${stats.late}人`} tone={stats.late > 0 ? "warning" : "default"} />
        <Stat label="休暇・欠勤" value={`${stats.leave}人`} />
        <Stat label="要確認" value={`${stats.attention}人`} tone={stats.attention > 0 ? "danger" : "default"} note={stats.attention > 0 ? `打刻漏れ ${stats.missing}人・未登録 ${stats.attention - stats.missing}人` : "打刻漏れ・未登録はありません"} />
      </StatGrid>
      <DataTable
        data={data}
        columns={columns}
        getRowId={(r) => r.employee.id}
        searchText={(r) => [r.employee.name, r.employee.kana, r.employee.code, r.departmentName, r.record?.note ?? ""].join(" ")}
        searchPlaceholder="名前・社員番号・部署・備考"
        filters={
          <>
            <FilterSelect label="部署" value={values.dept} onChange={(v) => set("dept", v)} options={departments.filter((d) => d.active).map((d) => ({ value: d.id, label: d.name }))} />
            <FilterSelect label="状態" value={values.state} onChange={(v) => set("state", v)} options={STATE_FILTERS} />
          </>
        }
        filtered={filtered}
        onClearFilters={clear}
        initialSort={{ id: "employee" }}
        pageSize={50}
        unit="人"
        rowClassName={(r) => (r.state === "打刻漏れ" ? "bg-red-50/60" : undefined)}
        empty={filtered ? { title: "条件に合う社員がいません" } : { title: "この日に在籍している社員がいません" }}
        csv={{ fileName: `日別勤怠_${date.replace(/-/g, "")}`, extra: [{ header: "日付", value: () => date }, { header: "社員番号", value: (r) => r.employee.code }, { header: "部署", value: (r) => r.departmentName }, { header: "区分", value: (r) => (r.record ? ATTENDANCE_KIND_LABEL[r.record.kind] : "") }] }}
      />
      {dialog && <AttendanceDialog {...("record" in dialog ? { record: dialog.record } : { employeeId: dialog.employeeId, date, lockEmployee: true })} onClose={() => setDialog(null)} />}
    </>
  );
}
