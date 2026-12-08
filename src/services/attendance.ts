import { hmToMinutes } from "@/lib/calculations/time";
import { formatDate } from "@/lib/formatting";
import { ATTENDANCE_KIND, labelsOf } from "@/lib/status";
import { attendanceSchema, clockSchema, isWorkingKind, type AttendanceInput, type ClockInput } from "@/lib/validation/attendance";
import type { ID } from "@/types/common";
import type { Attendance } from "@/types/transactions";
import { DomainError, ensure, ensureRef, getOrThrow, newAudited, parseInput, todayOf, touch, writeAudit, type Service } from "./core";

export type { AttendanceInput, ClockInput } from "@/lib/validation/attendance";

export const ATTENDANCE_KIND_LABEL = labelsOf(ATTENDANCE_KIND);

/** 出勤の打刻 */
export const clockIn: Service<ClockInput, ID> = (db, raw, ctx) => {
  const input = parseInput(clockSchema, raw);
  ensureRef(db.employees, input.employeeId, "社員", "employeeId", undefined, (name) => `${name} さんは退職しているため出勤登録できません`);
  const employee = db.employees.find((e) => e.id === input.employeeId)!;
  ensure(input.date <= todayOf(ctx), "未来の日付には出勤登録できません", "date");
  const existing = db.attendance.find((a) => a.employeeId === input.employeeId && a.date === input.date);
  if (existing) {
    if (existing.clockIn) throw new DomainError(`${employee.name} さんは ${existing.clockIn} に出勤登録済みです`, { field: "employeeId" });
    throw new DomainError(`${employee.name} さんのこの日の勤怠（${ATTENDANCE_KIND_LABEL[existing.kind]}）が登録済みです。日別勤怠から修正してください`, { field: "employeeId" });
  }
  const id = ctx.newId();
  db.attendance.push({
    ...newAudited(ctx, id),
    employeeId: employee.id,
    date: input.date,
    kind: input.holidayWork ? "holiday_work" : "work",
    clockIn: input.time,
    clockOut: null,
    breakMinutes: employee.breakMinutes,
    note: "",
  });
  return id;
};

/** 退勤の打刻 */
export const clockOut: Service<ClockInput, void> = (db, raw, ctx) => {
  const input = parseInput(clockSchema, raw);
  const employee = getOrThrow(db.employees, input.employeeId, "社員");
  const record = db.attendance.find((a) => a.employeeId === input.employeeId && a.date === input.date);
  ensure(record?.clockIn, `${employee.name} さんはこの日の出勤登録がありません`, "employeeId");
  ensure(!record.clockOut, `${employee.name} さんは ${record.clockOut} に退勤登録済みです`, "employeeId");
  const span = hmToMinutes(input.time) - hmToMinutes(record.clockIn);
  ensure(span > 0, `退勤時刻は出勤時刻（${record.clockIn}）より後にしてください`, "time");
  record.clockOut = input.time;
  // 所定の休憩より短い勤務（半日勤務など）は、休憩を勤務時間に収まる長さにする
  if (record.breakMinutes >= span) record.breakMinutes = span <= 6 * 60 ? 0 : Math.min(record.breakMinutes, span - 1);
  touch(record, ctx);
};

/** 日別勤怠の登録・修正（管理者の手入力） */
export const saveAttendance: Service<AttendanceInput & { id?: ID }, ID> = (db, raw, ctx) => {
  const input = parseInput(attendanceSchema, raw);
  const id = (raw as { id?: ID }).id;
  const current = id ? getOrThrow(db.attendance, id, "勤怠") : undefined;
  // 退職した社員も、在籍中の勤怠は修正できる
  ensureRef(db.employees, input.employeeId, "社員", "employeeId", current?.employeeId, (name) => `${name} さんは退職しているため勤怠を登録できません`);
  const employee = db.employees.find((e) => e.id === input.employeeId)!;
  const working = isWorkingKind(input.kind);
  // 休暇は予定として先の日付も登録できる。出勤・休日出勤・欠勤は今日まで
  ensure(input.date <= todayOf(ctx) || input.kind === "paid_leave" || input.kind === "special_leave", `${ATTENDANCE_KIND_LABEL[input.kind]}は未来の日付には登録できません`, "date");
  const duplicate = db.attendance.find((a) => a.employeeId === input.employeeId && a.date === input.date && a.id !== id);
  ensure(!duplicate, `${employee.name} さんの ${formatDate(input.date)} の勤怠はすでに登録されています`, "date");

  const values: Omit<Attendance, keyof ReturnType<typeof newAudited>> = {
    employeeId: input.employeeId,
    date: input.date,
    kind: input.kind,
    clockIn: working ? input.clockIn : null,
    clockOut: working ? input.clockOut : null,
    breakMinutes: working ? input.breakMinutes : 0,
    note: input.note,
  };
  const label = `${employee.name} ${formatDate(input.date)}`;
  const times = working ? `${values.clockIn ?? "—"}〜${values.clockOut ?? "—"}・休憩${values.breakMinutes}分` : "";
  if (current) {
    const before = `${ATTENDANCE_KIND_LABEL[current.kind]}${isWorkingKind(current.kind) ? ` ${current.clockIn ?? "—"}〜${current.clockOut ?? "—"}・休憩${current.breakMinutes}分` : ""}`;
    Object.assign(current, values);
    touch(current, ctx);
    writeAudit(db, ctx, { entityType: "attendance", entityId: current.id, entityLabel: label, action: "修正", summary: `勤怠を修正（${before} → ${ATTENDANCE_KIND_LABEL[input.kind]}${times ? ` ${times}` : ""}）` });
    return current.id;
  }
  const newId = ctx.newId();
  db.attendance.push({ ...newAudited(ctx, newId), ...values });
  writeAudit(db, ctx, { entityType: "attendance", entityId: newId, entityLabel: label, action: "登録", summary: `勤怠を登録（${ATTENDANCE_KIND_LABEL[input.kind]}${times ? ` ${times}` : ""}）` });
  return newId;
};

export const deleteAttendance: Service<{ id: ID }, void> = (db, input, ctx) => {
  const record = getOrThrow(db.attendance, input.id, "勤怠");
  const employee = db.employees.find((e) => e.id === record.employeeId);
  db.attendance.splice(db.attendance.indexOf(record), 1);
  writeAudit(db, ctx, { entityType: "attendance", entityId: record.id, entityLabel: `${employee?.name ?? ""} ${formatDate(record.date)}`, action: "削除", summary: `勤怠を削除（${ATTENDANCE_KIND_LABEL[record.kind]}）` });
};
