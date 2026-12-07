import type { TimeHM } from "@/types/common";

const HM = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isValidTime(value: string): boolean {
  return HM.test(value);
}

/** "08:30" → 510 */
export function hmToMinutes(value: TimeHM): number {
  const match = HM.exec(value);
  if (!match) throw new Error(`時刻の形式が正しくありません：${value}`);
  return Number(match[1]) * 60 + Number(match[2]);
}

/** 510 → "08:30" */
export function minutesToHM(minutes: number): TimeHM {
  const m = Math.max(0, Math.round(minutes));
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

/** 実作業時間（分）= 終了 − 開始 − 休憩。マイナスにはしない */
export function workMinutes(start: TimeHM, end: TimeHM, breakMinutes: number): number {
  return Math.max(0, hmToMinutes(end) - hmToMinutes(start) - breakMinutes);
}

/** 分 → 時間（小数第1位まで、例 90 → 1.5） */
export function minutesToHours(minutes: number): number {
  return Math.round((minutes / 60) * 10) / 10;
}

/** 分 → "7:30" のような時間表記 */
export function formatDuration(minutes: number): string {
  const sign = minutes < 0 ? "-" : "";
  const m = Math.abs(Math.round(minutes));
  return `${sign}${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
}

/** 2つの時間帯が重なるか（端が接するだけなら重ならない） */
export function overlaps(aStart: TimeHM, aEnd: TimeHM, bStart: TimeHM, bEnd: TimeHM): boolean {
  return hmToMinutes(aStart) < hmToMinutes(bEnd) && hmToMinutes(bStart) < hmToMinutes(aEnd);
}
