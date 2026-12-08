import { z } from "zod";
import { hmToMinutes, isValidTime } from "@/lib/calculations/time";
import { ATTENDANCE_KINDS, type AttendanceKind } from "@/types/transactions";
import { dateText, optionalText, refId, timeText } from "./common";

/**
 * 勤怠（出退勤の打刻・日別勤怠の登録と修正）の入力チェック。
 * 画面のフォームと業務処理（services/attendance.ts）で同じ定義を使う。
 */

/** 出勤する区分（時刻を入れる区分） */
export function isWorkingKind(kind: AttendanceKind): boolean {
  return kind === "work" || kind === "holiday_work";
}

/** 任意の時刻（空欄は null） */
function optionalTime(label: string) {
  return z
    .string()
    .nullable()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || isValidTime(v), `${label}は 08:30 の形式で入力してください`);
}

/** 休憩時間（分）。空欄は 0 */
const breakMinutes = z
  .number({ error: "休憩時間は数値で入力してください" })
  .nullable()
  .transform((v, ctx) => {
    const n = v ?? 0;
    if (!Number.isInteger(n) || n < 0 || n > 720) {
      ctx.addIssue({ code: "custom", message: "休憩時間は0〜720分の整数で入力してください" });
      return z.NEVER;
    }
    return n;
  });

/** 日別勤怠の登録・修正 */
export const attendanceSchema = z
  .object({
    employeeId: refId("社員"),
    date: dateText("日付"),
    kind: z.enum(ATTENDANCE_KINDS, { error: "区分を選んでください" }),
    clockIn: optionalTime("出勤時刻"),
    clockOut: optionalTime("退勤時刻"),
    breakMinutes,
    note: optionalText("備考", 200),
  })
  .superRefine((v, ctx) => {
    if (!isWorkingKind(v.kind)) return;
    if (!v.clockIn) {
      ctx.addIssue({ code: "custom", path: ["clockIn"], message: "出勤時刻を入力してください" });
      return;
    }
    if (!v.clockOut) return;
    const span = hmToMinutes(v.clockOut) - hmToMinutes(v.clockIn);
    if (span <= 0) {
      ctx.addIssue({ code: "custom", path: ["clockOut"], message: "退勤時刻は出勤時刻より後にしてください" });
    } else if (v.breakMinutes >= span) {
      ctx.addIssue({ code: "custom", path: ["breakMinutes"], message: `休憩時間が勤務時間（${span}分）以上になっています` });
    }
  });

export type AttendanceFormValues = z.input<typeof attendanceSchema>;
export type AttendanceInput = z.output<typeof attendanceSchema>;

/** 出勤・退勤の打刻 */
export const clockSchema = z.object({
  employeeId: refId("社員"),
  date: dateText("日付"),
  time: timeText("時刻"),
  holidayWork: z.boolean().optional(),
});

export type ClockInput = z.output<typeof clockSchema>;
