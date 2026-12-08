import { lineAmount, roundQty, taxAmount } from "@/lib/calculations/money";
import type { ID, ISODate } from "@/types/common";
import type { Database } from "@/types/database";
import type { Sale, SalesOrder, SalesOrderLine, Shipment } from "@/types/transactions";
import { buildStockIndex, itemKey, locationKey } from "./inventory";
import { memoByDb } from "./memo";
import { buildShippedIndex } from "./sales";

/**
 * 出荷・売上の画面で使う集計。
 */

/** 受注明細ごとの出荷予定数（まだ出荷していない出荷伝票の合計） */
const plannedIndex = memoByDb((db: Database): Map<ID, number> => {
  const map = new Map<ID, number>();
  for (const s of db.shipments) {
    if (s.state !== "planned") continue;
    for (const l of s.lines) map.set(l.salesOrderLineId, roundQty((map.get(l.salesOrderLineId) ?? 0) + l.quantity));
  }
  return map;
});

/* ───────── 出荷 ───────── */

export interface ShipmentRow {
  shipment: Shipment;
  orderNumber: string;
  customerName: string;
  /** 明細の品名（先頭と件数） */
  itemSummary: string;
  quantity: number;
  /** 税抜金額（受注単価 × 出荷数） */
  amount: number;
  /** 出荷予定日を過ぎて出荷していない */
  delayed: boolean;
  /** 出荷元の在庫で出荷できる（出荷予定のときだけ意味がある） */
  stockReady: boolean;
  saleNumber: string | null;
  /** 出荷済みで売上をまだ確定していない */
  unconfirmed: boolean;
  locationName: string;
}

export const shipmentRows = memoByDb((db: Database, today: ISODate): ShipmentRow[] => {
  const orders = new Map(db.salesOrders.map((o) => [o.id, o]));
  const customers = new Map(db.customers.map((c) => [c.id, c.shortName || c.name]));
  const locations = new Map(db.locations.map((l) => [l.id, l.name]));
  const sales = new Map(db.sales.map((s) => [s.id, s.number]));
  const stock = buildStockIndex(db.inventoryTransactions);
  return db.shipments.map((s) => {
    const order = orders.get(s.salesOrderId);
    const lineOf = (id: ID) => order?.lines.find((l) => l.id === id);
    const amount = s.lines.reduce((sum, l) => sum + lineAmount(l.quantity, lineOf(l.salesOrderLineId)?.unitPrice ?? 0), 0);
    const names = s.lines.map((l) => lineOf(l.salesOrderLineId)?.itemName ?? "");
    // 出荷元の在庫が製品ごとの出荷数に足りるか（引当の内訳までは見ない目安）
    const need = new Map<ID, number>();
    for (const l of s.lines) need.set(l.productId, (need.get(l.productId) ?? 0) + l.quantity);
    const stockReady = [...need].every(([productId, qty]) => (stock.byLocation.get(locationKey("product", productId, s.locationId)) ?? 0) >= qty - 1e-9);
    return {
      shipment: s,
      orderNumber: order?.number ?? "",
      customerName: customers.get(s.customerId) ?? "",
      itemSummary: names.length > 1 ? `${names[0]} ほか${names.length - 1}件` : (names[0] ?? ""),
      quantity: roundQty(s.lines.reduce((sum, l) => sum + l.quantity, 0)),
      amount,
      delayed: s.state === "planned" && s.plannedDate < today,
      stockReady,
      saleNumber: s.saleId ? (sales.get(s.saleId) ?? null) : null,
      unconfirmed: s.state === "shipped" && !s.saleId,
      locationName: locations.get(s.locationId) ?? "",
    };
  });
});

/** 出荷の画面で受注明細ごとに見せる数 */
export interface ShippableLine {
  line: SalesOrderLine;
  unit: string;
  allowDecimal: boolean;
  shipped: number;
  /** ほかの出荷予定の数（編集中の出荷は除く） */
  planned: number;
  /** 出荷できる残り（受注数 − 出荷済 − ほかの出荷予定） */
  remaining: number;
  allocated: number;
  /** 出荷可能在庫（在庫 − 引当） */
  free: number;
  /** 保管場所ごとの在庫 */
  stockAt: (locationId: ID) => number;
}

export function shippableLines(db: Database, order: SalesOrder, excludeShipmentId?: ID): ShippableLine[] {
  const shipped = buildShippedIndex(db);
  const stock = buildStockIndex(db.inventoryTransactions);
  const allocatedByProduct = new Map<ID, number>();
  for (const o of db.salesOrders) {
    if (o.cancelled) continue;
    for (const l of o.lines) allocatedByProduct.set(l.productId, (allocatedByProduct.get(l.productId) ?? 0) + l.allocatedQty);
  }
  const units = new Map(db.units.map((u) => [u.id, u]));
  return order.lines.map((line) => {
    let planned = 0;
    for (const s of db.shipments) {
      if (s.state !== "planned" || s.id === excludeShipmentId) continue;
      for (const l of s.lines) if (l.salesOrderLineId === line.id) planned += l.quantity;
    }
    const done = shipped.get(line.id) ?? 0;
    const product = db.products.find((p) => p.id === line.productId);
    const unit = units.get(product?.unitId ?? "");
    const total = stock.byItem.get(itemKey("product", line.productId)) ?? 0;
    return {
      line,
      unit: unit?.name ?? "",
      allowDecimal: unit?.allowDecimal ?? false,
      shipped: roundQty(done),
      planned: roundQty(planned),
      remaining: Math.max(0, roundQty(line.quantity - done - planned)),
      allocated: line.allocatedQty,
      free: roundQty(total - (allocatedByProduct.get(line.productId) ?? 0)),
      stockAt: (locationId: ID) => roundQty(stock.byLocation.get(locationKey("product", line.productId, locationId)) ?? 0),
    };
  });
}

export interface ShipWaitingRow {
  order: SalesOrder;
  line: SalesOrderLine;
  customerName: string;
  unit: string;
  /** 出荷予定にまだしていない残り */
  remaining: number;
  allocated: number;
  /** 引当済みで出荷予定にしていない数（すぐ出荷できる） */
  ready: number;
  delayed: boolean;
}

/** 出荷予定をまだ作っていない受注明細（出荷待ち） */
export const shipWaitingRows = memoByDb((db: Database, today: ISODate): ShipWaitingRow[] => {
  const shipped = buildShippedIndex(db);
  const planned = plannedIndex(db);
  const customers = new Map(db.customers.map((c) => [c.id, c.shortName || c.name]));
  const units = new Map(db.units.map((u) => [u.id, u.name]));
  const rows: ShipWaitingRow[] = [];
  for (const order of db.salesOrders) {
    if (order.cancelled) continue;
    for (const line of order.lines) {
      const remaining = roundQty(line.quantity - (shipped.get(line.id) ?? 0) - (planned.get(line.id) ?? 0));
      if (remaining <= 0) continue;
      const product = db.products.find((p) => p.id === line.productId);
      rows.push({
        order,
        line,
        customerName: customers.get(order.customerId) ?? "",
        unit: units.get(product?.unitId ?? "") ?? "",
        remaining,
        allocated: line.allocatedQty,
        ready: Math.max(0, Math.min(remaining, roundQty(line.allocatedQty - (planned.get(line.id) ?? 0)))),
        delayed: line.confirmedDate < today,
      });
    }
  }
  return rows;
});

/** 出荷予定を作れる受注（取消でなく、出荷予定にしていない残りがある） */
export function shippableOrders(db: Database, keepOrderId?: ID): SalesOrder[] {
  const shipped = buildShippedIndex(db);
  const planned = plannedIndex(db);
  return db.salesOrders.filter(
    (o) => o.id === keepOrderId || (!o.cancelled && o.lines.some((l) => l.quantity - (shipped.get(l.id) ?? 0) - (planned.get(l.id) ?? 0) > 1e-9)),
  );
}

/* ───────── 売上 ───────── */

export interface SaleRow {
  sale: Sale;
  customerName: string;
  orderNumber: string;
  shipmentNumber: string;
  itemSummary: string;
  tax: number;
  total: number;
  cost: number;
  grossProfit: number;
  invoiceNumber: string | null;
  salesRepId: ID | null;
}

export function saleCost(sale: Pick<Sale, "lines">): number {
  return sale.lines.reduce((s, l) => s + lineAmount(l.quantity, l.unitCost), 0);
}

export const saleRows = memoByDb((db: Database): SaleRow[] => {
  const customers = new Map(db.customers.map((c) => [c.id, c.shortName || c.name]));
  const orders = new Map(db.salesOrders.map((o) => [o.id, o]));
  const shipments = new Map(db.shipments.map((s) => [s.id, s.number]));
  const invoices = new Map(db.invoices.map((i) => [i.id, i.number]));
  return db.sales.map((sale) => {
    const tax = taxAmount(sale.subtotal, sale.taxRate, db.settings.taxRounding);
    const cost = saleCost(sale);
    const names = sale.lines.map((l) => l.itemName);
    const order = orders.get(sale.salesOrderId);
    return {
      sale,
      customerName: customers.get(sale.customerId) ?? "",
      orderNumber: order?.number ?? "",
      shipmentNumber: shipments.get(sale.shipmentId) ?? "",
      itemSummary: names.length > 1 ? `${names[0]} ほか${names.length - 1}件` : (names[0] ?? ""),
      tax,
      total: sale.subtotal + tax,
      cost,
      grossProfit: sale.subtotal - cost,
      invoiceNumber: sale.invoiceId ? (invoices.get(sale.invoiceId) ?? null) : null,
      salesRepId: order?.salesRepId ?? null,
    };
  });
});

/* ───────── 売上分析 ───────── */

export type SalesGroup = "customer" | "product" | "category" | "rep" | "month";

export interface SalesAnalysisRow {
  key: string;
  name: string;
  sub: string;
  href: string | null;
  quantity: number;
  amount: number;
  cost: number;
  grossProfit: number;
  /** 売上件数（売上伝票の数。製品別は明細の数） */
  count: number;
}

export const salesAnalysis = memoByDb((db: Database, from: ISODate, to: ISODate, group: SalesGroup): SalesAnalysisRow[] => {
  const customers = new Map(db.customers.map((c) => [c.id, c]));
  const products = new Map(db.products.map((p) => [p.id, p]));
  const employees = new Map(db.employees.map((e) => [e.id, e]));
  const orders = new Map(db.salesOrders.map((o) => [o.id, o]));
  const map = new Map<string, SalesAnalysisRow>();
  const add = (key: string, init: () => Omit<SalesAnalysisRow, "quantity" | "amount" | "cost" | "grossProfit" | "count">, qty: number, amount: number, cost: number, count: number) => {
    const cur = map.get(key) ?? { ...init(), quantity: 0, amount: 0, cost: 0, grossProfit: 0, count: 0 };
    cur.quantity = roundQty(cur.quantity + qty);
    cur.amount += amount;
    cur.cost += cost;
    cur.grossProfit = cur.amount - cur.cost;
    cur.count += count;
    map.set(key, cur);
  };
  for (const sale of db.sales) {
    if (sale.salesDate < from || sale.salesDate > to) continue;
    if (group === "product" || group === "category") {
      for (const l of sale.lines) {
        const p = products.get(l.productId);
        const cost = lineAmount(l.quantity, l.unitCost);
        if (group === "product") {
          add(l.productId, () => ({ key: l.productId, name: p?.name ?? l.itemName, sub: p?.code ?? "", href: p ? `/masters/products/${p.id}` : null }), l.quantity, l.amount, cost, 1);
        } else {
          const category = p?.category || "未分類";
          add(category, () => ({ key: category, name: category, sub: "", href: null }), l.quantity, l.amount, cost, 1);
        }
      }
      continue;
    }
    const qty = sale.lines.reduce((s, l) => s + l.quantity, 0);
    const cost = saleCost(sale);
    if (group === "customer") {
      const c = customers.get(sale.customerId);
      add(sale.customerId, () => ({ key: sale.customerId, name: c?.name ?? "不明な顧客", sub: c?.code ?? "", href: c ? `/masters/customers/${c.id}` : null }), qty, sale.subtotal, cost, 1);
    } else if (group === "rep") {
      const repId = orders.get(sale.salesOrderId)?.salesRepId ?? null;
      const e = repId ? employees.get(repId) : undefined;
      const key = repId ?? "none";
      add(key, () => ({ key, name: e?.name ?? "担当者なし", sub: e?.code ?? "", href: e ? `/masters/employees/${e.id}` : null }), qty, sale.subtotal, cost, 1);
    } else {
      const month = sale.salesDate.slice(0, 7);
      add(month, () => ({ key: month, name: `${Number(month.slice(0, 4))}年${Number(month.slice(5, 7))}月`, sub: "", href: null }), qty, sale.subtotal, cost, 1);
    }
  }
  const rows = [...map.values()];
  return group === "month" ? rows.sort((a, b) => a.key.localeCompare(b.key)) : rows.sort((a, b) => b.amount - a.amount);
});

/** 月ごとの売上と粗利（直近 n か月。売上がない月も 0 で出す） */
export const monthlySales = memoByDb((db: Database, endMonth: string, months: number): { month: string; amount: number; grossProfit: number }[] => {
  const keys: string[] = [];
  let [y, m] = endMonth.split("-").map(Number) as [number, number];
  for (let i = 0; i < months; i++) {
    keys.unshift(`${y}-${String(m).padStart(2, "0")}`);
    m -= 1;
    if (m === 0) {
      m = 12;
      y -= 1;
    }
  }
  const map = new Map(keys.map((k) => [k, { month: k, amount: 0, grossProfit: 0 }]));
  for (const sale of db.sales) {
    const row = map.get(sale.salesDate.slice(0, 7));
    if (!row) continue;
    row.amount += sale.subtotal;
    row.grossProfit += sale.subtotal - saleCost(sale);
  }
  return [...map.values()];
});
