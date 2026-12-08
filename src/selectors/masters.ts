import { calcDocumentTotals } from "@/lib/calculations/documents";
import { lineAmount, roundQty, taxAmount } from "@/lib/calculations/money";
import { summarizeAttendance } from "@/lib/calculations/attendance";
import { parseDate, toISODate } from "@/lib/dates";
import type { ID, ISODate } from "@/types/common";
import type { Database } from "@/types/database";
import type { Material, Product } from "@/types/masters";
import type { Invoice, ProcessStep, ProductionOrder, PurchaseOrder, Quotation, SalesOrder, SalesOrderLine, WorkRecord } from "@/types/transactions";
import { buildPaidIndex, invoiceBalance, invoiceStatus, isOverdue } from "./billing";
import { buildAllocationIndex, buildStockIndex, itemKey, materialStockLevel, stockByLocation, type MaterialStockLevel } from "./inventory";
import { memoByDb } from "./memo";
import { buildCompletedIndex } from "./production";
import { buildReceivedIndex, purchaseOrderStatus } from "./purchasing";
import { buildShippedIndex, salesOrderStatus } from "./sales";

/** 期首日（設定の期首月から求める） */
export function fiscalYearStart(today: ISODate, startMonth: number): ISODate {
  const t = parseDate(today);
  const year = t.getMonth() + 1 >= startMonth ? t.getFullYear() : t.getFullYear() - 1;
  return toISODate(new Date(year, startMonth - 1, 1));
}

export function monthStart(today: ISODate): ISODate {
  return `${today.slice(0, 7)}-01`;
}

/* ───────── 顧客 ───────── */

export interface CustomerBalance {
  /** 請求済みで未入金の残高（税込） */
  invoiced: number;
  /** 売上確定済みで未請求の金額（税込） */
  unbilled: number;
  /** 期限を過ぎた未入金（税込） */
  overdue: number;
  /** 受注残（未出荷分の金額、税込） */
  backlog: number;
}

/** 顧客ごとの売掛金・受注残（一覧と詳細で同じ数字を使う） */
export const customerBalances = memoByDb((db: Database, today: ISODate): Map<ID, CustomerBalance> => {
  const map = new Map<ID, CustomerBalance>();
  const get = (id: ID) => {
    let b = map.get(id);
    if (!b) {
      b = { invoiced: 0, unbilled: 0, overdue: 0, backlog: 0 };
      map.set(id, b);
    }
    return b;
  };
  const paid = buildPaidIndex(db);
  for (const inv of db.invoices) {
    if (inv.state === "cancelled") continue;
    const p = paid.get(inv.id) ?? 0;
    const balance = invoiceBalance(inv, p);
    if (balance <= 0) continue;
    const b = get(inv.customerId);
    b.invoiced += balance;
    if (isOverdue(inv, p, today)) b.overdue += balance;
  }
  for (const s of db.sales) {
    if (s.invoiceId) continue;
    get(s.customerId).unbilled += s.subtotal + taxAmount(s.subtotal, s.taxRate, db.settings.taxRounding);
  }
  const shipped = buildShippedIndex(db);
  for (const o of db.salesOrders) {
    if (o.cancelled) continue;
    let open = 0;
    for (const l of o.lines) open += Math.max(0, l.quantity - (shipped.get(l.id) ?? 0)) * l.unitPrice;
    if (open > 0) get(o.customerId).backlog += open + taxAmount(open, o.taxRate, db.settings.taxRounding);
  }
  return map;
});

const EMPTY_BALANCE: CustomerBalance = { invoiced: 0, unbilled: 0, overdue: 0, backlog: 0 };

export interface CustomerOverview {
  balance: CustomerBalance;
  /** 与信の使用額（売掛金＋受注残）と残り */
  creditUsed: number;
  creditRemaining: number;
  /** 今期の売上（税抜） */
  fiscalSales: number;
  /** 直近12か月の売上（税抜） */
  yearSales: number;
  lastOrderDate: ISODate | null;
  quotations: { quotation: Quotation; amount: number }[];
  orders: { order: SalesOrder; amount: number; status: ReturnType<typeof salesOrderStatus> }[];
  invoices: { invoice: Invoice; paid: number; balance: number; status: ReturnType<typeof invoiceStatus>; overdue: boolean }[];
}

export const customerOverview = memoByDb((db: Database, customerId: ID, today: ISODate): CustomerOverview => {
  const balance = customerBalances(db, today).get(customerId) ?? EMPTY_BALANCE;
  const customer = db.customers.find((c) => c.id === customerId);
  const creditUsed = balance.invoiced + balance.unbilled + balance.backlog;
  const fyStart = fiscalYearStart(today, db.settings.fiscalYearStartMonth);
  const t = parseDate(today);
  const yearAgo = toISODate(new Date(t.getFullYear() - 1, t.getMonth(), t.getDate() + 1));
  let fiscalSales = 0;
  let yearSales = 0;
  for (const s of db.sales) {
    if (s.customerId !== customerId) continue;
    if (s.salesDate >= fyStart && s.salesDate <= today) fiscalSales += s.subtotal;
    if (s.salesDate >= yearAgo && s.salesDate <= today) yearSales += s.subtotal;
  }
  const orders = db.salesOrders.filter((o) => o.customerId === customerId).sort((a, b) => b.orderDate.localeCompare(a.orderDate) || b.number.localeCompare(a.number));
  const paid = buildPaidIndex(db);
  return {
    balance,
    creditUsed,
    creditRemaining: (customer?.creditLimit ?? 0) - creditUsed,
    fiscalSales,
    yearSales,
    lastOrderDate: orders.find((o) => !o.cancelled)?.orderDate ?? null,
    quotations: db.quotations
      .filter((q) => q.customerId === customerId)
      .sort((a, b) => b.issueDate.localeCompare(a.issueDate) || b.number.localeCompare(a.number))
      .map((q) => ({ quotation: q, amount: calcDocumentTotals(q.lines, q.taxRate, db.settings.taxRounding).subtotal })),
    orders: orders.map((o) => ({ order: o, amount: calcDocumentTotals(o.lines, o.taxRate, db.settings.taxRounding).subtotal, status: salesOrderStatus(db, o) })),
    invoices: db.invoices
      .filter((i) => i.customerId === customerId)
      .sort((a, b) => b.issueDate.localeCompare(a.issueDate) || b.number.localeCompare(a.number))
      .map((i) => {
        const p = paid.get(i.id) ?? 0;
        return { invoice: i, paid: p, balance: invoiceBalance(i, p), status: invoiceStatus(i, p), overdue: isOverdue(i, p, today) };
      }),
  };
});

/* ───────── 仕入先 ───────── */

export interface SupplierStats {
  materialCount: number;
  /** 発注残（未入荷分の金額、税抜） */
  openAmount: number;
  openLines: number;
  /** 今期の仕入（入荷金額、税抜） */
  fiscalPurchases: number;
  lastOrderDate: ISODate | null;
}

export const supplierStats = memoByDb((db: Database, today: ISODate): Map<ID, SupplierStats> => {
  const map = new Map<ID, SupplierStats>();
  const get = (id: ID) => {
    let s = map.get(id);
    if (!s) {
      s = { materialCount: 0, openAmount: 0, openLines: 0, fiscalPurchases: 0, lastOrderDate: null };
      map.set(id, s);
    }
    return s;
  };
  for (const m of db.materials) if (m.active) get(m.supplierId).materialCount += 1;
  const received = buildReceivedIndex(db);
  const poById = new Map(db.purchaseOrders.map((p) => [p.id, p]));
  for (const po of db.purchaseOrders) {
    if (po.state === "cancelled") continue;
    const s = get(po.supplierId);
    if (po.state === "ordered" && (!s.lastOrderDate || po.orderDate > s.lastOrderDate)) s.lastOrderDate = po.orderDate;
    if (po.state !== "ordered") continue;
    for (const l of po.lines) {
      const open = Math.max(0, roundQty(l.quantity - (received.get(l.id) ?? 0)));
      if (open > 0) {
        s.openAmount += lineAmount(open, l.unitPrice);
        s.openLines += 1;
      }
    }
  }
  const fyStart = fiscalYearStart(today, db.settings.fiscalYearStartMonth);
  for (const r of db.receipts) {
    if (r.cancelled || r.date < fyStart || r.date > today) continue;
    const po = poById.get(r.purchaseOrderId);
    if (po) get(po.supplierId).fiscalPurchases += lineAmount(r.quantity, r.unitPrice);
  }
  return map;
});

export function purchaseOrderRows(db: Database, supplierId: ID): { po: PurchaseOrder; amount: number; status: ReturnType<typeof purchaseOrderStatus> }[] {
  return db.purchaseOrders
    .filter((p) => p.supplierId === supplierId)
    .sort((a, b) => b.orderDate.localeCompare(a.orderDate) || b.number.localeCompare(a.number))
    .map((po) => ({ po, amount: po.lines.reduce((s, l) => s + Math.round(l.quantity * l.unitPrice), 0), status: purchaseOrderStatus(db, po) }));
}

/* ───────── 材料・製品の在庫 ───────── */

export interface MaterialStockRow {
  stock: number;
  /** 発注残（発注済み・未入荷） */
  onOrder: number;
  level: MaterialStockLevel;
}

export const materialStockRows = memoByDb((db: Database): Map<ID, MaterialStockRow> => {
  const stock = buildStockIndex(db.inventoryTransactions);
  const received = buildReceivedIndex(db);
  const onOrder = new Map<ID, number>();
  for (const po of db.purchaseOrders) {
    if (po.state !== "ordered") continue;
    for (const l of po.lines) onOrder.set(l.materialId, (onOrder.get(l.materialId) ?? 0) + Math.max(0, l.quantity - (received.get(l.id) ?? 0)));
  }
  return new Map(
    db.materials.map((m) => {
      const qty = roundQty(stock.byItem.get(itemKey("material", m.id)) ?? 0);
      return [m.id, { stock: qty, onOrder: roundQty(onOrder.get(m.id) ?? 0), level: materialStockLevel(qty, m.reorderPoint, m.safetyStock) }];
    }),
  );
});

export interface ProductStockRow {
  stock: number;
  allocated: number;
  /** 出荷可能数（在庫 − 引当） */
  free: number;
  /** 生産中の数（指示済み・作業中で、まだ完成入庫していない数） */
  inProduction: number;
}

export const productStockRows = memoByDb((db: Database): Map<ID, ProductStockRow> => {
  const stock = buildStockIndex(db.inventoryTransactions);
  const allocated = buildAllocationIndex(db);
  const completed = buildCompletedIndex(db);
  const inProduction = new Map<ID, number>();
  for (const o of db.productionOrders) {
    if (o.status === "completed" || o.status === "cancelled") continue;
    inProduction.set(o.productId, (inProduction.get(o.productId) ?? 0) + Math.max(0, o.quantity - (completed.get(o.id) ?? 0)));
  }
  return new Map(
    db.products.map((p) => {
      const qty = roundQty(stock.byItem.get(itemKey("product", p.id)) ?? 0);
      const alloc = roundQty(allocated.get(p.id) ?? 0);
      return [p.id, { stock: qty, allocated: alloc, free: roundQty(qty - alloc), inProduction: roundQty(inProduction.get(p.id) ?? 0) }];
    }),
  );
});

export function locationStock(db: Database, itemType: "material" | "product", itemId: ID) {
  return stockByLocation(db, itemType, itemId)
    .map((s) => ({ ...s, location: db.locations.find((l) => l.id === s.locationId) }))
    .sort((a, b) => (a.location?.code ?? "").localeCompare(b.location?.code ?? ""));
}

/** 製品の受注残（取消でない受注の、出荷が終わっていない明細） */
export function openOrderLinesOfProduct(db: Database, productId: ID): { order: SalesOrder; line: SalesOrderLine; remaining: number }[] {
  const shipped = buildShippedIndex(db);
  const rows: { order: SalesOrder; line: SalesOrderLine; remaining: number }[] = [];
  for (const o of db.salesOrders) {
    if (o.cancelled) continue;
    for (const l of o.lines) {
      if (l.productId !== productId) continue;
      const remaining = roundQty(l.quantity - (shipped.get(l.id) ?? 0));
      if (remaining > 0) rows.push({ order: o, line: l, remaining });
    }
  }
  return rows.sort((a, b) => a.line.confirmedDate.localeCompare(b.line.confirmedDate));
}

/** 製品の売上（今期の数量・金額） */
export function productSales(db: Database, productId: ID, today: ISODate): { quantity: number; amount: number; cost: number } {
  const fyStart = fiscalYearStart(today, db.settings.fiscalYearStartMonth);
  let quantity = 0;
  let amount = 0;
  let cost = 0;
  for (const s of db.sales) {
    if (s.salesDate < fyStart || s.salesDate > today) continue;
    for (const l of s.lines) {
      if (l.productId !== productId) continue;
      quantity += l.quantity;
      amount += l.amount;
      cost += l.unitCost * l.quantity;
    }
  }
  return { quantity: roundQty(quantity), amount, cost };
}

/** 製品の代表ロット数（受注明細の数量の中央値。受注がなければ 100） */
export function typicalLotSize(db: Database, productId: ID): number {
  const qty = db.salesOrders.flatMap((o) => o.lines.filter((l) => l.productId === productId).map((l) => l.quantity)).sort((a, b) => a - b);
  return qty.length > 0 ? qty[Math.floor(qty.length / 2)]! : 100;
}

/* ───────── 社員 ───────── */

export interface EmployeeMonth {
  /** 出勤日数（休日出勤を含む） */
  workDays: number;
  workMinutes: number;
  overtimeMinutes: number;
  paidLeaveDays: number;
  /** 作業実績の工数（分） */
  recordMinutes: number;
}

export const employeeMonth = memoByDb((db: Database, employeeId: ID, today: ISODate): EmployeeMonth => {
  const employee = db.employees.find((e) => e.id === employeeId);
  const from = monthStart(today);
  const result: EmployeeMonth = { workDays: 0, workMinutes: 0, overtimeMinutes: 0, paidLeaveDays: 0, recordMinutes: 0 };
  if (!employee) return result;
  for (const a of db.attendance) {
    if (a.employeeId !== employeeId || a.date < from || a.date > today) continue;
    if (a.kind === "paid_leave") result.paidLeaveDays += 1;
    if (a.kind !== "work" && a.kind !== "holiday_work") continue;
    const s = summarizeAttendance(a, employee);
    result.workDays += 1;
    result.workMinutes += s.workMinutes;
    result.overtimeMinutes += s.overtimeMinutes;
  }
  for (const r of db.workRecords) {
    if (r.employeeId !== employeeId || r.date < from || r.date > today) continue;
    result.recordMinutes += r.workMinutes;
  }
  return result;
});

export function assignedSteps(db: Database, employeeId: ID): { order: ProductionOrder; step: ProcessStep }[] {
  const rows: { order: ProductionOrder; step: ProcessStep }[] = [];
  for (const o of db.productionOrders) {
    if (o.status === "completed" || o.status === "cancelled") continue;
    for (const s of o.steps) if (s.assigneeId === employeeId && s.status !== "completed") rows.push({ order: o, step: s });
  }
  return rows.sort((a, b) => a.step.plannedStart.localeCompare(b.step.plannedStart));
}

export function recentWorkRecords(db: Database, employeeId: ID, limit = 10): WorkRecord[] {
  return db.workRecords
    .filter((r) => r.employeeId === employeeId)
    .sort((a, b) => b.date.localeCompare(a.date) || b.startTime.localeCompare(a.startTime))
    .slice(0, limit);
}

/* ───────── 保管場所 ───────── */

export interface LocationContent {
  itemType: "material" | "product";
  itemId: ID;
  code: string;
  name: string;
  unitId: ID;
  quantity: number;
  /** 在庫金額（材料は単価、製品は標準原価で評価） */
  value: number;
}

/** 保管場所ごとの在庫（数量0の品目は除く） */
export const locationContents = memoByDb((db: Database): Map<ID, LocationContent[]> => {
  const result = new Map<ID, LocationContent[]>();
  const qty = new Map<string, { itemType: "material" | "product"; itemId: ID; locationId: ID; quantity: number }>();
  for (const tx of db.inventoryTransactions) {
    const key = `${tx.locationId}|${tx.itemType}|${tx.itemId}`;
    const cur = qty.get(key) ?? { itemType: tx.itemType, itemId: tx.itemId, locationId: tx.locationId, quantity: 0 };
    cur.quantity += tx.quantity;
    qty.set(key, cur);
  }
  const materials = new Map(db.materials.map((m) => [m.id, m]));
  const products = new Map(db.products.map((p) => [p.id, p]));
  for (const row of qty.values()) {
    const quantity = roundQty(row.quantity);
    if (quantity === 0) continue;
    const item = row.itemType === "material" ? materials.get(row.itemId) : products.get(row.itemId);
    if (!item) continue;
    const price = row.itemType === "material" ? (item as Material).unitPrice : (item as Product).standardCost;
    const list = result.get(row.locationId) ?? [];
    list.push({ itemType: row.itemType, itemId: row.itemId, code: item.code, name: item.name, unitId: item.unitId, quantity, value: Math.round(quantity * price) });
    result.set(row.locationId, list);
  }
  for (const list of result.values()) list.sort((a, b) => a.code.localeCompare(b.code));
  return result;
});
