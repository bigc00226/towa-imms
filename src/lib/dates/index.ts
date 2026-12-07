import {
  addDays,
  differenceInCalendarDays,
  endOfMonth,
  getDay,
  isValid,
  parseISO,
  startOfMonth,
} from "date-fns";
import type { ISODate, ISODateTime, TimeHM } from "@/types/common";
import { holidayName } from "./holidays";

export { getHolidays, holidayName } from "./holidays";

const pad2 = (n: number) => (n < 10 ? `0${n}` : String(n));

/** Date → YYYY-MM-DD（端末の時刻＝日本時間）。よく呼ばれるので date-fns の format を使わずに組み立てる */
export function toISODate(date: Date): ISODate {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/** Date → YYYY-MM-DDTHH:mm（日本時間のローカル日時） */
export function toLocalDateTime(date: Date): ISODateTime {
  return `${toISODate(date)}T${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

/** 日付と時刻を合わせたローカル日時 */
export function combineDateTime(date: ISODate, time: TimeHM): ISODateTime {
  return `${date}T${time}`;
}

/** YYYY-MM-DD / ISO 日時 → Date */
export function parseDate(value: string): Date {
  const m = /^(d{4})-(d{2})-(d{2})$/.exec(value);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return parseISO(value);
}

export function isValidISODate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && isValid(parseISO(value));
}

/** 年月（YYYY-MM） */
export function toYearMonth(value: ISODate | Date): string {
  return typeof value === "string" ? value.slice(0, 7) : toISODate(value).slice(0, 7);
}

export function monthRange(yearMonth: string): { start: ISODate; end: ISODate } {
  const first = parseISO(`${yearMonth}-01`);
  return { start: toISODate(startOfMonth(first)), end: toISODate(endOfMonth(first)) };
}

/** 2つの日付の差（日）。b − a */
export function daysBetween(a: ISODate, b: ISODate): number {
  return differenceInCalendarDays(parseISO(b), parseISO(a));
}

export function addDaysISO(date: ISODate, days: number): ISODate {
  return toISODate(addDays(parseISO(date), days));
}

/** 営業日か（土日・祝日・会社休日を除く） */
export function isBusinessDay(date: Date, companyHolidays: ReadonlySet<string>): boolean {
  const dow = getDay(date);
  if (dow === 0 || dow === 6) return false;
  if (holidayName(date)) return false;
  return !companyHolidays.has(toISODate(date));
}

/** 指定日以降で最初の営業日（指定日が営業日ならその日） */
export function nextBusinessDay(date: Date, companyHolidays: ReadonlySet<string>): Date {
  let d = date;
  while (!isBusinessDay(d, companyHolidays)) d = addDays(d, 1);
  return d;
}

/** n 営業日後（n=0 なら指定日以降の最初の営業日） */
export function addBusinessDays(date: Date, n: number, companyHolidays: ReadonlySet<string>): Date {
  let d = nextBusinessDay(date, companyHolidays);
  let remaining = n;
  while (remaining > 0) {
    d = addDays(d, 1);
    if (isBusinessDay(d, companyHolidays)) remaining -= 1;
  }
  return d;
}

/** 期間内の営業日数 */
export function countBusinessDays(start: ISODate, end: ISODate, companyHolidays: ReadonlySet<string>): number {
  let count = 0;
  const last = parseDate(end);
  for (let d = parseDate(start); d <= last; d = addDays(d, 1)) {
    if (isBusinessDay(d, companyHolidays)) count += 1;
  }
  return count;
}

/** 会社休日の標準（年末年始・夏季休暇）を年ごとに作る */
export function defaultCompanyHolidays(years: number[]): ISODate[] {
  const days: ISODate[] = [];
  for (const y of years) {
    for (const d of [29, 30, 31]) days.push(`${y}-12-${d}`);
    for (const d of [2, 3]) days.push(`${y}-01-0${d}`);
    for (const d of [13, 14, 15, 16]) days.push(`${y}-08-${d}`);
  }
  return days.sort();
}
