import { beforeAll, describe, expect, it } from "vitest";
import { createInitialData } from "@/data/initial-data";
import { lineAmount } from "@/lib/calculations/money";
import { addDaysISO } from "@/lib/dates";
import { receivableSummary } from "@/selectors/billing-views";
import { stockOf } from "@/selectors/inventory";
import {
  abcRank,
  agingKey,
  fiscalYearOf,
  fiscalYearOptions,
  inventoryValuation,
  laborCostOf,
  monthsBetween,
  productionReport,
  receivableReport,
  salesReport,
  shiftMonthKey,
  SLOW_MOVING_DAYS,
  workHoursReport,
} from "@/selectors/report-views";
import { registerPayment } from "@/services/billing";
import { createContext, runService } from "@/services/core";
import type { ISODate } from "@/types/common";
import type { Database } from "@/types/database";

/**
 * レポートの集計。業務データ（初期データ）から求めた値が、元の伝票の合計と合うこと、
 * 内訳の合計が全体と合うこと、前年比・年齢区分などの決めごとどおりに分けられることを確かめる。
 */

const TODAY: ISODate = "2026-12-08";
let db: Database;

beforeAll(() => {
  db = createInitialData(new Date(2026, 11, 8, 9, 0));
});

describe("共通の決めごと", () => {
  it("年月の計算・期間の月・年度", () => {
    expect(shiftMonthKey("2026-12", 1)).toBe("2027-01");
    expect(shiftMonthKey("2026-01", -13)).toBe("2024-12");
    expect(monthsBetween("2026-11-15", "2027-02-01")).toEqual(["2026-11", "2026-12", "2027-01", "2027-02"]);
    expect(fiscalYearOf("2026-03-31", 4)).toBe(2025);
    expect(fiscalYearOf("2026-04-01", 4)).toBe(2026);
  });

  it("ABC ランクは累積構成比 70% までが A、90% までが B", () => {
    expect(abcRank(0)).toBe("A");
    expect(abcRank(0.69)).toBe("A");
    expect(abcRank(0.7)).toBe("B");
    expect(abcRank(0.89)).toBe("B");
    expect(abcRank(0.9)).toBe("C");
  });

  it("年齢区分は支払期限を過ぎた日数で分ける", () => {
    expect(agingKey(-5)).toBe("current");
    expect(agingKey(0)).toBe("current");
    expect(agingKey(1)).toBe("d30");
    expect(agingKey(30)).toBe("d30");
    expect(agingKey(31)).toBe("d60");
    expect(agingKey(61)).toBe("d90");
    expect(agingKey(91)).toBe("over");
  });

  it("労務費 = 分 × 工数単価 ÷ 60（円未満は四捨五入）", () => {
    expect(laborCostOf(90, 3000)).toBe(4500);
    expect(laborCostOf(1, 2900)).toBe(48);
  });
});

describe("売上レポート", () => {
  it("月別の売上・受注高は、年度内の売上伝票・受注の合計と合う", () => {
    const r = salesReport(db, 2026, TODAY);
    const sales = db.sales.filter((s) => s.salesDate >= r.from && s.salesDate <= r.to);
    expect(r.totals.amount).toBe(sales.reduce((s, x) => s + x.subtotal, 0));
    expect(r.months.reduce((s, m) => s + m.amount, 0)).toBe(r.totals.amount);
    const orders = db.salesOrders.filter((o) => !o.cancelled && o.orderDate >= r.from && o.orderDate <= r.to);
    expect(r.totals.orders).toBe(orders.reduce((s, o) => s + o.lines.reduce((t, l) => t + lineAmount(l.quantity, l.unitPrice), 0), 0));
    expect(r.months.at(-1)!.cumAmount).toBe(r.totals.amount);
    // 今月より後の月はまだ来ていない
    expect(r.months.filter((m) => m.future).map((m) => m.month)).toEqual(["2027-01", "2027-02", "2027-03"]);
  });

  it("顧客別の構成比の合計は 100%、分類別の売上の合計は全体と合う", () => {
    const r = salesReport(db, 2026, TODAY);
    expect(r.customers.reduce((s, c) => s + c.share, 0)).toBeCloseTo(1, 10);
    expect(r.customers.at(-1)!.cumulativeShare).toBeCloseTo(1, 10);
    expect(r.customers[0]!.rank).toBe("A");
    expect(r.categories.reduce((s, c) => s + c.amount, 0)).toBe(r.totals.amount);
  });

  it("前年の記録がそろっていない月・年度とは比べない（使い始めた月の途中からのデータとは比べない）", () => {
    const r = salesReport(db, 2026, TODAY);
    expect(r.dataFrom).not.toBeNull();
    // 前年度の期首（2025-04-01）より後から記録があるので、年度の前年比は出さない
    expect(r.totals.prevAmount).toBeNull();
    expect(r.customers.every((c) => c.prevAmount === null)).toBe(true);
    for (const m of r.months) {
      const prevMonthStart = `${shiftMonthKey(m.month, -12)}-01`;
      if (prevMonthStart < r.dataFrom!) expect(m.prevBasis).toBeNull();
      else expect(m.prevBasis).not.toBeNull();
    }
  });

  it("今月の前年比は、前年の同じ日までの売上と比べる", () => {
    const r = salesReport(db, 2026, TODAY);
    const dec = r.months.find((m) => m.month === "2026-12")!;
    const lastYearToDate = db.sales.filter((s) => s.salesDate >= "2025-12-01" && s.salesDate <= "2025-12-08").reduce((s, x) => s + x.subtotal, 0);
    const lastYearMonth = db.sales.filter((s) => s.salesDate.startsWith("2025-12")).reduce((s, x) => s + x.subtotal, 0);
    expect(dec.prevBasis).toBe(lastYearToDate);
    expect(dec.prevAmount).toBe(lastYearMonth);
  });

  it("選べる年度は、記録のある最初の年度から今年度まで", () => {
    expect(fiscalYearOptions(db, TODAY)).toEqual([2026, 2025]);
  });
});

describe("生産実績レポート", () => {
  it("期間内に完了した指示を数え、製品別・月別の合計が全体と合う", () => {
    const from = "2026-04-01";
    const to = "2027-03-31";
    const r = productionReport(db, from, to);
    const completed = db.productionOrders.filter((o) => o.status === "completed" && o.completedAt && o.completedAt.slice(0, 10) >= from && o.completedAt.slice(0, 10) <= to);
    expect(r.totals.orders).toBe(completed.length);
    expect(r.products.reduce((s, p) => s + p.orders, 0)).toBe(r.totals.orders);
    expect(r.products.reduce((s, p) => s + p.completedQty, 0)).toBeCloseTo(r.totals.completedQty, 6);
    expect(r.months.reduce((s, m) => s + m.onTime + m.late, 0)).toBe(r.totals.orders);
    expect(r.orders.filter((o) => o.onTime).length).toBe(r.totals.onTime);
    // 遅れた指示は、完了日が計画完了日より後
    for (const o of r.orders) expect(o.onTime).toBe(o.completedDate <= o.plannedEnd);
  });

  it("工程別の作業時間は、期間内の作業実績の合計と合う", () => {
    const r = productionReport(db, "2026-11-01", "2026-11-30");
    const minutes = db.workRecords.filter((w) => w.date >= "2026-11-01" && w.date <= "2026-11-30").reduce((s, w) => s + w.workMinutes, 0);
    expect(r.processes.reduce((s, p) => s + p.minutes, 0)).toBe(minutes);
    expect(r.totals.workMinutes).toBe(minutes);
  });
});

describe("工数分析レポート", () => {
  it("社員別・生産指示別・工程別の労務費と作業時間の合計が一致する", () => {
    const r = workHoursReport(db, "2026-11", TODAY);
    const byEmployee = r.employees.reduce((s, e) => s + e.laborCost, 0);
    expect(r.orders.reduce((s, o) => s + o.laborCost, 0)).toBe(byEmployee);
    expect(r.processes.reduce((s, p) => s + p.laborCost, 0)).toBe(byEmployee);
    const minutes = db.workRecords.filter((w) => w.date.startsWith("2026-11")).reduce((s, w) => s + w.workMinutes, 0);
    expect(r.employees.reduce((s, e) => s + e.workMinutes, 0)).toBe(minutes);
  });

  it("就業時間は勤怠の実働、労務費は作業時間 × 工数単価", () => {
    const r = workHoursReport(db, "2026-11", TODAY);
    const e = r.employees.find((x) => x.workMinutes > 0 && x.attendanceMinutes > 0)!;
    expect(e).toBeDefined();
    const records = db.workRecords.filter((w) => w.employeeId === e.employeeId && w.date.startsWith("2026-11"));
    expect(e.laborCost).toBe(records.reduce((s, w) => s + laborCostOf(w.workMinutes, e.hourlyCost), 0));
    expect(e.attendanceCost).toBe(laborCostOf(e.attendanceMinutes, e.hourlyCost));
    // 製造部門以外で作業実績のない社員（営業など）は対象にしない
    const sales = db.employees.filter((x) => db.departments.find((d) => d.id === x.departmentId)?.kind === "indirect");
    for (const s of sales) {
      if (!db.workRecords.some((w) => w.employeeId === s.id && w.date.startsWith("2026-11"))) expect(r.employees.some((x) => x.employeeId === s.id)).toBe(false);
    }
  });
});

describe("在庫評価レポート", () => {
  it("今日の在庫数は入出庫台帳の合計と合い、金額は数量 × 評価単価", () => {
    const r = inventoryValuation(db, TODAY);
    for (const row of r.rows) {
      expect(row.quantity).toBeCloseTo(stockOf(db, row.itemType, row.itemId), 6);
      expect(row.value).toBe(Math.round(row.quantity * row.unitPrice));
      const price = row.itemType === "material" ? db.materials.find((m) => m.id === row.itemId)!.unitPrice : db.products.find((p) => p.id === row.itemId)!.standardCost;
      expect(row.unitPrice).toBe(price);
    }
    // 月末の推移の最後（今月）は、今日の在庫金額の合計
    const last = r.trend.at(-1)!;
    expect(last.month).toBe("2026-12");
    expect(last.material + last.product).toBe(r.rows.reduce((s, x) => s + x.value, 0));
  });

  it(`在庫があり、直近${SLOW_MOVING_DAYS}日に出庫のない品目を滞留とする`, () => {
    const r = inventoryValuation(db, TODAY);
    const since = addDaysISO(TODAY, -(SLOW_MOVING_DAYS - 1));
    for (const row of r.rows) {
      const out = db.inventoryTransactions.some(
        (t) => t.itemType === row.itemType && t.itemId === row.itemId && ["issue", "consumption", "shipment"].includes(t.type) && t.quantity < 0 && t.datetime.slice(0, 10) >= since && t.datetime.slice(0, 10) <= TODAY,
      );
      expect(row.slow).toBe(row.quantity > 0 && !out);
    }
  });

  it("過去の基準日では、その日までの入出庫だけで数える", () => {
    const asOf = "2026-06-30";
    const r = inventoryValuation(db, asOf);
    const row = r.rows.find((x) => x.quantity > 0)!;
    const expected = db.inventoryTransactions.filter((t) => t.itemType === row.itemType && t.itemId === row.itemId && t.datetime <= `${asOf}T23:59`).reduce((s, t) => s + t.quantity, 0);
    expect(row.quantity).toBeCloseTo(expected, 6);
  });
});

describe("売掛金残高レポート", () => {
  it("前月末残高 ＋ 当月請求 − 当月入金 ＝ 当月末残高、年齢区分の合計は残高", () => {
    for (const month of ["2026-10", "2026-11", "2026-12"]) {
      const r = receivableReport(db, month, TODAY);
      for (const row of r.rows) {
        expect(row.opening + row.billed - row.received).toBe(row.closing);
        expect(Object.values(row.aging).reduce((s, v) => s + v, 0)).toBe(row.closing);
        expect(row.overdue).toBe(row.closing - row.aging.current);
      }
    }
  });

  it("今月の残高の合計は、請求一覧の残高の合計と同じ（月末の推移の最後も同じ）", () => {
    const r = receivableReport(db, "2026-12", TODAY);
    const total = r.rows.reduce((s, x) => s + x.closing, 0);
    expect(r.asOf).toBe(TODAY);
    expect(total).toBe(receivableSummary(db, TODAY).balance);
    const last = r.trend.at(-1)!;
    expect(last.current + last.overdue).toBe(total);
    // 前月の基準日は月末
    expect(receivableReport(db, "2026-11", TODAY).asOf).toBe("2026-11-30");
  });

  it("入金を登録すると、当月入金が増え、残高が減る", () => {
    const before = receivableReport(db, "2026-12", TODAY);
    const target = before.rows.find((r) => r.closing > 0)!;
    const invoice = db.invoices.find((i) => i.customerId === target.customerId && i.state === "issued" && i.total - db.payments.flatMap((p) => p.allocations).filter((a) => a.invoiceId === i.id).reduce((s, a) => s + a.amount, 0) >= 10_000)!;
    const { db: next } = runService(
      db,
      registerPayment,
      { customerId: target.customerId, date: TODAY, amount: 10_000, fee: 0, method: "銀行振込", bankAccount: "", allocations: [{ invoiceId: invoice.id, amount: 10_000 }], note: "" },
      createContext("emp-024", new Date(2026, 11, 8, 10, 0)),
    );
    const after = receivableReport(next, "2026-12", TODAY).rows.find((r) => r.customerId === target.customerId)!;
    expect(after.received).toBe(target.received + 10_000);
    expect(after.closing).toBe(target.closing - 10_000);
  });
});
