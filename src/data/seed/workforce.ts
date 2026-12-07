import { parseISO } from "date-fns";
import { clockIn, clockOut, saveAttendance } from "@/services/attendance";
import type { ID, ISODate } from "@/types/common";
import type { Employee } from "@/types/masters";
import type { AttendanceKind } from "@/types/transactions";
import { DEPT, STAFF } from "../masters/organization";
import { minutesToTime, timeToMinutes, type SimContext } from "./context";

export interface DayPlan {
  employee: Employee;
  kind: AttendanceKind;
  /** 出勤時刻（分）。休暇は null */
  clockIn: number | null;
  /** 予定の退勤時刻（分）。製造の作業者は作業の終わりに合わせて後で決める */
  clockOut: number | null;
  /** 製造の作業に使える時間帯（分） */
  availableFrom: number;
  availableTo: number;
  note: string;
}

const PRODUCTION_DEPTS = new Set<string>([DEPT.machining, DEPT.finishing]);
/** 課長は午前中を管理業務に使い、午後から現場に入る */
const WORKING_MANAGERS = new Set(["emp-011", "emp-018"]);

export function isProductionWorker(e: Employee): boolean {
  return e.active && PRODUCTION_DEPTS.has(e.departmentId);
}

function roundTo5(minutes: number): number {
  return Math.round(minutes / 5) * 5;
}

/** 勤怠の対象者（役員は勤怠管理の対象外） */
function attendanceTargets(sim: SimContext): Employee[] {
  return sim.db.employees.filter((e) => e.active && e.departmentId !== DEPT.executive);
}

/** 平日の勤務予定（休暇・遅刻・早退・残業） */
export function planWorkday(sim: SimContext, date: ISODate, overtime: { machining: number; finishing: number }): Map<ID, DayPlan> {
  const { rng } = sim;
  const plans = new Map<ID, DayPlan>();
  const d = parseISO(date);
  const dow = d.getDay();
  const dayOfMonth = d.getDate();
  const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  const monthEdge = dayOfMonth >= lastDay - 3 || dayOfMonth <= 4;

  for (const e of attendanceTargets(sim)) {
    const start = timeToMinutes(e.workStart);
    const end = timeToMinutes(e.workEnd);
    const leaveRate = dow === 1 || dow === 5 ? 0.045 : 0.025;
    const r = rng.next();
    if (r < leaveRate) {
      plans.set(e.id, { employee: e, kind: "paid_leave", clockIn: null, clockOut: null, availableFrom: 0, availableTo: 0, note: rng.pick(["", "", "私用", "家族の行事", "通院"]) });
      continue;
    }
    if (r < leaveRate + 0.002) {
      plans.set(e.id, { employee: e, kind: "special_leave", clockIn: null, clockOut: null, availableFrom: 0, availableTo: 0, note: "慶弔休暇" });
      continue;
    }
    if (r < leaveRate + 0.004) {
      plans.set(e.id, { employee: e, kind: "absence", clockIn: null, clockOut: null, availableFrom: 0, availableTo: 0, note: "体調不良のため欠勤" });
      continue;
    }

    let inAt = start - rng.int(5, 25);
    let outAt = end + rng.int(2, 15);
    let note = "";
    const s = rng.next();
    if (s < 0.012) {
      inAt = roundTo5(start + rng.int(15, 90));
      note = rng.pick(["電車遅延のため遅刻", "通院のため遅刻", "私用のため遅刻"]);
    } else if (s < 0.024) {
      outAt = roundTo5(end - rng.int(60, 150));
      note = rng.pick(["通院のため早退", "私用のため早退", "子の学校行事のため早退"]);
    }

    const production = isProductionWorker(e);
    let availableTo = note.includes("早退") ? outAt - 5 : end;
    if (production && !note.includes("早退")) {
      const rate = e.departmentId === DEPT.machining ? overtime.machining : overtime.finishing;
      if (e.employmentType !== "パート" && rng.chance(rate)) availableTo = end + rng.pick([30, 60, 90, 120]);
    } else if (!production && !note.includes("早退")) {
      // 間接部門の残業（経理は月末月初、営業・生産管理は日々の業務）
      let otRate = 0.1;
      if (STAFF.accountants.includes(e.id as never) && monthEdge) otRate = 0.7;
      else if (e.departmentId === DEPT.sales) otRate = 0.28;
      else if (e.departmentId === DEPT.planning) otRate = 0.3;
      else if (e.departmentId === DEPT.purchasing) otRate = 0.15;
      if (e.employmentType !== "パート" && rng.chance(otRate)) outAt = end + rng.pick([20, 30, 45, 60, 90, 120]);
    }
    const availableFrom = WORKING_MANAGERS.has(e.id) ? 13 * 60 : Math.max(start, roundTo5(inAt + 5));
    plans.set(e.id, { employee: e, kind: "work", clockIn: inAt, clockOut: outAt, availableFrom, availableTo, note });
  }
  return plans;
}

/** 休日出勤の予定（製造の作業者だけ） */
export function planHolidayWork(sim: SimContext, workers: Employee[]): Map<ID, DayPlan> {
  const plans = new Map<ID, DayPlan>();
  for (const e of workers) {
    plans.set(e.id, {
      employee: e,
      kind: "holiday_work",
      clockIn: 8 * 60 + 30 - sim.rng.int(5, 20),
      clockOut: 15 * 60 + 30 + sim.rng.int(5, 15),
      availableFrom: 8 * 60 + 30,
      availableTo: 15 * 60 + 30,
      note: "納期対応のため休日出勤",
    });
  }
  return plans;
}

/**
 * 勤怠を登録する（出勤・退勤の打刻、休暇は日別勤怠の登録）。
 * 製造の作業者の退勤は、その日の作業実績の終了より後にする。
 */
export function writeAttendance(sim: SimContext, date: ISODate, plans: Map<ID, DayPlan>, lastWorkEnd: Map<ID, number>): void {
  for (const plan of plans.values()) {
    const e = plan.employee;
    if (plan.clockIn === null) {
      sim.run(
        saveAttendance,
        { employeeId: e.id, date, kind: plan.kind, clockIn: null, clockOut: null, breakMinutes: 0, note: plan.note },
        date,
        "09:10",
        "emp-003",
      );
      continue;
    }
    const workEnd = lastWorkEnd.get(e.id);
    const out = Math.max(plan.clockOut ?? 0, workEnd !== undefined ? workEnd + sim.rng.int(4, 12) : 0);
    const inTime = minutesToTime(plan.clockIn);
    sim.run(clockIn, { employeeId: e.id, date, time: inTime, holidayWork: plan.kind === "holiday_work" }, date, inTime, e.id);
    const outTime = minutesToTime(out);
    sim.run(clockOut, { employeeId: e.id, date, time: outTime }, date, outTime, e.id);
    if (plan.note) {
      const record = sim.db.attendance.find((a) => a.employeeId === e.id && a.date === date);
      if (record) record.note = plan.note;
    }
  }
}

/** 今日の出勤打刻（基準時刻より前に出勤した人だけ） */
export function writeTodayClockIns(sim: SimContext, plans: Map<ID, DayPlan>): void {
  const nowMinutes = sim.now.getHours() * 60 + sim.now.getMinutes();
  for (const plan of plans.values()) {
    if (plan.clockIn === null || plan.clockIn > nowMinutes) continue;
    const time = minutesToTime(plan.clockIn);
    sim.run(clockIn, { employeeId: plan.employee.id, date: sim.today, time }, sim.today, time, plan.employee.id);
  }
}
