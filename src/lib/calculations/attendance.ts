import type { Employee } from "@/types/masters";
import type { Attendance } from "@/types/transactions";
import { hmToMinutes } from "./time";

/** 法定労働時間（1日8時間） */
export const STATUTORY_DAILY_MINUTES = 8 * 60;

export type AttendanceStatusLabel = "出勤" | "遅刻" | "早退" | "遅刻・早退" | "欠勤" | "有給休暇" | "特別休暇" | "休日出勤" | "打刻漏れ";

export interface AttendanceSummary {
  /** 実働時間（分） */
  workMinutes: number;
  /** 残業時間（分）：実働のうち8時間を超えた分。休日出勤は実働すべて */
  overtimeMinutes: number;
  /** 遅刻（分） */
  lateMinutes: number;
  /** 早退（分） */
  earlyLeaveMinutes: number;
  /** 深夜時間（22:00〜翌5:00 のうち当日分、分） */
  lateNightMinutes: number;
  status: AttendanceStatusLabel;
}

type Schedule = Pick<Employee, "workStart" | "workEnd" | "breakMinutes">;

export function summarizeAttendance(record: Attendance, schedule: Schedule): AttendanceSummary {
  const empty = { workMinutes: 0, overtimeMinutes: 0, lateMinutes: 0, earlyLeaveMinutes: 0, lateNightMinutes: 0 };
  if (record.kind === "absence") return { ...empty, status: "欠勤" };
  if (record.kind === "paid_leave") return { ...empty, status: "有給休暇" };
  if (record.kind === "special_leave") return { ...empty, status: "特別休暇" };
  if (!record.clockIn || !record.clockOut) return { ...empty, status: "打刻漏れ" };

  const inMin = hmToMinutes(record.clockIn);
  const outMin = hmToMinutes(record.clockOut);
  const work = Math.max(0, outMin - inMin - record.breakMinutes);
  const lateNight = Math.max(0, outMin - 22 * 60);

  if (record.kind === "holiday_work") {
    return { workMinutes: work, overtimeMinutes: work, lateMinutes: 0, earlyLeaveMinutes: 0, lateNightMinutes: lateNight, status: "休日出勤" };
  }

  const late = Math.max(0, inMin - hmToMinutes(schedule.workStart));
  const early = Math.max(0, hmToMinutes(schedule.workEnd) - outMin);
  const overtime = Math.max(0, work - STATUTORY_DAILY_MINUTES);
  let status: AttendanceStatusLabel = "出勤";
  if (late > 0 && early > 0) status = "遅刻・早退";
  else if (late > 0) status = "遅刻";
  else if (early > 0) status = "早退";
  return { workMinutes: work, overtimeMinutes: overtime, lateMinutes: late, earlyLeaveMinutes: early, lateNightMinutes: lateNight, status };
}
