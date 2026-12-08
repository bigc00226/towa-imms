import { addMonths, endOfMonth, getDate, parseISO } from "date-fns";
import type { ISODate } from "@/types/common";
import { END_OF_MONTH, type PaymentTerm } from "@/types/masters";
import { toISODate } from "@/lib/dates";

function dayInMonth(year: number, monthIndex: number, day: number): Date {
  const last = endOfMonth(new Date(year, monthIndex, 1));
  if (day === END_OF_MONTH || day >= getDate(last)) return last;
  return new Date(year, monthIndex, day);
}

/**
 * 指定日を含む締め期間の締日。
 * 例：20日締めで 6/21 → 7/20、6/20 → 6/20。末日締めで 6/21 → 6/30。
 */
export function closingDateFor(date: ISODate, closingDay: number): ISODate {
  const d = parseISO(date);
  const thisMonthClosing = dayInMonth(d.getFullYear(), d.getMonth(), closingDay);
  if (d <= thisMonthClosing) return toISODate(thisMonthClosing);
  const next = addMonths(new Date(d.getFullYear(), d.getMonth(), 1), 1);
  return toISODate(dayInMonth(next.getFullYear(), next.getMonth(), closingDay));
}

/** 締日から支払期限を求める（例：月末締め翌月末払い） */
export function dueDateFor(closingDate: ISODate, term: Pick<PaymentTerm, "paymentMonthOffset" | "paymentDay">): ISODate {
  const closing = parseISO(closingDate);
  const target = addMonths(new Date(closing.getFullYear(), closing.getMonth(), 1), term.paymentMonthOffset);
  return toISODate(dayInMonth(target.getFullYear(), target.getMonth(), term.paymentDay));
}

/** 支払条件の表示名（例：末日締め 翌月末日払い） */
export function describePaymentTerm(term: Pick<PaymentTerm, "closingDay" | "paymentMonthOffset" | "paymentDay">): string {
  const closing = term.closingDay === END_OF_MONTH ? "末日" : `${term.closingDay}日`;
  const month = ["当月", "翌月", "翌々月", "3か月後"][term.paymentMonthOffset] ?? `${term.paymentMonthOffset}か月後`;
  const pay = term.paymentDay === END_OF_MONTH ? "末日" : `${term.paymentDay}日`;
  return `${closing}締め ${month}${pay}払い`;
}

/** 締日が一致する顧客か（末日締めは月末の日付と一致） */
export function closingDayMatches(closingDay: number, closingDate: ISODate): boolean {
  const d = parseISO(closingDate);
  return toISODate(dayInMonth(d.getFullYear(), d.getMonth(), closingDay)) === closingDate;
}

/** 今日までで直近の締日（例：20日締めで 12/8 → 11/20、12/20 → 12/20） */
export function latestClosingDate(today: ISODate, closingDay: number): ISODate {
  const d = parseISO(today);
  const thisMonth = toISODate(dayInMonth(d.getFullYear(), d.getMonth(), closingDay));
  if (thisMonth <= today) return thisMonth;
  const prev = addMonths(new Date(d.getFullYear(), d.getMonth(), 1), -1);
  return toISODate(dayInMonth(prev.getFullYear(), prev.getMonth(), closingDay));
}
