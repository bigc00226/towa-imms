import { addMonths, endOfMonth, format } from "date-fns";
import { calcDocumentTotals } from "@/lib/calculations/documents";
import { taxAmount } from "@/lib/calculations/money";
import { materialStockLevel } from "@/selectors/inventory";
import { parseDate, toISODate } from "@/lib/dates";
import type { ID, ISODate } from "@/types/common";
import type { Database } from "@/types/database";
import type { InventoryTransaction, ProcessStep, ProductionOrder, SalesOrder } from "@/types/transactions";
import { buildPaidIndex, invoiceBalance, isOverdue } from "./billing";
import { buildStockIndex, itemKey } from "./inventory";
import { memoByDb } from "./memo";
import { buildStepActualsIndex } from "./production";
import { buildShippedIndex, isLineDelayed, salesOrderStatus } from "./sales";

/** ダッシュボードの集計。すべて業務データから求め、データが変わればその場で変わる */

export interface MonthPoint {
  /** YYYY-MM */
  month: string;
  /** 表示用（例：12月） */
  label: string;
  amount: number;
  count: number;
  /** 今月（途中） */
  current: boolean;
}

export interface Kpis {
  salesThisMonth: number;
  /** 前月の同じ日まで */
  salesPrevMonthToDate: number;
  orderAmountThisMonth: number;
  orderAmountPrevMonthToDate: number;
  orderCountThisMonth: number;
  orderCountPrevMonthToDate: number;
  inProduction: number;
  released: number;
  planned: number;
  completedThisMonth: number;
  completedPrevMonthToDate: number;
  delayedOrders: number;
  materialAlerts: number;
  materialShortages: number;
  /** 未請求の売上（税込） */
  unbilledAmount: number;
  unbilledCount: number;
  /** 請求済みで未入金の残高（税込） */
  receivableAmount: number;
  overdueAmount: number;
  overdueCount: number;
}

function orderAmount(order: SalesOrder): number {
  return calcDocumentTotals(order.lines, order.taxRate, "floor").subtotal;
}

/** 当月の1日〜今日と、前月の1日〜同じ日（前月にその日がなければ月末） */
function monthWindows(today: ISODate) {
  const t = parseDate(today);
  const start = toISODate(new Date(t.getFullYear(), t.getMonth(), 1));
  const prevStart = toISODate(new Date(t.getFullYear(), t.getMonth() - 1, 1));
  const prevEndDate = Math.min(t.getDate(), endOfMonth(new Date(t.getFullYear(), t.getMonth() - 1, 1)).getDate());
  const prevEnd = toISODate(new Date(t.getFullYear(), t.getMonth() - 1, prevEndDate));
  return { start, prevStart, prevEnd };
}

const inRange = (d: string, from: string, to: string) => d >= from && d <= to;

export const dashboardKpis = memoByDb((db: Database, today: ISODate): Kpis => {
  const { start, prevStart, prevEnd } = monthWindows(today);
  const k: Kpis = {
    salesThisMonth: 0,
    salesPrevMonthToDate: 0,
    orderAmountThisMonth: 0,
    orderAmountPrevMonthToDate: 0,
    orderCountThisMonth: 0,
    orderCountPrevMonthToDate: 0,
    inProduction: 0,
    released: 0,
    planned: 0,
    completedThisMonth: 0,
    completedPrevMonthToDate: 0,
    delayedOrders: 0,
    materialAlerts: 0,
    materialShortages: 0,
    unbilledAmount: 0,
    unbilledCount: 0,
    receivableAmount: 0,
    overdueAmount: 0,
    overdueCount: 0,
  };

  for (const s of db.sales) {
    if (inRange(s.salesDate, start, today)) k.salesThisMonth += s.subtotal;
    else if (inRange(s.salesDate, prevStart, prevEnd)) k.salesPrevMonthToDate += s.subtotal;
    if (!s.invoiceId) {
      k.unbilledAmount += s.subtotal + taxAmount(s.subtotal, s.taxRate, db.settings.taxRounding);
      k.unbilledCount += 1;
    }
  }

  const shipped = buildShippedIndex(db);
  for (const o of db.salesOrders) {
    if (o.cancelled) continue;
    if (inRange(o.orderDate, start, today)) {
      k.orderAmountThisMonth += orderAmount(o);
      k.orderCountThisMonth += 1;
    } else if (inRange(o.orderDate, prevStart, prevEnd)) {
      k.orderAmountPrevMonthToDate += orderAmount(o);
      k.orderCountPrevMonthToDate += 1;
    }
    if (o.lines.some((l) => isLineDelayed(l, shipped.get(l.id) ?? 0, today))) k.delayedOrders += 1;
  }

  for (const p of db.productionOrders) {
    if (p.status === "in_progress") k.inProduction += 1;
    else if (p.status === "released") k.released += 1;
    else if (p.status === "planned") k.planned += 1;
    else if (p.status === "completed" && p.completedAt) {
      const d = toISODate(new Date(p.completedAt));
      if (inRange(d, start, today)) k.completedThisMonth += 1;
      else if (inRange(d, prevStart, prevEnd)) k.completedPrevMonthToDate += 1;
    }
  }

  const stock = buildStockIndex(db.inventoryTransactions);
  for (const m of db.materials) {
    if (!m.active) continue;
    const level = materialStockLevel(stock.byItem.get(itemKey("material", m.id)) ?? 0, m.reorderPoint, m.safetyStock);
    if (level !== "ok") k.materialAlerts += 1;
    if (level === "shortage") k.materialShortages += 1;
  }

  const paid = buildPaidIndex(db);
  for (const inv of db.invoices) {
    const amount = paid.get(inv.id) ?? 0;
    const balance = invoiceBalance(inv, amount);
    if (balance <= 0) continue;
    k.receivableAmount += balance;
    if (isOverdue(inv, amount, today)) {
      k.overdueAmount += balance;
      k.overdueCount += 1;
    }
  }
  return k;
});

/** 直近12か月（今月を含む）の月別の売上・受注 */
export const monthlyTrends = memoByDb((db: Database, today: ISODate): { sales: MonthPoint[]; orders: MonthPoint[] } => {
  const t = parseDate(today);
  const months = Array.from({ length: 12 }, (_, i) => {
    const d = addMonths(new Date(t.getFullYear(), t.getMonth(), 1), i - 11);
    return { month: format(d, "yyyy-MM"), label: `${d.getMonth() + 1}月`, year: d.getFullYear() };
  });
  const current = months[months.length - 1]!.month;
  const empty = () => new Map(months.map((m) => [m.month, { amount: 0, count: 0 }]));
  const sales = empty();
  const orders = empty();
  for (const s of db.sales) {
    const m = sales.get(s.salesDate.slice(0, 7));
    if (m && s.salesDate <= today) {
      m.amount += s.subtotal;
      m.count += 1;
    }
  }
  for (const o of db.salesOrders) {
    if (o.cancelled) continue;
    const m = orders.get(o.orderDate.slice(0, 7));
    if (m && o.orderDate <= today) {
      m.amount += orderAmount(o);
      m.count += 1;
    }
  }
  const toPoints = (map: ReturnType<typeof empty>): MonthPoint[] =>
    months.map((m, i) => ({
      month: m.month,
      // 年が変わる月と最初の月は年を付ける
      label: i === 0 || m.month.endsWith("-01") ? `${m.year}年${m.label}` : m.label,
      amount: map.get(m.month)!.amount,
      count: map.get(m.month)!.count,
      current: m.month === current,
    }));
  return { sales: toPoints(sales), orders: toPoints(orders) };
});

export interface ProcessProgressRow {
  processId: ID;
  name: string;
  /** 生産中・指示済みの指示に含まれるこの工程の計画数の合計 */
  plannedQty: number;
  /** 良品数の合計（計画数を上限にする） */
  goodQty: number;
  progress: number;
  /** この工程にある生産指示の数 */
  orders: number;
  /** 作業中の指示の数 */
  working: number;
}

/** 生産中・指示済みの指示について、工程ごとの進捗率（良品数 ÷ 計画数） */
export const processProgress = memoByDb((db: Database): ProcessProgressRow[] => {
  const actuals = buildStepActualsIndex(db.workRecords);
  const rows = new Map<ID, ProcessProgressRow>();
  for (const p of db.processes) {
    rows.set(p.id, { processId: p.id, name: p.name, plannedQty: 0, goodQty: 0, progress: 0, orders: 0, working: 0 });
  }
  for (const o of db.productionOrders) {
    if (o.status !== "in_progress" && o.status !== "released" && o.status !== "on_hold") continue;
    for (const s of o.steps) {
      const row = rows.get(s.processId);
      if (!row) continue;
      const good = s.status === "completed" ? s.plannedQty : Math.min(s.plannedQty, actuals.get(s.id)?.goodQty ?? 0);
      row.plannedQty += s.plannedQty;
      row.goodQty += good;
      row.orders += 1;
      if (s.status === "in_progress") row.working += 1;
    }
  }
  const order = new Map(db.processes.map((p) => [p.id, p.sortOrder]));
  return [...rows.values()]
    .filter((r) => r.orders > 0)
    .map((r) => ({ ...r, progress: r.plannedQty > 0 ? r.goodQty / r.plannedQty : 0 }))
    .sort((a, b) => (order.get(a.processId) ?? 0) - (order.get(b.processId) ?? 0));
});

export interface DepartmentHours {
  month: string;
  label: string;
  /** 部署ID → 時間 */
  hours: Record<ID, number>;
  current: boolean;
}

/** 直近6か月の部署別の作業工数（時間）。作業実績のある部署だけ */
export const departmentWorkHours = memoByDb((db: Database, today: ISODate): { departments: { id: ID; name: string }[]; months: DepartmentHours[] } => {
  const t = parseDate(today);
  const months = Array.from({ length: 6 }, (_, i) => {
    const d = addMonths(new Date(t.getFullYear(), t.getMonth(), 1), i - 5);
    return { month: format(d, "yyyy-MM"), label: `${d.getMonth() + 1}月` };
  });
  const deptOf = new Map(db.employees.map((e) => [e.id, e.departmentId]));
  const minutes = new Map<string, Map<ID, number>>(months.map((m) => [m.month, new Map()]));
  const used = new Set<ID>();
  for (const r of db.workRecords) {
    const bucket = minutes.get(r.date.slice(0, 7));
    const dept = deptOf.get(r.employeeId);
    if (!bucket || !dept || r.date > today) continue;
    bucket.set(dept, (bucket.get(dept) ?? 0) + r.workMinutes);
    used.add(dept);
  }
  const departments = db.departments.filter((d) => used.has(d.id)).map((d) => ({ id: d.id, name: d.name }));
  const current = months[months.length - 1]!.month;
  return {
    departments,
    months: months.map((m) => ({
      month: m.month,
      label: m.label,
      current: m.month === current,
      hours: Object.fromEntries(departments.map((d) => [d.id, Math.round(((minutes.get(m.month)!.get(d.id) ?? 0) / 60) * 10) / 10])),
    })),
  };
});

export interface RecentOrderRow {
  order: SalesOrder;
  customerName: string;
  amount: number;
  dueDate: ISODate | null;
  status: ReturnType<typeof salesOrderStatus>;
  delayed: boolean;
}

export const recentOrders = memoByDb((db: Database, today: ISODate, limit: number): RecentOrderRow[] => {
  const customerName = new Map(db.customers.map((c) => [c.id, c.shortName || c.name]));
  const shipped = buildShippedIndex(db);
  return [...db.salesOrders]
    .sort((a, b) => b.orderDate.localeCompare(a.orderDate) || b.number.localeCompare(a.number))
    .slice(0, limit)
    .map((order) => {
      const open = order.lines.filter((l) => (shipped.get(l.id) ?? 0) < l.quantity);
      return {
        order,
        customerName: customerName.get(order.customerId) ?? "",
        amount: orderAmount(order),
        dueDate: (open.length > 0 ? open : order.lines).map((l) => l.confirmedDate).sort()[0] ?? null,
        status: salesOrderStatus(db, order),
        delayed: !order.cancelled && open.some((l) => isLineDelayed(l, shipped.get(l.id) ?? 0, today)),
      };
    });
});

export interface TodayStepRow {
  order: ProductionOrder;
  step: ProcessStep;
  productName: string;
  processName: string;
  assigneeName: string;
  goodQty: number;
}

/** 本日の生産予定：今日が予定期間に入っている工程と、今日作業中の工程 */
export const todaysProduction = memoByDb((db: Database, today: ISODate): TodayStepRow[] => {
  const actuals = buildStepActualsIndex(db.workRecords);
  const productName = new Map(db.products.map((p) => [p.id, p.name]));
  const processName = new Map(db.processes.map((p) => [p.id, p.name]));
  const employeeName = new Map(db.employees.map((e) => [e.id, e.name]));
  const rows: TodayStepRow[] = [];
  for (const order of db.productionOrders) {
    if (order.status === "completed" || order.status === "cancelled") continue;
    for (const step of order.steps) {
      if (step.status === "completed") continue;
      const scheduled = step.plannedStart.slice(0, 10) <= today && step.plannedEnd.slice(0, 10) >= today;
      if (!scheduled && step.status !== "in_progress") continue;
      rows.push({
        order,
        step,
        productName: productName.get(order.productId) ?? "",
        processName: processName.get(step.processId) ?? "",
        assigneeName: step.assigneeId ? (employeeName.get(step.assigneeId) ?? "") : "",
        goodQty: actuals.get(step.id)?.goodQty ?? 0,
      });
    }
  }
  return rows.sort((a, b) => a.step.plannedStart.localeCompare(b.step.plannedStart) || a.order.number.localeCompare(b.order.number));
});

export interface InventoryRow {
  tx: InventoryTransaction;
  itemName: string;
  itemCode: string;
  unit: string;
  locationName: string;
}

export const recentInventory = memoByDb((db: Database, limit: number): InventoryRow[] => {
  const materials = new Map(db.materials.map((m) => [m.id, m]));
  const products = new Map(db.products.map((p) => [p.id, p]));
  const unitName = new Map(db.units.map((u) => [u.id, u.name]));
  const locationName = new Map(db.locations.map((l) => [l.id, l.name]));
  return [...db.inventoryTransactions]
    .sort((a, b) => b.datetime.localeCompare(a.datetime) || b.number.localeCompare(a.number))
    .slice(0, limit)
    .map((tx) => {
      const item = tx.itemType === "material" ? materials.get(tx.itemId) : products.get(tx.itemId);
      return {
        tx,
        itemName: item?.name ?? "",
        itemCode: item?.code ?? "",
        unit: item ? (unitName.get(item.unitId) ?? "") : "",
        locationName: locationName.get(tx.locationId) ?? "",
      };
    });
});
