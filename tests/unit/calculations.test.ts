import { describe, expect, it } from "vitest";
import { summarizeAttendance } from "@/lib/calculations/attendance";
import { calcDocumentTotals, calcLine } from "@/lib/calculations/documents";
import { lineAmount, marginRate, roundQty, roundYen, taxAmount } from "@/lib/calculations/money";
import { closingDateFor, describePaymentTerm, dueDateFor } from "@/lib/calculations/payment-terms";
import { standardMinutes, stepProgress, weightedProgress } from "@/lib/calculations/progress";
import { formatDuration, hmToMinutes, minutesToHM, overlaps, workMinutes } from "@/lib/calculations/time";
import { addBusinessDays, countBusinessDays, holidayName, isBusinessDay, parseDate, toISODate } from "@/lib/dates";
import { nextNumber } from "@/lib/numbering";
import { productionSpareAllowance } from "@/services/production";
import { END_OF_MONTH } from "@/types/masters";
import type { Attendance } from "@/types/transactions";

describe("金額の計算", () => {
  it("端数処理は浮動小数点の誤差に引きずられない", () => {
    expect(roundYen(0.1 * 3 * 10, "floor")).toBe(3);
    expect(roundYen(1.005 * 1000, "floor")).toBe(1005);
    expect(roundYen(99.5, "round")).toBe(100);
    expect(roundYen(100.01, "ceil")).toBe(101);
    expect(roundYen(-10.5, "floor")).toBe(-10);
  });

  it("明細金額は1円未満を切り捨て、消費税は合計に1回だけ端数処理する", () => {
    expect(lineAmount(3, 333.33)).toBe(999);
    expect(taxAmount(12_345, 10, "floor")).toBe(1234);
    expect(taxAmount(12_345, 10, "round")).toBe(1235);
    // 明細ごとに税を丸めると 3 × floor(33.3) = 99 円になるが、伝票合計で丸めると 99.9 → 99 円
    const totals = calcDocumentTotals(
      [
        { quantity: 1, unitPrice: 333, unitCost: 200 },
        { quantity: 1, unitPrice: 333, unitCost: 200 },
        { quantity: 1, unitPrice: 333, unitCost: 200 },
      ],
      10,
      "floor",
    );
    expect(totals).toEqual({ subtotal: 999, costTotal: 600, grossProfit: 399, marginRate: 399 / 999, tax: 99, total: 1098 });
  });

  it("利益率は売価0のとき0", () => {
    expect(marginRate(0, 100)).toBe(0);
    expect(marginRate(1000, 750)).toBe(0.25);
    expect(calcLine({ quantity: 10, unitPrice: 1200, unitCost: 900 })).toEqual({ amount: 12_000, cost: 9000, grossProfit: 3000, marginRate: 0.25 });
  });

  it("数量は小数第3位で丸める", () => {
    expect(roundQty(0.1 + 0.2)).toBe(0.3);
    expect(roundQty(12.34567)).toBe(12.346);
  });
});

describe("締日と支払期限", () => {
  it("20日締め：20日までは当月20日、21日からは翌月20日", () => {
    expect(closingDateFor("2026-06-20", 20)).toBe("2026-06-20");
    expect(closingDateFor("2026-06-21", 20)).toBe("2026-07-20");
    expect(closingDateFor("2026-12-25", 20)).toBe("2027-01-20");
  });

  it("末日締めは月の日数に合わせる（うるう年を含む）", () => {
    expect(closingDateFor("2027-02-10", END_OF_MONTH)).toBe("2027-02-28");
    expect(closingDateFor("2028-02-10", END_OF_MONTH)).toBe("2028-02-29");
    expect(closingDateFor("2026-04-30", END_OF_MONTH)).toBe("2026-04-30");
  });

  it("支払期限：翌月末・翌々月10日・存在しない日は月末にそろえる", () => {
    expect(dueDateFor("2026-12-31", { paymentMonthOffset: 1, paymentDay: END_OF_MONTH })).toBe("2027-01-31");
    expect(dueDateFor("2026-12-31", { paymentMonthOffset: 2, paymentDay: 10 })).toBe("2027-02-10");
    expect(dueDateFor("2027-01-20", { paymentMonthOffset: 1, paymentDay: 30 })).toBe("2027-02-28");
    expect(describePaymentTerm({ closingDay: 20, paymentMonthOffset: 2, paymentDay: 5 })).toBe("20日締め 翌々月5日払い");
    expect(describePaymentTerm({ closingDay: END_OF_MONTH, paymentMonthOffset: 1, paymentDay: END_OF_MONTH })).toBe("末日締め 翌月末日払い");
  });
});

describe("時刻・工数", () => {
  it("時刻と分の変換、実作業時間", () => {
    expect(hmToMinutes("08:30")).toBe(510);
    expect(minutesToHM(1050)).toBe("17:30");
    expect(workMinutes("08:30", "17:30", 60)).toBe(480);
    expect(workMinutes("10:00", "10:30", 60)).toBe(0);
    expect(formatDuration(450)).toBe("7:30");
    expect(formatDuration(-15)).toBe("-0:15");
    expect(() => hmToMinutes("25:00")).toThrow();
  });

  it("時間帯の重なり（端が接するだけなら重ならない）", () => {
    expect(overlaps("09:00", "10:00", "09:30", "11:00")).toBe(true);
    expect(overlaps("09:00", "10:00", "10:00", "11:00")).toBe(false);
    expect(overlaps("13:00", "14:00", "09:00", "17:00")).toBe(true);
  });

  it("計画工数と進捗率（計画工数で重み付け）", () => {
    expect(standardMinutes(30, 2.5, 100)).toBe(280);
    expect(stepProgress(50, 100)).toBe(0.5);
    expect(stepProgress(120, 100)).toBe(1);
    expect(stepProgress(0, 0, true)).toBe(1);
    expect(weightedProgress([{ progress: 1, weight: 100 }, { progress: 0, weight: 300 }])).toBe(0.25);
    expect(weightedProgress([{ progress: 1, weight: 0 }, { progress: 0, weight: 0 }])).toBe(0.5);
  });

  it("生産指示の予備は未手配数の5%（最低2個）", () => {
    expect(productionSpareAllowance(0)).toBe(0);
    expect(productionSpareAllowance(10)).toBe(2);
    expect(productionSpareAllowance(100)).toBe(5);
    expect(productionSpareAllowance(1001)).toBe(51);
  });
});

describe("勤怠の集計", () => {
  const schedule = { workStart: "08:30", workEnd: "17:30", breakMinutes: 60 };
  const base: Attendance = {
    id: "a",
    employeeId: "emp-012",
    date: "2026-12-08",
    kind: "work",
    clockIn: "08:30",
    clockOut: "17:30",
    breakMinutes: 60,
    note: "",
    createdAt: "",
    createdBy: null,
    updatedAt: "",
    updatedBy: null,
  };

  it("定時は残業なし、8時間を超えた分が残業", () => {
    expect(summarizeAttendance(base, schedule)).toMatchObject({ workMinutes: 480, overtimeMinutes: 0, status: "出勤" });
    expect(summarizeAttendance({ ...base, clockOut: "19:45" }, schedule)).toMatchObject({ workMinutes: 615, overtimeMinutes: 135 });
  });

  it("遅刻・早退・打刻漏れ・休日出勤・休暇", () => {
    expect(summarizeAttendance({ ...base, clockIn: "09:10" }, schedule)).toMatchObject({ lateMinutes: 40, status: "遅刻" });
    expect(summarizeAttendance({ ...base, clockIn: "09:00", clockOut: "16:00" }, schedule)).toMatchObject({ lateMinutes: 30, earlyLeaveMinutes: 90, status: "遅刻・早退" });
    expect(summarizeAttendance({ ...base, clockOut: null }, schedule).status).toBe("打刻漏れ");
    expect(summarizeAttendance({ ...base, kind: "holiday_work", clockIn: "08:30", clockOut: "12:00", breakMinutes: 0 }, schedule)).toMatchObject({ workMinutes: 210, overtimeMinutes: 210, status: "休日出勤" });
    expect(summarizeAttendance({ ...base, kind: "paid_leave", clockIn: null, clockOut: null }, schedule)).toMatchObject({ workMinutes: 0, status: "有給休暇" });
    expect(summarizeAttendance({ ...base, clockOut: "22:30" }, schedule).lateNightMinutes).toBe(30);
  });
});

describe("日付・営業日・採番", () => {
  it("祝日・振替休日・会社休日を営業日から除く", () => {
    const holidays = new Set(["2026-12-29", "2026-12-30", "2026-12-31", "2027-01-02", "2027-01-03"]);
    expect(holidayName(parseDate("2026-05-06"))).toBe("振替休日");
    expect(holidayName(parseDate("2026-09-22"))).toBe("国民の休日");
    expect(isBusinessDay(parseDate("2026-12-28"), holidays)).toBe(true);
    expect(isBusinessDay(parseDate("2026-12-29"), holidays)).toBe(false);
    expect(toISODate(addBusinessDays(parseDate("2026-12-28"), 1, holidays))).toBe("2027-01-04");
    expect(countBusinessDays("2026-12-28", "2027-01-08", holidays)).toBe(6);
  });

  it("日付の文字列は日本時間の日付として扱う", () => {
    expect(toISODate(parseDate("2026-03-01"))).toBe("2026-03-01");
    expect(toISODate(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
  });

  it("伝票番号は月ごとに1から振り直す", () => {
    const counters: Record<string, number> = {};
    expect(nextNumber(counters, "quotation", new Date(2026, 11, 1))).toBe("QT-2612-0001");
    expect(nextNumber(counters, "quotation", new Date(2026, 11, 20))).toBe("QT-2612-0002");
    expect(nextNumber(counters, "quotation", new Date(2027, 0, 4))).toBe("QT-2701-0001");
    expect(nextNumber(counters, "invoice", new Date(2027, 0, 4))).toBe("IV-2701-0001");
  });
});
