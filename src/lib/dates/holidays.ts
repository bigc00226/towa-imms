import { addDays, getDay } from "date-fns";

/**
 * 日本の祝日（2020年以降の祝日法にもとづく計算）。
 * 春分・秋分は1980〜2099年に使える近似式、振替休日・国民の休日も含む。
 */

const cache = new Map<number, Map<string, string>>();

function ymd(year: number, month: number, day: number): Date {
  return new Date(year, month - 1, day);
}

/** その月の第 n 月曜日 */
function nthMonday(year: number, month: number, n: number): Date {
  const first = ymd(year, month, 1);
  const offset = (8 - getDay(first)) % 7; // 最初の月曜日までの日数
  return ymd(year, month, 1 + offset + (n - 1) * 7);
}

function vernalEquinoxDay(year: number): number {
  return Math.floor(20.8431 + 0.242194 * (year - 1980) - Math.floor((year - 1980) / 4));
}

function autumnalEquinoxDay(year: number): number {
  return Math.floor(23.2488 + 0.242194 * (year - 1980) - Math.floor((year - 1980) / 4));
}

const pad2 = (n: number) => (n < 10 ? `0${n}` : String(n));
const key = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

export function getHolidays(year: number): Map<string, string> {
  const cached = cache.get(year);
  if (cached) return cached;

  const base: [Date, string][] = [
    [ymd(year, 1, 1), "元日"],
    [nthMonday(year, 1, 2), "成人の日"],
    [ymd(year, 2, 11), "建国記念の日"],
    [ymd(year, 2, 23), "天皇誕生日"],
    [ymd(year, 3, vernalEquinoxDay(year)), "春分の日"],
    [ymd(year, 4, 29), "昭和の日"],
    [ymd(year, 5, 3), "憲法記念日"],
    [ymd(year, 5, 4), "みどりの日"],
    [ymd(year, 5, 5), "こどもの日"],
    [nthMonday(year, 7, 3), "海の日"],
    [ymd(year, 8, 11), "山の日"],
    [nthMonday(year, 9, 3), "敬老の日"],
    [ymd(year, 9, autumnalEquinoxDay(year)), "秋分の日"],
    [nthMonday(year, 10, 2), "スポーツの日"],
    [ymd(year, 11, 3), "文化の日"],
    [ymd(year, 11, 23), "勤労感謝の日"],
  ];

  const holidays = new Map<string, string>();
  for (const [date, name] of base) holidays.set(key(date), name);

  // 国民の休日：前日と翌日が祝日に挟まれた平日
  for (const [date] of base) {
    const next = addDays(date, 1);
    const afterNext = addDays(date, 2);
    if (!holidays.has(key(next)) && holidays.has(key(afterNext)) && getDay(next) !== 0) {
      holidays.set(key(next), "国民の休日");
    }
  }

  // 振替休日：祝日が日曜日なら、その後の最初の祝日でない日
  for (const [date] of base) {
    if (getDay(date) !== 0) continue;
    let substitute = addDays(date, 1);
    while (holidays.has(key(substitute))) substitute = addDays(substitute, 1);
    holidays.set(key(substitute), "振替休日");
  }

  cache.set(year, holidays);
  return holidays;
}

/** 祝日名（祝日でなければ null） */
export function holidayName(date: Date): string | null {
  return getHolidays(date.getFullYear()).get(key(date)) ?? null;
}
