import { beforeAll, describe, expect, it } from "vitest";
import { createInitialData } from "@/data/initial-data";
import { createContext, runService } from "@/services/core";
import { setProductionHold } from "@/services/production";
import { dashboardKpis, departmentWorkHours, monthlyTrends, processProgress, recentInventory, recentOrders, todaysProduction } from "@/selectors/dashboard";
import { businessNotices } from "@/selectors/notifications";
import type { Database } from "@/types/database";

const NOW = new Date(2026, 11, 8, 10, 30);
const TODAY = "2026-12-08";
let db: Database;

beforeAll(() => {
  db = createInitialData(NOW);
});

describe("ダッシュボードの集計", () => {
  it("今月の売上・受注は伝票の合計と一致する", () => {
    const k = dashboardKpis(db, TODAY);
    const sales = db.sales.filter((s) => s.salesDate >= "2026-12-01" && s.salesDate <= TODAY).reduce((s, x) => s + x.subtotal, 0);
    expect(k.salesThisMonth).toBe(sales);
    const orders = db.salesOrders.filter((o) => !o.cancelled && o.orderDate >= "2026-12-01" && o.orderDate <= TODAY);
    expect(k.orderCountThisMonth).toBe(orders.length);
    expect(k.orderAmountThisMonth).toBe(orders.reduce((s, o) => s + o.lines.reduce((t, l) => t + Math.floor(l.quantity * l.unitPrice), 0), 0));
  });

  it("月別推移の今月分は KPI と一致し、12か月分ある", () => {
    const { sales, orders } = monthlyTrends(db, TODAY);
    expect(sales).toHaveLength(12);
    expect(sales.at(-1)).toMatchObject({ month: "2026-12", current: true, amount: dashboardKpis(db, TODAY).salesThisMonth });
    expect(orders.at(-1)!.count).toBe(dashboardKpis(db, TODAY).orderCountThisMonth);
    expect(sales[0]!.label).toBe("2026年1月");
  });

  it("納期遅延・材料の警告・未入金は通知と件数が合う", () => {
    const k = dashboardKpis(db, TODAY);
    const notices = businessNotices(db, TODAY);
    expect(notices.filter((n) => n.id.startsWith("delay-"))).toHaveLength(k.delayedOrders);
    expect(notices.filter((n) => n.id.startsWith("inv-overdue-"))).toHaveLength(k.overdueCount);
    expect(notices.filter((n) => n.id.startsWith("stock-short-"))).toHaveLength(k.materialShortages);
    expect(k.receivableAmount).toBeGreaterThan(k.overdueAmount);
    // 重大な通知から順に並ぶ
    const ranks = notices.map((n) => ({ critical: 0, warning: 1, info: 2 })[n.severity]);
    expect([...ranks].sort((a, b) => a - b)).toEqual(ranks);
  });

  it("工程別進捗・部署別工数・本日の予定・最近の受注・入出庫を返す", () => {
    const progress = processProgress(db);
    expect(progress.length).toBeGreaterThan(0);
    for (const r of progress) {
      expect(r.progress).toBeGreaterThanOrEqual(0);
      expect(r.progress).toBeLessThanOrEqual(1);
    }
    const hours = departmentWorkHours(db, TODAY);
    expect(hours.months).toHaveLength(6);
    expect(hours.departments.map((d) => d.id).sort()).toEqual(["dep-05", "dep-06"]);
    expect(todaysProduction(db, TODAY).every((r) => r.step.status !== "completed")).toBe(true);
    const recent = recentOrders(db, TODAY, 6);
    expect(recent).toHaveLength(6);
    expect(recent[0]!.order.orderDate >= recent[5]!.order.orderDate).toBe(true);
    expect(recentInventory(db, 8)).toHaveLength(8);
  });

  it("同じデータなら同じ結果を使い回し、データが変われば計算し直す", () => {
    expect(dashboardKpis(db, TODAY)).toBe(dashboardKpis(db, TODAY));
    expect(businessNotices(db, TODAY)).toBe(businessNotices(db, TODAY));
    const target = db.productionOrders.find((p) => p.status === "in_progress")!;
    const { db: next } = runService(db, setProductionHold, { id: target.id, hold: true, reason: "設備点検" }, createContext("emp-008", NOW));
    expect(dashboardKpis(next, TODAY).inProduction).toBe(dashboardKpis(db, TODAY).inProduction - 1);
    expect(businessNotices(next, TODAY).some((n) => n.id === `prod-hold-${target.id}` && n.detail === "理由：設備点検")).toBe(true);
  });
});
