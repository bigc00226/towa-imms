import { roundQty } from "@/lib/calculations/money";
import type { ID } from "@/types/common";
import type { Database } from "@/types/database";
import type { InventoryTransaction, ItemType } from "@/types/transactions";

/**
 * 在庫数は入出庫台帳の合計で求める（保存しない）。
 * 引当数は受注明細の引当数の合計で求める。
 */

export function itemKey(itemType: ItemType, itemId: ID): string {
  return `${itemType}:${itemId}`;
}

export function locationKey(itemType: ItemType, itemId: ID, locationId: ID): string {
  return `${itemType}:${itemId}:${locationId}`;
}

export interface StockIndex {
  /** 品目ごとの在庫数 */
  byItem: Map<string, number>;
  /** 品目×保管場所ごとの在庫数 */
  byLocation: Map<string, number>;
}

export function buildStockIndex(transactions: readonly InventoryTransaction[]): StockIndex {
  const byItem = new Map<string, number>();
  const byLocation = new Map<string, number>();
  for (const tx of transactions) {
    const ik = itemKey(tx.itemType, tx.itemId);
    const lk = locationKey(tx.itemType, tx.itemId, tx.locationId);
    byItem.set(ik, roundQty((byItem.get(ik) ?? 0) + tx.quantity));
    byLocation.set(lk, roundQty((byLocation.get(lk) ?? 0) + tx.quantity));
  }
  return { byItem, byLocation };
}

/** 品目の在庫数（保管場所を指定すればその場所だけ） */
export function stockOf(db: Pick<Database, "inventoryTransactions">, itemType: ItemType, itemId: ID, locationId?: ID): number {
  let total = 0;
  for (const tx of db.inventoryTransactions) {
    if (tx.itemType !== itemType || tx.itemId !== itemId) continue;
    if (locationId && tx.locationId !== locationId) continue;
    total += tx.quantity;
  }
  return roundQty(total);
}

/** 品目の保管場所ごとの在庫（数量0の場所は除く） */
export function stockByLocation(
  db: Pick<Database, "inventoryTransactions">,
  itemType: ItemType,
  itemId: ID,
): { locationId: ID; quantity: number }[] {
  const map = new Map<ID, number>();
  for (const tx of db.inventoryTransactions) {
    if (tx.itemType !== itemType || tx.itemId !== itemId) continue;
    map.set(tx.locationId, (map.get(tx.locationId) ?? 0) + tx.quantity);
  }
  return [...map.entries()]
    .map(([locationId, quantity]) => ({ locationId, quantity: roundQty(quantity) }))
    .filter((s) => s.quantity !== 0);
}

/** 製品の引当数量（取消でない受注明細の引当数の合計） */
export function allocatedOf(db: Pick<Database, "salesOrders">, productId: ID): number {
  let total = 0;
  for (const order of db.salesOrders) {
    if (order.cancelled) continue;
    for (const line of order.lines) if (line.productId === productId) total += line.allocatedQty;
  }
  return roundQty(total);
}

export function buildAllocationIndex(db: Pick<Database, "salesOrders">): Map<ID, number> {
  const map = new Map<ID, number>();
  for (const order of db.salesOrders) {
    if (order.cancelled) continue;
    for (const line of order.lines) {
      if (line.allocatedQty) map.set(line.productId, (map.get(line.productId) ?? 0) + line.allocatedQty);
    }
  }
  return map;
}

/** 製品の出荷可能数量 = 在庫数 − 引当数量 */
export function freeStockOf(db: Pick<Database, "inventoryTransactions" | "salesOrders">, productId: ID): number {
  return roundQty(stockOf(db, "product", productId) - allocatedOf(db, productId));
}

/** 材料の在庫状態 */
export type MaterialStockLevel = "ok" | "reorder" | "shortage";

export function materialStockLevel(stock: number, reorderPoint: number, safetyStock: number): MaterialStockLevel {
  if (stock < safetyStock) return "shortage";
  if (stock <= reorderPoint) return "reorder";
  return "ok";
}
