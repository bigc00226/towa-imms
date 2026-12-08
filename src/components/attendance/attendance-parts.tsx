"use client";

import { useState } from "react";
import { useWatch } from "react-hook-form";
import { toast } from "sonner";
import { ComboboxField, DateField, NumberField, SelectField, TextField, TimeField } from "@/components/forms/form-fields";
import { FormDialog } from "@/components/forms/form-dialog";
import { applyRunResult } from "@/components/forms/form-layout";
import { useDocumentForm } from "@/components/forms/use-document-form";
import { employeeOptions } from "@/components/masters/options";
import { summarizeAttendance } from "@/lib/calculations/attendance";
import { formatDuration, isValidTime } from "@/lib/calculations/time";
import { formatDate } from "@/lib/formatting";
import { ATTENDANCE_KIND, type StatusDef } from "@/lib/status";
import { attendanceSchema, isWorkingKind, type AttendanceFormValues } from "@/lib/validation/attendance";
import type { DailyState } from "@/selectors/attendance-views";
import { ATTENDANCE_KIND_LABEL, saveAttendance } from "@/services/attendance";
import { useDbStore, useRun, useToday } from "@/stores/db-store";
import type { ID, ISODate } from "@/types/common";
import { ATTENDANCE_KINDS, type Attendance } from "@/types/transactions";

/** 日別勤怠の状態のバッジ */
export const DAILY_STATE: Record<DailyState, StatusDef> = {
  出勤: { label: "出勤", tone: "success" },
  遅刻: { label: "遅刻", tone: "warning" },
  早退: { label: "早退", tone: "warning" },
  "遅刻・早退": { label: "遅刻・早退", tone: "warning" },
  欠勤: { label: "欠勤", tone: "danger" },
  有給休暇: { label: "有給休暇", tone: "info" },
  特別休暇: { label: "特別休暇", tone: "info" },
  休日出勤: { label: "休日出勤", tone: "progress" },
  打刻漏れ: { label: "打刻漏れ", tone: "danger" },
  勤務中: { label: "勤務中", tone: "progress" },
  未登録: { label: "未登録", tone: "muted" },
  休日: { label: "休日", tone: "neutral" },
};

/** 分 → "7:30"（0 は "—"） */
export function hm(minutes: number | null | undefined): string {
  return minutes ? formatDuration(minutes) : "—";
}

/** 分 → 時間（小数第2位まで。CSV 用） */
export function hours(minutes: number): number {
  return Math.round((minutes / 60) * 100) / 100;
}

/**
 * 勤怠の登録・修正ダイアログ。
 * record を渡すと修正、渡さなければ employeeId・date を初期値にして登録する。
 */
export function AttendanceDialog({ record, employeeId, date, lockEmployee = false, onClose }: { record?: Attendance; employeeId?: ID; date?: ISODate; lockEmployee?: boolean; onClose: () => void }) {
  const run = useRun();
  const today = useToday();
  const db = useDbStore((s) => s.db);
  const [defaults] = useState<AttendanceFormValues>(() => {
    if (record) {
      return { employeeId: record.employeeId, date: record.date, kind: record.kind, clockIn: record.clockIn, clockOut: record.clockOut, breakMinutes: record.breakMinutes, note: record.note };
    }
    const employee = useDbStore.getState().db.employees.find((e) => e.id === employeeId);
    // 先の日付は休暇の予定として登録する（出勤は当日以降に打刻する）
    if (date && date > today) return { employeeId: employeeId ?? "", date, kind: "paid_leave", clockIn: null, clockOut: null, breakMinutes: 0, note: "" };
    return { employeeId: employeeId ?? "", date: date ?? today, kind: "work", clockIn: employee?.workStart ?? "08:30", clockOut: employee?.workEnd ?? "17:30", breakMinutes: employee?.breakMinutes ?? 60, note: "" };
  });
  const { form, dirty, submitting, handle } = useDocumentForm({ schema: attendanceSchema, defaultValues: defaults, warnUnsaved: false });
  const kind = useWatch({ control: form.control, name: "kind" });
  const [currentEmployeeId, clockIn, clockOut, breakMinutes, currentDate] = useWatch({ control: form.control, name: ["employeeId", "clockIn", "clockOut", "breakMinutes", "date"] });
  const employee = db.employees.find((e) => e.id === currentEmployeeId);
  const working = isWorkingKind(kind);
  const preview =
    working && employee && clockIn && clockOut && isValidTime(clockIn) && isValidTime(clockOut) && clockOut > clockIn
      ? summarizeAttendance({ id: "", createdAt: "", createdBy: null, updatedAt: "", updatedBy: null, employeeId: employee.id, date: currentDate, kind, clockIn, clockOut, breakMinutes: breakMinutes ?? 0, note: "" }, employee)
      : null;

  const submit = handle((values) => {
    const result = run(saveAttendance, { ...values, id: record?.id });
    if (!applyRunResult(form, result)) return false;
    const name = useDbStore.getState().db.employees.find((e) => e.id === values.employeeId)?.name ?? "";
    toast.success(`${name} さんの ${formatDate(values.date)} の勤怠を${record ? "修正" : "登録"}しました（${ATTENDANCE_KIND_LABEL[values.kind]}）`);
    onClose();
    return true;
  });

  return (
    <FormDialog
      open
      onClose={onClose}
      title={record ? "勤怠の修正" : "勤怠の登録"}
      description={record ? "打刻漏れ・打刻の誤りを直します。修正の内容は変更履歴に残ります。" : "休暇・欠勤や、打刻できなかった日の勤怠を登録します。休暇は先の日付も登録できます。"}
      dirty={dirty}
      submitting={submitting}
      onSubmit={submit}
      submitLabel={record ? "修正を保存する" : "登録する"}
    >
      <ComboboxField control={form.control} name="employeeId" label="社員" required options={employeeOptions(db, record?.employeeId)} placeholder="名前・社員番号で探す" disabled={Boolean(record) || lockEmployee} className="sm:col-span-2" />
      <DateField control={form.control} name="date" label="日付" required disabled={Boolean(record)} />
      <SelectField
        control={form.control}
        name="kind"
        label="区分"
        required
        options={ATTENDANCE_KINDS.map((k) => ({ value: k, label: ATTENDANCE_KIND[k].label }))}
        onValueChange={(value) => {
          if ((value === "work" || value === "holiday_work") && !form.getValues("clockIn") && employee) {
            form.setValue("clockIn", employee.workStart, { shouldDirty: true });
            form.setValue("clockOut", employee.workEnd, { shouldDirty: true });
            form.setValue("breakMinutes", employee.breakMinutes, { shouldDirty: true });
          }
        }}
      />
      {working && (
        <>
          <TimeField control={form.control} name="clockIn" label="出勤時刻" required step={60} />
          <TimeField control={form.control} name="clockOut" label="退勤時刻" step={60} description="まだ退勤していなければ空欄" />
          <NumberField control={form.control} name="breakMinutes" label="休憩時間" suffix="分" maxDecimals={0} description={employee ? `所定 ${employee.breakMinutes}分（${employee.workStart}〜${employee.workEnd}）` : undefined} />
          <div className="text-sm">
            <p className="mb-1.5 font-medium">実働・残業</p>
            <p className="num flex h-9 items-center rounded-md border bg-muted/40 px-3">
              {preview ? `実働 ${formatDuration(preview.workMinutes)}・残業 ${formatDuration(preview.overtimeMinutes)}${preview.lateMinutes > 0 ? `・遅刻 ${preview.lateMinutes}分` : ""}${preview.earlyLeaveMinutes > 0 ? `・早退 ${preview.earlyLeaveMinutes}分` : ""}` : "—"}
            </p>
          </div>
        </>
      )}
      <TextField control={form.control} name="note" label="備考" maxLength={200} placeholder={working ? "例：打刻忘れ（本人申告）" : "例：私用のため"} className="sm:col-span-2" />
    </FormDialog>
  );
}
