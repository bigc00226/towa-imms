import { roundQty } from "@/lib/calculations/money";
import type { ID } from "@/types/common";
import type { Database } from "@/types/database";
import type { PurchaseOrder, PurchaseOrderStatus } from "@/types/transactions";

/** 発注明細ごとの入荷済数（取消していない入荷の合計） */
export function receivedQtyOfLine(db: Pick<Database, "receipts">, lineId: ID): number {
  let total = 0;
  for (const r of db.receipts) if (!r.cancelled && r.purchaseOrderLineId === lineId) total += r.quantity;
  return roundQty(total);
}

export function buildReceivedIndex(db: Pick<Database, "receipts">): Map<ID, number> {
  const map = new Map<ID, number>();
  for (const r of db.receipts) {
    if (r.cancelled) continue;
    map.set(r.purchaseOrderLineId, roundQty((map.get(r.purchaseOrderLineId) ?? 0) + r.quantity));
  }
  return map;
}

/** 発注のステータス（入荷済数から求める） */
export function purchaseOrderStatus(db: Pick<Database, "receipts">, po: PurchaseOrder): PurchaseOrderStatus {
  if (po.state === "cancelled") return "cancelled";
  if (po.state === "draft") return "draft";
  const received = po.lines.map((l) => ({ ordered: l.quantity, received: receivedQtyOfLine(db, l.id) }));
  if (received.every((r) => r.received >= r.ordered)) return "received";
  if (received.some((r) => r.received > 0)) return "partially_received";
  return "ordered";
}

/** 材料ごとの発注残（発注済みでまだ入荷していない数） */
export function openPurchaseQtyOf(db: Pick<Database, "purchaseOrders" | "receipts">, materialId: ID): number {
  let total = 0;
  for (const po of db.purchaseOrders) {
    if (po.state !== "ordered") continue;
    for (const l of po.lines) {
      if (l.materialId !== materialId) continue;
      total += Math.max(0, l.quantity - receivedQtyOfLine(db, l.id));
    }
  }
  return roundQty(total);
}
