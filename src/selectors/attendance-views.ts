import { summarizeAttendance, type AttendanceSummary } from "@/lib/calculations/attendance";
import { addDaysISO, isBusinessDay, monthRange, parseDate } from "@/lib/dates";
import { holidayName } from "@/lib/dates/holidays";
import type { ID, ISODate } from "@/types/common";
import type { Database } from "@/types/database";
import type { Employee } from "@/types/masters";
import type { Attendance } from "@/types/transactions";
import { memoByDb } from "./memo";

/** 日別勤怠の状態（集計用の区分と、記録がない日・勤務中を含めた表示用の区分） */
export type DailyState = AttendanceSummary["status"] | "勤務中" | "未登録" | "休日";

export interface DailyAttendanceRow {
  employee: Employee;
  departmentName: string;
  record: Attendance | null;
  summary: AttendanceSummary | null;
  state: DailyState;
}

/** 勤怠管理の対象か（役員は労働時間の管理の対象外。打刻した日だけ出す） */
export function isAttendanceTarget(employee: Pick<Employee, "employmentType">): boolean {
  return employee.employmentType !== "役員";
}

/** その日に在籍している社員（退職者・役員でも、その日の記録があれば出す） */
function employeesOn(db: Database, date: ISODate, withRecord: ReadonlySet<ID>): Employee[] {
  return db.employees.filter((e) => e.hireDate <= date && ((e.active && isAttendanceTarget(e)) || withRecord.has(e.id))).sort((a, b) => a.code.localeCompare(b.code));
}

export function isWorkday(db: Pick<Database, "settings">, date: ISODate): boolean {
  return isBusinessDay(parseDate(date), new Set(db.settings.companyHolidays));
}

/** 休日の名前（土日・祝日・会社休日）。営業日は null */
export function dayOffLabel(db: Pick<Database, "settings">, date: ISODate): string | null {
  const d = parseDate(date);
  const holiday = holidayName(d);
  if (holiday) return holiday;
  if (db.settings.companyHolidays.includes(date)) return "会社休日";
  const dow = d.getDay();
  if (dow === 0) return "日曜日";
  if (dow === 6) return "土曜日";
  return null;
}

export const dailyAttendanceRows = memoByDb((db: Database, date: ISODate, today: ISODate): DailyAttendanceRow[] => {
  const records = new Map(db.attendance.filter((a) => a.date === date).map((a) => [a.employeeId, a]));
  const departments = new Map(db.departments.map((d) => [d.id, d.name]));
  const workday = isWorkday(db, date);
  return employeesOn(db, date, new Set(records.keys())).map((employee) => {
    const record = records.get(employee.id) ?? null;
    const summary = record ? summarizeAttendance(record, employee) : null;
    let state: DailyState;
    if (!record) state = workday && date <= today ? "未登録" : "休日";
    else if (record.clockIn && !record.clockOut && date === today) state = "勤務中";
    else state = summary!.status;
    return { employee, departmentName: departments.get(employee.departmentId) ?? "", record, summary, state };
  });
});

export interface MonthlyAttendanceRow {
  employee: Employee;
  departmentName: string;
  /** 出勤日数（休日出勤を除く） */
  workDays: number;
  holidayWorkDays: number;
  paidLeave: number;
  specialLeave: number;
  absence: number;
  lateCount: number;
  earlyCount: number;
  workMinutes: number;
  overtimeMinutes: number;
  lateNightMinutes: number;
  /** 退勤の打刻漏れ（今日より前） */
  missing: number;
  /** 記録のない営業日（今日まで） */
  unrecorded: number;
}

export const monthlyAttendanceRows = memoByDb((db: Database, month: string, today: ISODate): MonthlyAttendanceRow[] => {
  const { start, end } = monthRange(month);
  const inMonth = db.attendance.filter((a) => a.date >= start && a.date <= end);
  const byEmployee = new Map<ID, Attendance[]>();
  for (const a of inMonth) {
    const list = byEmployee.get(a.employeeId) ?? [];
    list.push(a);
    byEmployee.set(a.employeeId, list);
  }
  const departments = new Map(db.departments.map((d) => [d.id, d.name]));
  // 今日までの営業日
  const workdays: ISODate[] = [];
  for (let d = start; d <= end && d <= today; d = addDaysISO(d, 1)) if (isWorkday(db, d)) workdays.push(d);

  return db.employees
    .filter((e) => e.hireDate <= end && ((e.active && isAttendanceTarget(e)) || byEmployee.has(e.id)))
    .sort((a, b) => a.code.localeCompare(b.code))
    .map((employee) => {
      const records = byEmployee.get(employee.id) ?? [];
      const row: MonthlyAttendanceRow = {
        employee,
        departmentName: departments.get(employee.departmentId) ?? "",
        workDays: 0,
        holidayWorkDays: 0,
        paidLeave: 0,
        specialLeave: 0,
        absence: 0,
        lateCount: 0,
        earlyCount: 0,
        workMinutes: 0,
        overtimeMinutes: 0,
        lateNightMinutes: 0,
        missing: 0,
        unrecorded: 0,
      };
      const recorded = new Set(records.map((r) => r.date));
      for (const r of records) {
        if (r.kind === "paid_leave") row.paidLeave += 1;
        else if (r.kind === "special_leave") row.specialLeave += 1;
        else if (r.kind === "absence") row.absence += 1;
        else {
          if (r.kind === "holiday_work") row.holidayWorkDays += 1;
          else row.workDays += 1;
          if (r.clockIn && !r.clockOut) {
            if (r.date < today) row.missing += 1;
            continue;
          }
          const s = summarizeAttendance(r, employee);
          row.workMinutes += s.workMinutes;
          row.overtimeMinutes += s.overtimeMinutes;
          row.lateNightMinutes += s.lateNightMinutes;
          if (s.lateMinutes > 0) row.lateCount += 1;
          if (s.earlyLeaveMinutes > 0) row.earlyCount += 1;
        }
      }
      row.unrecorded = isAttendanceTarget(employee) ? workdays.filter((d) => d >= employee.hireDate && !recorded.has(d)).length : 0;
      return row;
    });
});

export interface EmployeeDayRow {
  date: ISODate;
  dayOff: string | null;
  record: Attendance | null;
  summary: AttendanceSummary | null;
}

/** 社員の1か月の日ごとの勤怠 */
export function employeeMonthDays(db: Database, employeeId: ID, month: string): EmployeeDayRow[] {
  const employee = db.employees.find((e) => e.id === employeeId);
  if (!employee) return [];
  const { start, end } = monthRange(month);
  const records = new Map(db.attendance.filter((a) => a.employeeId === employeeId && a.date >= start && a.date <= end).map((a) => [a.date, a]));
  const days: EmployeeDayRow[] = [];
  for (let d = start; d <= end; d = addDaysISO(d, 1)) {
    const record = records.get(d) ?? null;
    days.push({ date: d, dayOff: dayOffLabel(db, d), record, summary: record ? summarizeAttendance(record, employee) : null });
  }
  return days;
}
