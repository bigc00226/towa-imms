import { roundQty } from "@/lib/calculations/money";
import type { ID } from "@/types/common";
import type { Database } from "@/types/database";
import type { SalesOrder, SalesOrderLine, SalesOrderStatus } from "@/types/transactions";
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
