import { calcDocumentTotals, type DocumentTotals } from "@/lib/calculations/documents";
import { lineAmount, roundQty, taxAmount } from "@/lib/calculations/money";
import type { ID, ISODate } from "@/types/common";
import type { Database, RoundingMode } from "@/types/database";
import type { SalesOrder, SalesOrderLine, SalesOrderStatus } from "@/types/transactions";
import { memoByDb } from "./memo";
import { openProductionQtyForLine } from "./production";

/** 受注明細ごとの出荷済数（出荷済みの出荷伝票の合計） */
export function shippedQtyOfLine(db: Pick<Database, "shipments">, lineId: ID): number {
  let total = 0;
  for (const s of db.shipments) {
    if (s.state !== "shipped") continue;
    for (const l of s.lines) if (l.salesOrderLineId === lineId) total += l.quantity;
  }
  return roundQty(total);
}

/** 受注明細ごとの出荷予定数（まだ出荷していない出荷伝票の合計） */
export function plannedShipQtyOfLine(db: Pick<Database, "shipments">, lineId: ID, excludeShipmentId?: ID): number {
  let total = 0;
  for (const s of db.shipments) {
    if (s.state !== "planned" || s.id === excludeShipmentId) continue;
    for (const l of s.lines) if (l.salesOrderLineId === lineId) total += l.quantity;
  }
  return roundQty(total);
}

/** 受注明細ごとの売上計上数 */
export function soldQtyOfLine(db: Pick<Database, "sales">, lineId: ID): number {
  let total = 0;
  for (const sale of db.sales) for (const l of sale.lines) if (l.salesOrderLineId === lineId) total += l.quantity;
  return roundQty(total);
}

export interface LineFulfillment {
  quantity: number;
  shippedQty: number;
  allocatedQty: number;
  /** 生産中（未完成）の数 */
  inProductionQty: number;
  soldQty: number;
  /** まだ在庫引当も生産手配もしていない数 */
  unarrangedQty: number;
  /** 出荷残（受注数 − 出荷済数） */
  remainingQty: number;
}

export function lineFulfillment(
  db: Pick<Database, "shipments" | "sales" | "productionOrders" | "inventoryTransactions">,
  line: SalesOrderLine,
): LineFulfillment {
  const shippedQty = shippedQtyOfLine(db, line.id);
  const inProductionQty = openProductionQtyForLine(db, line.id);
  const soldQty = soldQtyOfLine(db, line.id);
  const remainingQty = roundQty(line.quantity - shippedQty);
  const unarrangedQty = Math.max(0, roundQty(remainingQty - line.allocatedQty - inProductionQty));
  return { quantity: line.quantity, shippedQty, allocatedQty: line.allocatedQty, inProductionQty, soldQty, unarrangedQty, remainingQty };
}

/** 受注のステータスを明細の状態から求める */
export function salesOrderStatus(
  db: Pick<Database, "shipments" | "sales" | "productionOrders" | "inventoryTransactions">,
  order: SalesOrder,
): SalesOrderStatus {
  if (order.cancelled) return "cancelled";
  const lines = order.lines.map((l) => lineFulfillment(db, l));
  if (lines.length === 0) return "confirmed";

  const allShipped = lines.every((l) => l.shippedQty >= l.quantity);
  if (allShipped) return lines.every((l) => l.soldQty >= l.quantity) ? "completed" : "shipped";
  if (lines.some((l) => l.shippedQty > 0)) return "partially_shipped";
  if (lines.every((l) => l.allocatedQty + l.shippedQty >= l.quantity)) return "ready";

  const productions = db.productionOrders.filter((p) => p.salesOrderId === order.id && p.status !== "cancelled");
  if (productions.some((p) => p.status === "in_progress")) return "in_production";
  if (productions.length > 0 || lines.some((l) => l.allocatedQty > 0)) return "arranging";
  return "confirmed";
}

/** 受注の確定納期のうち、まだ出荷が終わっていない明細のいちばん早いもの */
export function nextDueDateOf(db: Pick<Database, "shipments">, order: SalesOrder): string | null {
  const open = order.lines.filter((l) => shippedQtyOfLine(db, l.id) < l.quantity).map((l) => l.confirmedDate);
  if (open.length === 0) return null;
  return open.sort()[0] ?? null;
}

/** 受注明細ごとの出荷済数（一覧・集計用にまとめて求める） */
export function buildShippedIndex(db: Pick<Database, "shipments">): Map<ID, number> {
  const map = new Map<ID, number>();
  for (const s of db.shipments) {
    if (s.state !== "shipped") continue;
    for (const l of s.lines) map.set(l.salesOrderLineId, roundQty((map.get(l.salesOrderLineId) ?? 0) + l.quantity));
  }
  return map;
}

/** 受注明細のうち、確定納期を過ぎても出荷が終わっていないもの */
export function isLineDelayed(line: SalesOrderLine, shippedQty: number, today: string): boolean {
  return line.confirmedDate < today && shippedQty < line.quantity;
}

/* ───────── 一覧・入力画面用の集計 ───────── */

/** 見積ごとの金額（税抜・原価・粗利・税込） */
export const quotationTotals = memoByDb((db: Database): Map<ID, DocumentTotals> => {
  return new Map(db.quotations.map((q) => [q.id, calcDocumentTotals(q.lines, q.taxRate, db.settings.taxRounding)]));
});

export interface SalesOrderRow {
  order: SalesOrder;
  status: SalesOrderStatus;
  totals: DocumentTotals;
  /** 受注数の合計と出荷済数の合計（進み具合の表示用） */
  orderedQty: number;
  shippedQty: number;
  /** 未出荷分の金額（税抜。取消は 0） */
  openAmount: number;
  /** 出荷が終わっていない明細のいちばん早い確定納期 */
  nextDue: ISODate | null;
  /** 確定納期を過ぎて出荷が終わっていない明細がある */
  delayed: boolean;
}

/** 受注一覧の行（ステータス・金額・納期をまとめて求める） */
export const salesOrderRows = memoByDb((db: Database, today: ISODate): SalesOrderRow[] => {
  const shipped = buildShippedIndex(db);
  return db.salesOrders.map((order) => {
    let orderedQty = 0;
    let shippedQty = 0;
    let openAmount = 0;
    let nextDue: ISODate | null = null;
    let delayed = false;
    for (const l of order.lines) {
      const s = shipped.get(l.id) ?? 0;
      orderedQty += l.quantity;
      shippedQty += Math.min(s, l.quantity);
      if (!order.cancelled && s < l.quantity) {
        openAmount += lineAmount(l.quantity - s, l.unitPrice);
        if (!nextDue || l.confirmedDate < nextDue) nextDue = l.confirmedDate;
        if (l.confirmedDate < today) delayed = true;
      }
    }
    return {
      order,
      status: salesOrderStatus(db, order),
      totals: calcDocumentTotals(order.lines, order.taxRate, db.settings.taxRounding),
      orderedQty: roundQty(orderedQty),
      shippedQty: roundQty(shippedQty),
      openAmount,
      nextDue,
      delayed,
    };
  });
});

export interface LastPrice {
  unitPrice: number;
  orderDate: ISODate;
  orderNumber: string;
}

/** 顧客×製品ごとの直近の受注単価（入力画面で「前回単価」として出す） */
export const lastOrderPrices = memoByDb((db: Database): Map<string, LastPrice> => {
  const map = new Map<string, LastPrice>();
  for (const o of db.salesOrders) {
    if (o.cancelled) continue;
    for (const l of o.lines) {
      const key = `${o.customerId}:${l.productId}`;
      const cur = map.get(key);
      if (!cur || o.orderDate > cur.orderDate || (o.orderDate === cur.orderDate && o.number > cur.orderNumber)) {
        map.set(key, { unitPrice: l.unitPrice, orderDate: o.orderDate, orderNumber: o.number });
      }
    }
  }
  return map;
});

/** 受注のうち、まだ出荷していない分の金額（税込）。与信の使用額に入る */
export function backlogAmount(lines: readonly { quantity: number; unitPrice: number; shippedQty: number }[], taxRate: number, rounding: RoundingMode): number {
  let open = 0;
  for (const l of lines) open += Math.max(0, l.quantity - l.shippedQty) * l.unitPrice;
  return open > 0 ? open + taxAmount(open, taxRate, rounding) : 0;
}
