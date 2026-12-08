import { lineAmount, roundQty, taxAmount } from "@/lib/calculations/money";
import { addDaysISO, daysBetween, monthRange } from "@/lib/dates";
import type { ID, ISODate } from "@/types/common";
import type { Database } from "@/types/database";
import type { ItemType } from "@/types/transactions";
import { monthlyAttendanceRows } from "./attendance-views";
import { fiscalYearStart } from "./masters";
import { memoByDb } from "./memo";
import { completedIndex, workRecordRows } from "./production-views";
import { saleCost } from "./shipping-views";

/**
 * レポート（売上・生産実績・工数分析・在庫評価・売掛金残高）の集計。
 * どれも業務データから都度求め、保存はしない。金額は円、時間は分で返す。
 */

/* ───────── 共通 ───────── */

/** 年月（YYYY-MM）に n か月を足す */
export function shiftMonthKey(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const index = y * 12 + (m - 1) + n;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

/** start から count か月分の年月 */
export function monthKeys(start: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => shiftMonthKey(start, i));
}

/** 期間 [from, to] に含まれる年月（両端の月を含む） */
export function monthsBetween(from: ISODate, to: ISODate): string[] {
  const keys: string[] = [];
  for (let m = from.slice(0, 7); m <= to.slice(0, 7) && keys.length < 240; m = shiftMonthKey(m, 1)) keys.push(m);
  return keys;
}

/** 割合（分母が 0 のときは null。画面では「—」） */
export function ratio(numerator: number, denominator: number): number | null {
  return denominator > 0 ? numerator / denominator : null;
}

/** ABC 分析のランク：売上の多い順に累積し、70% までを A、90% までを B、残りを C とする */
export type AbcRank = "A" | "B" | "C";

export function abcRank(cumulativeBefore: number): AbcRank {
  if (cumulativeBefore < 0.7) return "A";
  if (cumulativeBefore < 0.9) return "B";
  return "C";
}

/* ───────── 売上レポート（年度） ───────── */

/** 年度（期首の年）。例：期首4月なら 2026-04〜2027-03 が 2026 年度 */
export function fiscalYearOf(date: ISODate, fiscalStartMonth: number): number {
  return Number(fiscalYearStart(date, fiscalStartMonth).slice(0, 4));
}

/** 選べる年度（データのある最初の年度から今年度まで、新しい順） */
export const fiscalYearOptions = memoByDb((db: Database, today: ISODate): number[] => {
  const start = db.settings.fiscalYearStartMonth;
  const current = fiscalYearOf(today, start);
  let first = current;
  for (const s of db.sales) first = Math.min(first, fiscalYearOf(s.salesDate, start));
  for (const o of db.salesOrders) first = Math.min(first, fiscalYearOf(o.orderDate, start));
  const years: number[] = [];
  for (let y = current; y >= first; y--) years.push(y);
  return years;
});

export interface SalesReportMonth {
  /** YYYY-MM */
  month: string;
  /** 受注高（税抜。取り消した受注を除く） */
  orders: number;
  /** 売上（税抜） */
  amount: number;
  cost: number;
  grossProfit: number;
  /** 前年同月の売上（その月すべて） */
  prevAmount: number;
  /**
   * 前年比の基準にする前年の売上。前年のその月のデータがそろっていなければ null。
   * 今月は前年の同じ日までの売上と比べる
   */
  prevBasis: number | null;
  /** 年度初めからの累計 */
  cumAmount: number;
  /** 前年同期の累計（前年度のデータが期首からそろっていなければ null） */
  cumPrevBasis: number | null;
  /** 今日より後の月（まだ来ていない月） */
  future: boolean;
}

export interface SalesReportCustomer {
  customerId: ID;
  name: string;
  code: string;
  amount: number;
  cost: number;
  grossProfit: number;
  share: number;
  /** この顧客までの累積構成比 */
  cumulativeShare: number;
  rank: AbcRank;
  /** 前年同期の売上（前年度のデータがそろっていなければ null） */
  prevAmount: number | null;
}

export interface SalesReportCategory {
  category: string;
  amount: number;
  cost: number;
  grossProfit: number;
  share: number;
  quantity: number;
}

export interface SalesReport {
  year: number;
  /** 年度の期間 */
  from: ISODate;
  to: ISODate;
  /** 前年同期と比べる最後の月（今年度は今月、過去の年度は期末の月） */
  compareUntil: string;
  /** 受注・売上のデータがある最初の日（これより前の月とは比べない） */
  dataFrom: ISODate | null;
  months: SalesReportMonth[];
  totals: {
    orders: number;
    amount: number;
    cost: number;
    grossProfit: number;
    /** 前年同期の売上・受注高（前年度のデータが期首からそろっていなければ null） */
    prevAmount: number | null;
    prevOrders: number | null;
  };
  customers: SalesReportCustomer[];
  categories: SalesReportCategory[];
}

/** 1年前の同じ日（YYYY-MM-DD の文字列で比べるので、2/29 もそのまま使える） */
function yearAgo(date: ISODate): ISODate {
  return `${Number(date.slice(0, 4)) - 1}${date.slice(4)}`;
}

export const salesReport = memoByDb((db: Database, year: number, today: ISODate): SalesReport => {
  const startMonth = `${year}-${String(db.settings.fiscalYearStartMonth).padStart(2, "0")}`;
  const keys = monthKeys(startMonth, 12);
  const prevKeys = keys.map((k) => shiftMonthKey(k, -12));
  const from = `${keys[0]}-01`;
  const to = monthRange(keys[11]!).end;
  const thisMonth = today.slice(0, 7);
  const compareUntil = thisMonth < keys[11]! ? thisMonth : keys[11]!;
  // 前年は「今日の1年前」までと比べる（今月の途中までの売上を、前年の同じ日までと比べるため）
  const prevCutoff = yearAgo(today);

  let dataFrom: ISODate | null = null;
  for (const o of db.salesOrders) if (!dataFrom || o.orderDate < dataFrom) dataFrom = o.orderDate;
  for (const s of db.sales) if (!dataFrom || s.salesDate < dataFrom) dataFrom = s.salesDate;
  // 前年のその月の初日からデータがあるときだけ比べる（システムを使い始めた月の途中からのデータとは比べない）
  const comparable = (prevMonth: string) => dataFrom !== null && `${prevMonth}-01` >= dataFrom;
  const yearComparable = comparable(prevKeys[0]!);

  const rows = new Map(keys.map((k, i) => [k, { month: k, orders: 0, amount: 0, cost: 0, grossProfit: 0, prevAmount: 0, prevBasis: comparable(prevKeys[i]!) ? 0 : null, cumAmount: 0, cumPrevBasis: null as number | null, future: k > thisMonth }]));
  const prevIndex = new Map(prevKeys.map((k, i) => [k, keys[i]!]));
  let prevOrders = 0;

  for (const o of db.salesOrders) {
    if (o.cancelled) continue;
    const m = o.orderDate.slice(0, 7);
    const amount = o.lines.reduce((s, l) => s + lineAmount(l.quantity, l.unitPrice), 0);
    const row = rows.get(m);
    if (row) row.orders += amount;
    else if (prevIndex.has(m) && o.orderDate <= prevCutoff) prevOrders += amount;
  }

  const customers = new Map(db.customers.map((c) => [c.id, c]));
  const products = new Map(db.products.map((p) => [p.id, p]));
  const byCustomer = new Map<ID, { amount: number; cost: number; prevAmount: number }>();
  const byCategory = new Map<string, SalesReportCategory>();
  for (const sale of db.sales) {
    const m = sale.salesDate.slice(0, 7);
    const row = rows.get(m);
    if (row) {
      const cost = saleCost(sale);
      row.amount += sale.subtotal;
      row.cost += cost;
      row.grossProfit = row.amount - row.cost;
      const c = byCustomer.get(sale.customerId) ?? { amount: 0, cost: 0, prevAmount: 0 };
      c.amount += sale.subtotal;
      c.cost += cost;
      byCustomer.set(sale.customerId, c);
      for (const l of sale.lines) {
        const category = products.get(l.productId)?.category || "未分類";
        const cat = byCategory.get(category) ?? { category, amount: 0, cost: 0, grossProfit: 0, share: 0, quantity: 0 };
        cat.amount += l.amount;
        cat.cost += lineAmount(l.quantity, l.unitCost);
        cat.grossProfit = cat.amount - cat.cost;
        cat.quantity = roundQty(cat.quantity + l.quantity);
        byCategory.set(category, cat);
      }
      continue;
    }
    const current = prevIndex.get(m);
    if (!current) continue;
    const r = rows.get(current)!;
    r.prevAmount += sale.subtotal;
    if (sale.salesDate <= prevCutoff) {
      if (r.prevBasis !== null) r.prevBasis += sale.subtotal;
      const c = byCustomer.get(sale.customerId) ?? { amount: 0, cost: 0, prevAmount: 0 };
      c.prevAmount += sale.subtotal;
      byCustomer.set(sale.customerId, c);
    }
  }

  const months = [...rows.values()];
  let cum = 0;
  let cumPrev = 0;
  for (const m of months) {
    cum += m.amount;
    cumPrev += m.prevBasis ?? 0;
    m.cumAmount = cum;
    m.cumPrevBasis = yearComparable ? cumPrev : null;
  }
  const amount = months.reduce((s, m) => s + m.amount, 0);
  const cost = months.reduce((s, m) => s + m.cost, 0);

  let running = 0;
  const customerRows: SalesReportCustomer[] = [...byCustomer.entries()]
    .filter(([, v]) => v.amount !== 0)
    .sort(([, a], [, b]) => b.amount - a.amount)
    .map(([id, v]) => {
      const share = amount > 0 ? v.amount / amount : 0;
      const before = running;
      running += share;
      const c = customers.get(id);
      return {
        customerId: id,
        name: c?.name ?? "不明な顧客",
        code: c?.code ?? "",
        amount: v.amount,
        cost: v.cost,
        grossProfit: v.amount - v.cost,
        share,
        cumulativeShare: running,
        rank: abcRank(before),
        prevAmount: yearComparable ? v.prevAmount : null,
      };
    });

  const categories = [...byCategory.values()].map((c) => ({ ...c, share: amount > 0 ? c.amount / amount : 0 })).sort((a, b) => b.amount - a.amount);

  return {
    year,
    from,
    to,
    compareUntil,
    dataFrom,
    months,
    totals: {
      orders: months.reduce((s, m) => s + m.orders, 0),
      amount,
      cost,
      grossProfit: amount - cost,
      prevAmount: yearComparable ? months.filter((m) => m.month <= compareUntil).reduce((s, m) => s + (m.prevBasis ?? 0), 0) : null,
      prevOrders: yearComparable ? prevOrders : null,
    },
    customers: customerRows,
    categories,
  };
});

/* ───────── 生産実績レポート ───────── */

export interface ProductionResultOrder {
  id: ID;
  number: string;
  productId: ID;
  productName: string;
  productCode: string;
  category: string;
  quantity: number;
  completedQty: number;
  defectQty: number;
  plannedEnd: ISODate;
  completedDate: ISODate;
  /** 納期（計画の完了日）までに完了したか */
  onTime: boolean;
  /** 計画の完了日から遅れた日数（遅れていなければ 0） */
  delayDays: number;
  /** 計画工数（工程の標準時間の合計） */
  plannedMinutes: number;
  /** 実績工数（作業実績の合計） */
  actualMinutes: number;
}

export interface ProductionResultGroup {
  key: string;
  name: string;
  sub: string;
  orders: number;
  onTime: number;
  completedQty: number;
  defectQty: number;
  plannedMinutes: number;
  actualMinutes: number;
}

export interface ProductionProcessRow {
  processId: ID;
  name: string;
  records: number;
  goodQty: number;
  defectQty: number;
  minutes: number;
  earnedMinutes: number;
}

export interface ProductionMonth {
  month: string;
  onTime: number;
  late: number;
  completedQty: number;
}

export interface ProductionReport {
  orders: ProductionResultOrder[];
  products: ProductionResultGroup[];
  processes: ProductionProcessRow[];
  months: ProductionMonth[];
  totals: { orders: number; onTime: number; completedQty: number; defectQty: number; plannedMinutes: number; actualMinutes: number; earnedMinutes: number; workMinutes: number };
}

/** 期間 [from, to] に完了した生産指示の実績と、期間内の作業実績の工程別集計 */
export const productionReport = memoByDb((db: Database, from: ISODate, to: ISODate): ProductionReport => {
  const products = new Map(db.products.map((p) => [p.id, p]));
  const completed = completedIndex(db);
  const records = workRecordRows(db);
  const byOrder = new Map<ID, { defect: number; minutes: number }>();
  for (const r of records) {
    const cur = byOrder.get(r.record.productionOrderId) ?? { defect: 0, minutes: 0 };
    cur.defect += r.record.defectQty;
    cur.minutes += r.record.workMinutes;
    byOrder.set(r.record.productionOrderId, cur);
  }

  const orders: ProductionResultOrder[] = [];
  for (const o of db.productionOrders) {
    if (o.status !== "completed" || !o.completedAt) continue;
    const date = o.completedAt.slice(0, 10);
    if (date < from || date > to) continue;
    const p = products.get(o.productId);
    const actual = byOrder.get(o.id);
    const delay = Math.max(0, daysBetween(o.plannedEnd, date));
    orders.push({
      id: o.id,
      number: o.number,
      productId: o.productId,
      productName: p?.name ?? "",
      productCode: p?.code ?? "",
      category: p?.category || "未分類",
      quantity: o.quantity,
      completedQty: completed.get(o.id) ?? 0,
      defectQty: actual?.defect ?? 0,
      plannedEnd: o.plannedEnd,
      completedDate: date,
      onTime: delay === 0,
      delayDays: delay,
      plannedMinutes: o.steps.reduce((s, st) => s + st.standardMinutes, 0),
      actualMinutes: actual?.minutes ?? 0,
    });
  }
  orders.sort((a, b) => b.completedDate.localeCompare(a.completedDate) || b.number.localeCompare(a.number));

  const byProduct = new Map<ID, ProductionResultGroup>();
  for (const o of orders) {
    const g = byProduct.get(o.productId) ?? { key: o.productId, name: o.productName, sub: o.productCode, orders: 0, onTime: 0, completedQty: 0, defectQty: 0, plannedMinutes: 0, actualMinutes: 0 };
    g.orders += 1;
    g.onTime += o.onTime ? 1 : 0;
    g.completedQty = roundQty(g.completedQty + o.completedQty);
    g.defectQty += o.defectQty;
    g.plannedMinutes += o.plannedMinutes;
    g.actualMinutes += o.actualMinutes;
    byProduct.set(o.productId, g);
  }

  const processNames = new Map(db.processes.map((p) => [p.id, { name: p.name, order: p.sortOrder ?? 0 }]));
  const byProcess = new Map<ID, ProductionProcessRow>();
  let earnedTotal = 0;
  let workTotal = 0;
  for (const r of records) {
    const rec = r.record;
    if (rec.date < from || rec.date > to) continue;
    const g = byProcess.get(rec.processId) ?? { processId: rec.processId, name: processNames.get(rec.processId)?.name ?? r.processName, records: 0, goodQty: 0, defectQty: 0, minutes: 0, earnedMinutes: 0 };
    g.records += 1;
    g.goodQty += rec.goodQty;
    g.defectQty += rec.defectQty;
    g.minutes += rec.workMinutes;
    g.earnedMinutes += r.earnedMinutes;
    earnedTotal += r.earnedMinutes;
    workTotal += rec.workMinutes;
    byProcess.set(rec.processId, g);
  }
  const processes = [...byProcess.values()].sort((a, b) => (processNames.get(a.processId)?.order ?? 0) - (processNames.get(b.processId)?.order ?? 0));

  // 月別（期間の両端は、完了した指示のある範囲に縮める）
  const dates = orders.map((o) => o.completedDate).sort();
  const monthFrom = from.startsWith("0000") ? (dates[0] ?? to) : from;
  const monthTo = to.startsWith("9999") ? (dates[dates.length - 1] ?? from) : to;
  const months = new Map(monthsBetween(monthFrom, monthTo).map((m) => [m, { month: m, onTime: 0, late: 0, completedQty: 0 }]));
  for (const o of orders) {
    const m = months.get(o.completedDate.slice(0, 7));
    if (!m) continue;
    if (o.onTime) m.onTime += 1;
    else m.late += 1;
    m.completedQty = roundQty(m.completedQty + o.completedQty);
  }

  return {
    orders,
    products: [...byProduct.values()].sort((a, b) => b.completedQty - a.completedQty),
    processes,
    months: [...months.values()],
    totals: {
      orders: orders.length,
      onTime: orders.filter((o) => o.onTime).length,
      completedQty: roundQty(orders.reduce((s, o) => s + o.completedQty, 0)),
      defectQty: orders.reduce((s, o) => s + o.defectQty, 0),
      plannedMinutes: orders.reduce((s, o) => s + o.plannedMinutes, 0),
      actualMinutes: orders.reduce((s, o) => s + o.actualMinutes, 0),
      earnedMinutes: earnedTotal,
      workMinutes: workTotal,
    },
  };
});

/* ───────── 工数分析レポート（月） ───────── */

export interface WorkHoursEmployeeRow {
  employeeId: ID;
  code: string;
  name: string;
  departmentId: ID;
  departmentName: string;
  hourlyCost: number;
  /** 出勤日数（休日出勤を含む） */
  attendanceDays: number;
  /** 就業時間（勤怠の実働） */
  attendanceMinutes: number;
  overtimeMinutes: number;
  /** 作業時間（作業実績） */
  workMinutes: number;
  /** 標準時間（作業実績の出来高） */
  earnedMinutes: number;
  records: number;
  /** 作業時間 × 工数単価 */
  laborCost: number;
  /** 就業時間 × 工数単価 */
  attendanceCost: number;
}

export interface WorkHoursOrderRow {
  productionOrderId: ID;
  number: string;
  productName: string;
  employees: number;
  minutes: number;
  earnedMinutes: number;
  laborCost: number;
}

export interface WorkHoursProcessRow {
  processId: ID;
  name: string;
  minutes: number;
  earnedMinutes: number;
  laborCost: number;
  records: number;
}

export interface WorkHoursReport {
  employees: WorkHoursEmployeeRow[];
  orders: WorkHoursOrderRow[];
  processes: WorkHoursProcessRow[];
}

/** 工数単価（円/時間）× 分 → 円（1円未満は四捨五入） */
export function laborCostOf(minutes: number, hourlyCost: number): number {
  return Math.round((minutes * hourlyCost) / 60);
}

/**
 * 月の工数。製造部門の社員と、その月に作業実績のある社員を対象に、
 * 勤怠の就業時間と作業実績の作業時間を比べる（稼働率 = 作業時間 ÷ 就業時間、能率 = 標準時間 ÷ 作業時間）。
 */
export const workHoursReport = memoByDb((db: Database, month: string, today: ISODate): WorkHoursReport => {
  const { start, end } = monthRange(month);
  const employees = new Map(db.employees.map((e) => [e.id, e]));
  const departments = new Map(db.departments.map((d) => [d.id, d]));
  const attendance = new Map(monthlyAttendanceRows(db, month, today).map((r) => [r.employee.id, r]));
  const records = workRecordRows(db).filter((r) => r.record.date >= start && r.record.date <= end);

  const work = new Map<ID, { minutes: number; earned: number; records: number; cost: number }>();
  const orders = new Map<ID, WorkHoursOrderRow & { people: Set<ID> }>();
  const processes = new Map<ID, WorkHoursProcessRow>();
  for (const r of records) {
    const rec = r.record;
    const rate = employees.get(rec.employeeId)?.hourlyCost ?? 0;
    const cost = laborCostOf(rec.workMinutes, rate);
    const w = work.get(rec.employeeId) ?? { minutes: 0, earned: 0, records: 0, cost: 0 };
    w.minutes += rec.workMinutes;
    w.earned += r.earnedMinutes;
    w.records += 1;
    w.cost += cost;
    work.set(rec.employeeId, w);

    const o = orders.get(rec.productionOrderId) ?? { productionOrderId: rec.productionOrderId, number: r.orderNumber, productName: r.productName, employees: 0, minutes: 0, earnedMinutes: 0, laborCost: 0, people: new Set<ID>() };
    o.minutes += rec.workMinutes;
    o.earnedMinutes += r.earnedMinutes;
    o.laborCost += cost;
    o.people.add(rec.employeeId);
    orders.set(rec.productionOrderId, o);

    const p = processes.get(rec.processId) ?? { processId: rec.processId, name: r.processName, minutes: 0, earnedMinutes: 0, laborCost: 0, records: 0 };
    p.minutes += rec.workMinutes;
    p.earnedMinutes += r.earnedMinutes;
    p.laborCost += cost;
    p.records += 1;
    processes.set(rec.processId, p);
  }

  const targets = db.employees.filter((e) => work.has(e.id) || (e.active && e.hireDate <= end && departments.get(e.departmentId)?.kind === "production"));
  const employeeRows: WorkHoursEmployeeRow[] = targets
    .sort((a, b) => (departments.get(a.departmentId)?.sortOrder ?? 0) - (departments.get(b.departmentId)?.sortOrder ?? 0) || a.code.localeCompare(b.code))
    .map((e) => {
      const a = attendance.get(e.id);
      const w = work.get(e.id);
      const attendanceMinutes = a?.workMinutes ?? 0;
      return {
        employeeId: e.id,
        code: e.code,
        name: e.name,
        departmentId: e.departmentId,
        departmentName: departments.get(e.departmentId)?.name ?? "",
        hourlyCost: e.hourlyCost,
        attendanceDays: (a?.workDays ?? 0) + (a?.holidayWorkDays ?? 0),
        attendanceMinutes,
        overtimeMinutes: a?.overtimeMinutes ?? 0,
        workMinutes: w?.minutes ?? 0,
        earnedMinutes: w?.earned ?? 0,
        records: w?.records ?? 0,
        laborCost: w?.cost ?? 0,
        attendanceCost: laborCostOf(attendanceMinutes, e.hourlyCost),
      };
    });

  return {
    employees: employeeRows,
    orders: [...orders.values()].map(({ people, ...o }) => ({ ...o, employees: people.size })).sort((a, b) => b.laborCost - a.laborCost),
    processes: [...processes.values()].sort((a, b) => b.minutes - a.minutes),
  };
});

/* ───────── 在庫評価レポート ───────── */

/** 在庫を使った（売った）とみなす出庫の種類。移動・調整・棚卸差異は含めない */
const OUTBOUND_TYPES = new Set(["issue", "consumption", "shipment"]);
/** 滞留とみなす、出庫のない日数 */
export const SLOW_MOVING_DAYS = 90;

export interface InventoryValuationRow {
  key: string;
  itemType: ItemType;
  itemId: ID;
  code: string;
  name: string;
  /** 製品は製品分類、材料は材質 */
  category: string;
  unit: string;
  quantity: number;
  /** 評価単価（材料は最終仕入単価、製品は標準原価） */
  unitPrice: number;
  value: number;
  /** 保管場所ごとの数量 */
  locations: { locationId: ID; name: string; quantity: number }[];
  /** 基準日までの最後の出庫日 */
  lastOutDate: ISODate | null;
  /** 基準日までの90日の出庫数 */
  outQty90: number;
  /** 在庫日数 = 在庫数 ÷ 1日あたりの出庫数（90日の平均）。出庫がなければ null */
  stockDays: number | null;
  /** 在庫があり、90日出庫がない */
  slow: boolean;
}

export interface InventoryValuation {
  asOf: ISODate;
  rows: InventoryValuationRow[];
  /** 月末ごとの在庫金額（直近12か月。評価単価は今の単価） */
  trend: { month: string; material: number; product: number }[];
}

export const inventoryValuation = memoByDb((db: Database, asOf: ISODate): InventoryValuation => {
  const until = `${asOf}T23:59`;
  const since = addDaysISO(asOf, -(SLOW_MOVING_DAYS - 1));
  const units = new Map(db.units.map((u) => [u.id, u.name]));
  const locations = new Map(db.locations.map((l) => [l.id, l.name]));
  const qty = new Map<string, Map<ID, number>>();
  const lastOut = new Map<string, ISODate>();
  const out90 = new Map<string, number>();
  for (const tx of db.inventoryTransactions) {
    if (tx.datetime > until) continue;
    const key = `${tx.itemType}:${tx.itemId}`;
    const byLoc = qty.get(key) ?? new Map<ID, number>();
    byLoc.set(tx.locationId, roundQty((byLoc.get(tx.locationId) ?? 0) + tx.quantity));
    qty.set(key, byLoc);
    if (OUTBOUND_TYPES.has(tx.type) && tx.quantity < 0) {
      const d = tx.datetime.slice(0, 10);
      if (!lastOut.has(key) || lastOut.get(key)! < d) lastOut.set(key, d);
      if (d >= since) out90.set(key, roundQty((out90.get(key) ?? 0) + -tx.quantity));
    }
  }

  const items: { itemType: ItemType; id: ID; code: string; name: string; category: string; unitId: ID; price: number; active: boolean }[] = [
    ...db.materials.map((m) => ({ itemType: "material" as const, id: m.id, code: m.code, name: m.name, category: m.grade || "材質なし", unitId: m.unitId, price: m.unitPrice, active: m.active })),
    ...db.products.map((p) => ({ itemType: "product" as const, id: p.id, code: p.code, name: p.name, category: p.category || "未分類", unitId: p.unitId, price: p.standardCost, active: p.active })),
  ];

  const rows: InventoryValuationRow[] = [];
  for (const item of items) {
    const key = `${item.itemType}:${item.id}`;
    const byLoc = qty.get(key);
    const locs = byLoc ? [...byLoc.entries()].filter(([, q]) => q !== 0).map(([locationId, quantity]) => ({ locationId, name: locations.get(locationId) ?? "", quantity })) : [];
    const quantity = roundQty(locs.reduce((s, l) => s + l.quantity, 0));
    // 在庫がなく、使わなくなった品目は出さない
    if (quantity === 0 && !item.active) continue;
    const outQty = out90.get(key) ?? 0;
    rows.push({
      key,
      itemType: item.itemType,
      itemId: item.id,
      code: item.code,
      name: item.name,
      category: item.category,
      unit: units.get(item.unitId) ?? "",
      quantity,
      unitPrice: item.price,
      value: Math.round(quantity * item.price),
      locations: locs,
      lastOutDate: lastOut.get(key) ?? null,
      outQty90: outQty,
      stockDays: quantity > 0 && outQty > 0 ? Math.round((quantity / outQty) * SLOW_MOVING_DAYS) : null,
      slow: quantity > 0 && outQty === 0,
    });
  }
  rows.sort((a, b) => b.value - a.value);

  // 月末の在庫金額の推移
  const prices = new Map(items.map((i) => [`${i.itemType}:${i.id}`, i.price]));
  const end = asOf.slice(0, 7);
  const months = monthKeys(shiftMonthKey(end, -11), 12);
  const ends = months.map((m) => (m === end ? until : `${monthRange(m).end}T23:59`));
  const trend = months.map((month) => ({ month, material: 0, product: 0 }));
  const sorted = [...db.inventoryTransactions].sort((a, b) => a.datetime.localeCompare(b.datetime));
  const running = new Map<string, number>();
  let i = 0;
  ends.forEach((limit, mi) => {
    for (; i < sorted.length && sorted[i]!.datetime <= limit; i++) {
      const tx = sorted[i]!;
      const key = `${tx.itemType}:${tx.itemId}`;
      running.set(key, roundQty((running.get(key) ?? 0) + tx.quantity));
    }
    for (const [key, q] of running) {
      const value = Math.round(q * (prices.get(key) ?? 0));
      if (key.startsWith("material:")) trend[mi]!.material += value;
      else trend[mi]!.product += value;
    }
  });

  return { asOf, rows, trend };
});

/* ───────── 売掛金残高レポート（月） ───────── */

export const AGING_BUCKETS = [
  { key: "current", label: "期限内" },
  { key: "d30", label: "1〜30日" },
  { key: "d60", label: "31〜60日" },
  { key: "d90", label: "61〜90日" },
  { key: "over", label: "91日以上" },
] as const;
export type AgingKey = (typeof AGING_BUCKETS)[number]["key"];

/** 支払期限を過ぎた日数 → 年齢区分 */
export function agingKey(daysPastDue: number): AgingKey {
  if (daysPastDue <= 0) return "current";
  if (daysPastDue <= 30) return "d30";
  if (daysPastDue <= 60) return "d60";
  if (daysPastDue <= 90) return "d90";
  return "over";
}

export interface ReceivableReportRow {
  customerId: ID;
  code: string;
  name: string;
  /** 前月末の請求残高 */
  opening: number;
  /** 当月の請求額（税込） */
  billed: number;
  /** 当月の入金（請求に消し込んだ額。振込手数料を含む） */
  received: number;
  /** 当月末（今月は今日）の請求残高 */
  closing: number;
  aging: Record<AgingKey, number>;
  /** 期日を過ぎた残高 */
  overdue: number;
  /** 最も古い未入金の支払期限 */
  oldestDueDate: ISODate | null;
  /** 基準日時点で請求書に載っていない売上（税込） */
  unbilled: number;
  creditLimit: number;
}

export interface ReceivableReport {
  month: string;
  /** 基準日（過去の月は月末、今月は今日） */
  asOf: ISODate;
  rows: ReceivableReportRow[];
  /** 月末ごとの残高（直近12か月）：期限内と期日超過 */
  trend: { month: string; current: number; overdue: number }[];
}

/** 基準日の請求残高（顧客ごと）と年齢区分 */
function balancesAt(db: Database, asOf: ISODate) {
  const paid = new Map<ID, number>();
  for (const p of db.payments) {
    if (p.date > asOf) continue;
    for (const a of p.allocations) paid.set(a.invoiceId, (paid.get(a.invoiceId) ?? 0) + a.amount);
  }
  const result = new Map<ID, { balance: number; aging: Record<AgingKey, number>; oldest: ISODate | null }>();
  for (const inv of db.invoices) {
    if (inv.state === "cancelled" || inv.issueDate > asOf) continue;
    const balance = inv.total - (paid.get(inv.id) ?? 0);
    if (balance === 0) continue;
    const cur = result.get(inv.customerId) ?? { balance: 0, aging: { current: 0, d30: 0, d60: 0, d90: 0, over: 0 }, oldest: null };
    cur.balance += balance;
    cur.aging[agingKey(daysBetween(inv.dueDate, asOf))] += balance;
    if (balance > 0 && inv.dueDate < asOf && (!cur.oldest || inv.dueDate < cur.oldest)) cur.oldest = inv.dueDate;
    result.set(inv.customerId, cur);
  }
  return result;
}

export const receivableReport = memoByDb((db: Database, month: string, today: ISODate): ReceivableReport => {
  const { start, end } = monthRange(month);
  const asOf = end < today ? end : today;
  const opening = balancesAt(db, addDaysISO(start, -1));
  const closing = balancesAt(db, asOf);
  const invoiceById = new Map(db.invoices.map((i) => [i.id, i]));

  const billed = new Map<ID, number>();
  for (const inv of db.invoices) {
    if (inv.state === "cancelled" || inv.issueDate < start || inv.issueDate > asOf) continue;
    billed.set(inv.customerId, (billed.get(inv.customerId) ?? 0) + inv.total);
  }
  const received = new Map<ID, number>();
  for (const p of db.payments) {
    if (p.date < start || p.date > asOf) continue;
    const allocated = p.allocations.reduce((s, a) => s + a.amount, 0);
    if (allocated) received.set(p.customerId, (received.get(p.customerId) ?? 0) + allocated);
  }
  const unbilled = new Map<ID, number>();
  for (const s of db.sales) {
    if (s.salesDate > asOf) continue;
    const inv = s.invoiceId ? invoiceById.get(s.invoiceId) : undefined;
    if (inv && inv.state !== "cancelled" && inv.issueDate <= asOf) continue;
    unbilled.set(s.customerId, (unbilled.get(s.customerId) ?? 0) + s.subtotal + taxAmount(s.subtotal, s.taxRate, db.settings.taxRounding));
  }

  const rows: ReceivableReportRow[] = [];
  for (const c of [...db.customers].sort((a, b) => a.code.localeCompare(b.code))) {
    const o = opening.get(c.id)?.balance ?? 0;
    const cl = closing.get(c.id);
    const b = billed.get(c.id) ?? 0;
    const r = received.get(c.id) ?? 0;
    const u = unbilled.get(c.id) ?? 0;
    if (o === 0 && b === 0 && r === 0 && !cl && u === 0) continue;
    const aging = cl?.aging ?? { current: 0, d30: 0, d60: 0, d90: 0, over: 0 };
    rows.push({
      customerId: c.id,
      code: c.code,
      name: c.name,
      opening: o,
      billed: b,
      received: r,
      closing: cl?.balance ?? 0,
      aging,
      overdue: aging.d30 + aging.d60 + aging.d90 + aging.over,
      oldestDueDate: cl?.oldest ?? null,
      unbilled: u,
      creditLimit: c.creditLimit,
    });
  }

  const trend = monthKeys(shiftMonthKey(month, -11), 12).map((m) => {
    const e = monthRange(m).end;
    const at = e < today ? e : today;
    let current = 0;
    let overdue = 0;
    if (m <= today.slice(0, 7)) {
      for (const v of balancesAt(db, at).values()) {
        current += v.aging.current;
        overdue += v.aging.d30 + v.aging.d60 + v.aging.d90 + v.aging.over;
      }
    }
    return { month: m, current, overdue };
  });

  return { month, asOf, rows, trend };
});
