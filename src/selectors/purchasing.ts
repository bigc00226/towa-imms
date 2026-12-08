import { lineAmount, roundQty } from "@/lib/calculations/money";
import { addDaysISO, daysBetween } from "@/lib/dates";
import type { ID, ISODate } from "@/types/common";
import type { Database } from "@/types/database";
import type { PurchaseOrder, PurchaseOrderLine, PurchaseOrderStatus } from "@/types/transactions";
import { memoByDb } from "./memo";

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

/* ───────── 一覧・入荷画面用の集計 ───────── */

/** 発注の金額（税抜）。明細金額は1円未満切り捨て */
export function purchaseOrderAmount(po: Pick<PurchaseOrder, "lines">): number {
  let total = 0;
  for (const l of po.lines) total += lineAmount(l.quantity, l.unitPrice);
  return total;
}

export interface PurchaseOrderRow {
  po: PurchaseOrder;
  status: PurchaseOrderStatus;
  /** 税抜金額 */
  amount: number;
  /** 発注残の金額（税抜） */
  openAmount: number;
  orderedQtyLines: number;
  /** 全数入荷した明細の数 */
  receivedLines: number;
  /** 入荷が終わっていない明細のいちばん早い納入予定日 */
  nextDue: ISODate | null;
  /** 納入予定日を過ぎて入荷が終わっていない明細がある */
  overdue: boolean;
}

export const purchaseOrderRows = memoByDb((db: Database, today: ISODate): PurchaseOrderRow[] => {
  const received = buildReceivedIndex(db);
  return db.purchaseOrders.map((po) => {
    let openAmount = 0;
    let receivedLines = 0;
    let nextDue: ISODate | null = null;
    let overdue = false;
    for (const l of po.lines) {
      const remaining = roundQty(l.quantity - (received.get(l.id) ?? 0));
      if (remaining <= 0) {
        receivedLines += 1;
        continue;
      }
      if (po.state !== "ordered") continue;
      openAmount += lineAmount(remaining, l.unitPrice);
      if (!nextDue || l.dueDate < nextDue) nextDue = l.dueDate;
      if (l.dueDate < today) overdue = true;
    }
    return {
      po,
      status: purchaseOrderStatus(db, po),
      amount: purchaseOrderAmount(po),
      openAmount,
      orderedQtyLines: po.lines.length,
      receivedLines,
      nextDue: po.state === "draft" ? (po.lines.map((l) => l.dueDate).sort()[0] ?? null) : nextDue,
      overdue,
    };
  });
});

export interface OpenPurchaseLine {
  po: PurchaseOrder;
  line: PurchaseOrderLine;
  received: number;
  remaining: number;
  /** 残りの金額（税抜） */
  remainingAmount: number;
  /** 納入予定日を過ぎた日数（過ぎていなければ 0） */
  overdueDays: number;
}

/** 発注残（発注済みで、まだ入荷していない明細）。納入予定日の早い順 */
export const openPurchaseLines = memoByDb((db: Database, today: ISODate): OpenPurchaseLine[] => {
  const received = buildReceivedIndex(db);
  const rows: OpenPurchaseLine[] = [];
  for (const po of db.purchaseOrders) {
    if (po.state !== "ordered") continue;
    for (const line of po.lines) {
      const got = received.get(line.id) ?? 0;
      const remaining = roundQty(line.quantity - got);
      if (remaining <= 0) continue;
      rows.push({
        po,
        line,
        received: got,
        remaining,
        remainingAmount: lineAmount(remaining, line.unitPrice),
        overdueDays: line.dueDate < today ? daysBetween(line.dueDate, today) : 0,
      });
    }
  }
  return rows.sort((a, b) => a.line.dueDate.localeCompare(b.line.dueDate) || a.po.number.localeCompare(b.po.number));
});

export interface SupplierPerformance {
  /** 直近12か月に入荷を終えた明細の数と、そのうち納入予定日までに入荷を終えた数 */
  completedLines: number;
  onTimeLines: number;
  /** 直近12か月の、発注日から入荷完了までの平均日数 */
  averageLeadDays: number | null;
  /** 納入予定日を過ぎた発注残の明細数 */
  overdueLines: number;
}

/** 仕入先ごとの納期の守り具合（直近12か月） */
export const supplierPerformance = memoByDb((db: Database, today: ISODate): Map<ID, SupplierPerformance> => {
  const map = new Map<ID, SupplierPerformance>();
  const get = (id: ID) => {
    let p = map.get(id);
    if (!p) {
      p = { completedLines: 0, onTimeLines: 0, averageLeadDays: null, overdueLines: 0 };
      map.set(id, p);
    }
    return p;
  };
  const yearAgo = addDaysISO(today, -365);
  // 明細ごとの最後の入荷日と入荷済数
  const lastReceipt = new Map<ID, { date: ISODate; qty: number }>();
  for (const r of db.receipts) {
    if (r.cancelled) continue;
    const cur = lastReceipt.get(r.purchaseOrderLineId);
    lastReceipt.set(r.purchaseOrderLineId, { date: !cur || r.date > cur.date ? r.date : cur.date, qty: roundQty((cur?.qty ?? 0) + r.quantity) });
  }
  const leadDays = new Map<ID, number[]>();
  for (const po of db.purchaseOrders) {
    if (po.state !== "ordered") continue;
    const p = get(po.supplierId);
    for (const l of po.lines) {
      const got = lastReceipt.get(l.id);
      if (got && got.qty >= l.quantity - 1e-9) {
        if (got.date < yearAgo || got.date > today) continue;
        p.completedLines += 1;
        if (got.date <= l.dueDate) p.onTimeLines += 1;
        const list = leadDays.get(po.supplierId) ?? [];
        list.push(daysBetween(po.orderDate, got.date));
        leadDays.set(po.supplierId, list);
      } else if (l.dueDate < today) {
        p.overdueLines += 1;
      }
    }
  }
  for (const [id, list] of leadDays) get(id).averageLeadDays = list.reduce((s, d) => s + d, 0) / list.length;
  return map;
});
