import { hmToMinutes, isValidTime } from "@/lib/calculations/time";
import type { ID, ISODate, TimeHM } from "@/types/common";
import type { Attendance, AttendanceKind } from "@/types/transactions";
import { DomainError, ensure, getOrThrow, newAudited, todayOf, touch, writeAudit, type Service } from "./core";

export const ATTENDANCE_KIND_LABEL: Record<AttendanceKind, string> = {
  work: "出勤",
  holiday_work: "休日出勤",
  paid_leave: "有給休暇",
  special_leave: "特別休暇",
  absence: "欠勤",
};

export const clockIn: Service<{ employeeId: ID; date: ISODate; time: TimeHM; holidayWork?: boolean }, ID> = (db, input, ctx) => {
  const employee = getOrThrow(db.employees, input.employeeId, "社員");
  ensure(employee.active, `${employee.name} は在籍していません`);
  ensure(isValidTime(input.time), "時刻を HH:mm の形で入力してください");
  ensure(input.date <= todayOf(ctx), "未来の日付には出勤登録できません");
  const existing = db.attendance.find((a) => a.employeeId === input.employeeId && a.date === input.date);
  if (existing) {
    if (existing.clockIn) throw new DomainError(`${employee.name} さんは ${existing.clockIn} に出勤登録済みです`);
    throw new DomainError(`${employee.name} さんのこの日の勤怠（${ATTENDANCE_KIND_LABEL[existing.kind]}）が登録済みです。日別勤怠から修正してください`);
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

export const clockOut: Service<{ employeeId: ID; date: ISODate; time: TimeHM }, void> = (db, input, ctx) => {
  const employee = getOrThrow(db.employees, input.employeeId, "社員");
  ensure(isValidTime(input.time), "時刻を HH:mm の形で入力してください");
  const record = db.attendance.find((a) => a.employeeId === input.employeeId && a.date === input.date);
  ensure(record?.clockIn, `${employee.name} さんはこの日の出勤登録がありません`);
  ensure(!record.clockOut, `${employee.name} さんは ${record.clockOut} に退勤登録済みです`);
  ensure(hmToMinutes(input.time) > hmToMinutes(record.clockIn), "退勤時刻は出勤時刻より後にしてください");
  record.clockOut = input.time;
  touch(record, ctx);
};

export interface AttendanceInput {
  employeeId: ID;
  date: ISODate;
  kind: AttendanceKind;
  clockIn: TimeHM | null;
  clockOut: TimeHM | null;
  breakMinutes: number;
  note: string;
}

/** 日別勤怠の登録・修正（管理者の手入力） */
export const saveAttendance: Service<AttendanceInput & { id?: ID }, ID> = (db, input, ctx) => {
  const employee = getOrThrow(db.employees, input.employeeId, "社員");
  const working = input.kind === "work" || input.kind === "holiday_work";
  if (working) {
    ensure(input.clockIn && isValidTime(input.clockIn), "出勤時刻を入力してください");
    if (input.clockOut) {
      ensure(isValidTime(input.clockOut), "退勤時刻を HH:mm の形で入力してください");
      ensure(hmToMinutes(input.clockOut) > hmToMinutes(input.clockIn), "退勤時刻は出勤時刻より後にしてください");
      ensure(
        input.breakMinutes >= 0 && input.breakMinutes < hmToMinutes(input.clockOut) - hmToMinutes(input.clockIn),
        "休憩時間が勤務時間より長くなっています",
      );
    }
  }
  const duplicate = db.attendance.find((a) => a.employeeId === input.employeeId && a.date === input.date && a.id !== input.id);
  ensure(!duplicate, `${employee.name} さんのこの日の勤怠はすでに登録されています`);

  const values: Omit<Attendance, keyof ReturnType<typeof newAudited>> = {
    employeeId: input.employeeId,
    date: input.date,
    kind: input.kind,
    clockIn: working ? input.clockIn : null,
    clockOut: working ? input.clockOut : null,
    breakMinutes: working ? input.breakMinutes : 0,
    note: input.note.trim(),
  };
  if (input.id) {
    const record = getOrThrow(db.attendance, input.id, "勤怠");
    Object.assign(record, values);
    touch(record, ctx);
    writeAudit(db, ctx, { entityType: "attendance", entityId: record.id, entityLabel: `${employee.name} ${input.date}`, action: "修正", summary: `勤怠を修正（${ATTENDANCE_KIND_LABEL[input.kind]}）` });
    return record.id;
  }
  const id = ctx.newId();
  db.attendance.push({ ...newAudited(ctx, id), ...values });
  writeAudit(db, ctx, { entityType: "attendance", entityId: id, entityLabel: `${employee.name} ${input.date}`, action: "登録", summary: `勤怠を登録（${ATTENDANCE_KIND_LABEL[input.kind]}）` });
  return id;
};

export const deleteAttendance: Service<{ id: ID }, void> = (db, input, ctx) => {
  const record = getOrThrow(db.attendance, input.id, "勤怠");
  const employee = db.employees.find((e) => e.id === record.employeeId);
  db.attendance.splice(db.attendance.indexOf(record), 1);
  writeAudit(db, ctx, { entityType: "attendance", entityId: record.id, entityLabel: `${employee?.name ?? ""} ${record.date}`, action: "削除", summary: "勤怠を削除" });
};
