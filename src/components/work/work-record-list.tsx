"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { startOfWeek } from "date-fns";
import { Pencil, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { useConfirm } from "@/components/common/confirm-dialog";
import { DataTable, type DataTableColumn } from "@/components/common/data-table";
import { ALL, FilterSelect } from "@/components/common/filter-select";
import { Stat, StatGrid } from "@/components/common/stat";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useUrlFilters } from "@/hooks/use-url-filters";
import { formatDuration, minutesToHours } from "@/lib/calculations/time";
import { addDaysISO, isValidISODate, monthRange, parseDate, toISODate } from "@/lib/dates";
import { formatDate, formatDateTime, formatNumber, formatPercent } from "@/lib/formatting";
import { cn } from "@/lib/utils";
import { workRecordRows, type WorkRecordRow } from "@/selectors/production-views";
import { deleteWorkRecord } from "@/services/work";
import { useDb, useRun, useToday } from "@/stores/db-store";
import { WorkRecordDialog } from "./work-record-dialog";

export type PeriodKey = "today" | "week" | "month" | "lastmonth" | "custom";

/** 期間の選択肢から日付の範囲を求める（ALL は全期間） */
export function periodRange(period: string, today: string, from: string, to: string): { from: string; to: string } | null {
  switch (period) {
    case "today":
      return { from: today, to: today };
    case "week":
      return { from: toISODate(startOfWeek(parseDate(today), { weekStartsOn: 1 })), to: today };
    case "month":
      return { from: monthRange(today.slice(0, 7)).start, to: today };
    case "lastmonth": {
      const last = monthRange(addDaysISO(monthRange(today.slice(0, 7)).start, -1).slice(0, 7));
      return { from: last.start, to: last.end };
    }
    case "custom":
      return { from: isValidISODate(from) ? from : "0000-01-01", to: isValidISODate(to) ? to : "9999-12-31" };
    default:
      return null;
  }
}

export const PERIOD_OPTIONS = [
  { value: "today", label: "今日" },
  { value: "week", label: "今週" },
  { value: "month", label: "今月" },
  { value: "lastmonth", label: "先月" },
  { value: "custom", label: "期間を指定" },
];

export function WorkRecordList() {
  const today = useToday();
  const run = useRun();
  const confirm = useConfirm();
  const rows = useDb((db) => workRecordRows(db));
  const employees = useDb((db) => db.employees);
  const processes = useDb((db) => db.processes);
  const departments = useDb((db) => db.departments);
  const orders = useDb((db) => db.productionOrders);
  const [editing, setEditing] = useState<WorkRecordRow | null>(null);
  const { values, set, clear, filtered } = useUrlFilters({ period: "month", from: "", to: "", employee: ALL, process: ALL, department: ALL, production: "" });

  const range = useMemo(() => periodRange(values.period, today, values.from, values.to), [values.period, today, values.from, values.to]);
  const productionOrder = values.production ? orders.find((o) => o.id === values.production) : undefined;
  const data = useMemo(
    () =>
      rows.filter(
        (r) =>
          (!values.production || r.record.productionOrderId === values.production) &&
          (!range || (r.record.date >= range.from && r.record.date <= range.to)) &&
          (values.employee === ALL || r.record.employeeId === values.employee) &&
          (values.process === ALL || r.record.processId === values.process) &&
          (values.department === ALL || r.departmentId === values.department),
      ),
    [rows, values.production, values.employee, values.process, values.department, range],
  );

  const summary = useMemo(() => {
    const minutes = data.reduce((s, r) => s + r.record.workMinutes, 0);
    const earned = data.reduce((s, r) => s + r.earnedMinutes, 0);
    const good = data.reduce((s, r) => s + r.record.goodQty, 0);
    const defect = data.reduce((s, r) => s + r.record.defectQty, 0);
    return { count: data.length, minutes, earned, good, defect, people: new Set(data.map((r) => r.record.employeeId)).size };
  }, [data]);

  const remove = async (r: WorkRecordRow) => {
    const ok = await confirm({
      title: `作業実績 ${r.record.number} を削除しますか？`,
      description: `${formatDate(r.record.date)} ${r.employeeName} さんの ${r.orderNumber} ${r.processName}（良品 ${r.record.goodQty}・不良 ${r.record.defectQty}）を削除します。工程と生産指示の進捗も戻ります。`,
      confirmLabel: "削除する",
      destructive: true,
    });
    if (!ok) return;
    const result = run(deleteWorkRecord, { id: r.record.id });
    if (result.ok) toast.success(`作業実績 ${r.record.number} を削除しました`);
    else toast.error(result.error);
  };

  const columns: DataTableColumn<WorkRecordRow>[] = [
    { id: "number", header: "実績番号", cell: (r) => <span className="num font-medium">{r.record.number}</span>, sortValue: (r) => r.record.number, className: "w-32", hideBelow: "lg" },
    { id: "date", header: "作業日", cell: (r) => <span className="num whitespace-nowrap">{formatDate(r.record.date)}</span>, sortValue: (r) => r.record.date + r.record.startTime },
    {
      id: "employee",
      header: "作業者",
      cell: (r) => (
        <div>
          <p className="whitespace-nowrap">{r.employeeName}</p>
          <p className="text-[11px] text-muted-foreground">{r.departmentName}</p>
        </div>
      ),
      sortValue: (r) => r.employeeName,
      csv: (r) => r.employeeName,
    },
    {
      id: "order",
      header: "生産指示・工程",
      cell: (r) => (
        <div className="min-w-0">
          <p>
            <Link href={`/production/${r.record.productionOrderId}`} className="num font-medium hover:text-primary hover:underline">
              {r.orderNumber}
            </Link>
            <span className="ml-2">
              {r.stepSeq} {r.processName}
            </span>
          </p>
          <p className="line-clamp-1 text-xs text-muted-foreground">{r.productName}</p>
        </div>
      ),
      sortValue: (r) => r.orderNumber + r.stepSeq,
      csvHeader: "指示番号",
      csv: (r) => r.orderNumber,
    },
    { id: "time", header: "時間", cell: (r) => <span className="num whitespace-nowrap">{`${r.record.startTime}〜${r.record.endTime}`}</span>, sortValue: (r) => r.record.startTime, hideBelow: "md", csv: (r) => `${r.record.startTime}-${r.record.endTime}` },
    { id: "break", header: "休憩", align: "right", cell: (r) => <span className="num text-muted-foreground">{r.record.breakMinutes ? `${r.record.breakMinutes}分` : "—"}</span>, sortValue: (r) => r.record.breakMinutes, hideBelow: "xl", csvHeader: "休憩（分）", csv: (r) => r.record.breakMinutes },
    { id: "minutes", header: "工数", align: "right", cell: (r) => <span className="num">{formatDuration(r.record.workMinutes)}</span>, sortValue: (r) => r.record.workMinutes, csvHeader: "工数（分）", csv: (r) => r.record.workMinutes },
    { id: "good", header: "良品", align: "right", cell: (r) => <span className="num">{formatNumber(r.record.goodQty)}</span>, sortValue: (r) => r.record.goodQty },
    { id: "defect", header: "不良", align: "right", cell: (r) => <span className={cn("num", r.record.defectQty > 0 && "font-medium text-red-700")}>{r.record.defectQty ? formatNumber(r.record.defectQty) : "—"}</span>, sortValue: (r) => r.record.defectQty, csv: (r) => r.record.defectQty },
    {
      id: "memo",
      header: "メモ",
      cell: (r) => <span className="line-clamp-1 text-xs text-muted-foreground">{r.record.memo}</span>,
      sortValue: (r) => r.record.memo,
      hideBelow: "xl",
    },
    {
      id: "actions",
      header: "",
      align: "right",
      cell: (r) => {
        const order = orders.find((o) => o.id === r.record.productionOrderId);
        const locked = !order || order.status === "completed" || order.status === "cancelled";
        return (
          <div className="flex justify-end gap-0.5">
            <Button size="icon-sm" variant="ghost" onClick={() => setEditing(r)} disabled={locked} title={locked ? "完了・取消の生産指示の実績は変更できません" : undefined} aria-label={`${r.record.number} を変更`}>
              <Pencil className="size-3.5" />
            </Button>
            <Button size="icon-sm" variant="ghost" onClick={() => void remove(r)} disabled={locked} title={locked ? "完了・取消の生産指示の実績は削除できません" : undefined} aria-label={`${r.record.number} を削除`}>
              <Trash2 className="size-3.5" />
            </Button>
          </div>
        );
      },
      csv: false,
    },
  ];

  const usedEmployees = useMemo(() => employees.filter((e) => rows.some((r) => r.record.employeeId === e.id)), [employees, rows]);
  const usedProcesses = useMemo(() => processes.filter((p) => rows.some((r) => r.record.processId === p.id)).sort((a, b) => a.sortOrder - b.sortOrder), [processes, rows]);
  const usedDepartments = useMemo(() => departments.filter((d) => rows.some((r) => r.departmentId === d.id)), [departments, rows]);

  return (
    <>
      <PageHeader
        title="作業実績一覧"
        description="登録した作業実績を確かめ、変更・削除します。変更・削除すると工程と生産指示の進捗も計算し直します。"
        actions={
          <Button asChild size="sm">
            <Link href={values.production ? `/work-records/entry?production=${values.production}` : "/work-records/entry"}>
              <Plus className="size-4" />
              作業実績を登録
            </Link>
          </Button>
        }
      />
      {productionOrder && (
        <div className="mb-3 flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">生産指示</span>
          <Link href={`/production/${productionOrder.id}`} className="num font-medium text-primary hover:underline">
            {productionOrder.number}
          </Link>
          <span className="text-muted-foreground">の実績だけを表示しています</span>
          <Button variant="ghost" size="xs" onClick={() => set("production", "")}>
            <X className="size-3.5" />
            解除
          </Button>
        </div>
      )}
      <StatGrid className="mb-4">
        <Stat label="作業実績" value={`${formatNumber(summary.count)}件`} note={`作業者 ${formatNumber(summary.people)}人`} />
        <Stat label="工数の合計" value={`${formatNumber(minutesToHours(summary.minutes), 1)}時間`} note={`標準時間（出来高） ${formatNumber(minutesToHours(summary.earned), 1)}時間`} />
        <Stat label="能率" value={summary.minutes ? formatPercent(summary.earned / summary.minutes, 0) : "—"} note="標準時間 ÷ 実績工数。100% で標準どおり" />
        <Stat
          label="不良率"
          value={summary.good + summary.defect ? formatPercent(summary.defect / (summary.good + summary.defect)) : "—"}
          tone={summary.good + summary.defect > 0 && summary.defect / (summary.good + summary.defect) > 0.03 ? "warning" : "default"}
          note={`良品 ${formatNumber(summary.good)}・不良 ${formatNumber(summary.defect)}`}
        />
      </StatGrid>
      <DataTable
        data={data}
        columns={columns}
        getRowId={(r) => r.record.id}
        searchText={(r) => [r.record.number, r.employeeName, r.orderNumber, r.productName, r.processName, r.record.memo].join(" ")}
        searchPlaceholder="実績番号・作業者・指示番号・製品・工程・メモ"
        filters={
          <>
            <FilterSelect label="期間" value={values.period} onChange={(v) => set("period", v)} allLabel="全期間" options={PERIOD_OPTIONS} />
            {values.period === "custom" && (
              <span className="flex items-center gap-1">
                <Input type="date" value={values.from} onChange={(e) => set("from", e.target.value)} className="num h-8 w-36 text-[13px]" aria-label="期間の開始日" max={today} />
                <span className="text-muted-foreground">〜</span>
                <Input type="date" value={values.to} onChange={(e) => set("to", e.target.value)} className="num h-8 w-36 text-[13px]" aria-label="期間の終了日" max={today} />
              </span>
            )}
            <FilterSelect label="作業者" value={values.employee} onChange={(v) => set("employee", v)} options={usedEmployees.map((e) => ({ value: e.id, label: e.name, group: departments.find((d) => d.id === e.departmentId)?.name }))} />
            <FilterSelect label="工程" value={values.process} onChange={(v) => set("process", v)} options={usedProcesses.map((p) => ({ value: p.id, label: p.name }))} />
            <FilterSelect label="部署" value={values.department} onChange={(v) => set("department", v)} options={usedDepartments.map((d) => ({ value: d.id, label: d.name }))} />
          </>
        }
        filtered={filtered}
        onClearFilters={clear}
        initialSort={{ id: "date", desc: true }}
        empty={{
          title: "該当する作業実績はありません",
          description: "期間や絞り込みの条件を変えるか、作業実績を登録してください。",
          action: (
            <Button asChild size="sm">
              <Link href="/work-records/entry">作業実績を登録する</Link>
            </Button>
          ),
        }}
        csv={{
          fileName: "作業実績一覧",
          extra: [
            { header: "部署", value: (r) => r.departmentName },
            { header: "製品", value: (r) => r.productName },
            { header: "工程", value: (r) => r.processName },
            { header: "工程番号", value: (r) => r.stepSeq },
            { header: "標準時間（分）", value: (r) => r.earnedMinutes },
            { header: "メモ", value: (r) => r.record.memo },
            { header: "登録日時", value: (r) => formatDateTime(r.record.createdAt) },
            { header: "更新日時", value: (r) => formatDateTime(r.record.updatedAt) },
          ],
        }}
      />
      {editing && <WorkRecordDialog record={editing.record} onClose={() => setEditing(null)} />}
    </>
  );
}
