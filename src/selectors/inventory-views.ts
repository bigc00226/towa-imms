import { roundQty } from "@/lib/calculations/money";
import type { ID, ISODate, ISODateTime } from "@/types/common";
import type { Database } from "@/types/database";
import type { Material, Product } from "@/types/masters";
import type { InventoryRefType, InventoryTransaction, ItemType, Stocktake } from "@/types/transactions";
import { buildAllocationIndex, buildStockIndex, itemKey, locationKey, materialStockLevel, type MaterialStockLevel } from "./inventory";
import { memoByDb } from "./memo";
import { buildCompletedIndex } from "./production";
import { buildReceivedIndex } from "./purchasing";
import { buildShippedIndex } from "./sales";

/**
 * 在庫の画面（材料在庫・製品在庫・入出庫履歴・棚卸）で使う集計。
 * 在庫数は入出庫台帳の合計で求める（selectors/inventory.ts）。
 */

export interface LocationQty {
  locationId: ID;
  quantity: number;
}

/** 品目ごとの保管場所別の在庫（数量0の場所は除く）と、最後に動いた日時 */
const locationIndex = memoByDb((db: Database) => {
  const byItem = new Map<string, Map<ID, number>>();
  const lastMoved = new Map<string, ISODateTime>();
  for (const tx of db.inventoryTransactions) {
    const key = itemKey(tx.itemType, tx.itemId);
    const map = byItem.get(key) ?? new Map<ID, number>();
    map.set(tx.locationId, (map.get(tx.locationId) ?? 0) + tx.quantity);
    byItem.set(key, map);
    const last = lastMoved.get(key);
    if (!last || tx.datetime > last) lastMoved.set(key, tx.datetime);
  }
  const code = new Map(db.locations.map((l) => [l.id, l.code]));
  const locations = new Map<string, LocationQty[]>();
  for (const [key, map] of byItem) {
    locations.set(
      key,
      [...map.entries()]
        .map(([locationId, quantity]) => ({ locationId, quantity: roundQty(quantity) }))
        .filter((l) => l.quantity !== 0)
        .sort((a, b) => (code.get(a.locationId) ?? "").localeCompare(code.get(b.locationId) ?? "")),
    );
  }
  return { locations, lastMoved };
});

/* ───────── 材料在庫 ───────── */

export interface MaterialInventoryRow {
  material: Material;
  unit: string;
  allowDecimal: boolean;
  stock: number;
  /** 発注残（発注済みでまだ入荷していない数） */
  onOrder: number;
  /** 使用予定（材料をまだ出庫していない生産指示の所要量） */
  required: number;
  /** 見込み在庫 = 在庫 + 発注残 − 使用予定 */
  projected: number;
  level: MaterialStockLevel;
  /** 発注が必要（見込み在庫が発注点以下） */
  needsOrder: boolean;
  /** 発注の目安（標準発注量と、発注点まで戻す数の大きいほう） */
  suggestedQty: number;
  /** 在庫金額（在庫 × 単価） */
  value: number;
  locations: LocationQty[];
  supplierName: string;
  /** いちばん早い入荷予定日（発注残があるとき） */
  nextReceipt: ISODate | null;
  lastMovedAt: ISODateTime | null;
}

/** 材料ごとの使用予定（指示済み・作業中・計画の生産指示で、材料をまだ出庫していないもの） */
export const materialUsePlan = memoByDb((db: Database): Map<ID, number> => {
  const issued = new Set<ID>();
  for (const tx of db.inventoryTransactions) if (tx.type === "consumption" && tx.refType === "production" && tx.refId) issued.add(tx.refId);
  const map = new Map<ID, number>();
  for (const order of db.productionOrders) {
    if (order.status === "completed" || order.status === "cancelled" || issued.has(order.id)) continue;
    const product = db.products.find((p) => p.id === order.productId);
    for (const b of product?.bom ?? []) map.set(b.materialId, roundQty((map.get(b.materialId) ?? 0) + b.quantityPerUnit * order.quantity));
  }
  return map;
});

export const materialInventoryRows = memoByDb((db: Database): MaterialInventoryRow[] => {
  const stock = buildStockIndex(db.inventoryTransactions);
  const received = buildReceivedIndex(db);
  const required = materialUsePlan(db);
  const { locations, lastMoved } = locationIndex(db);
  const onOrder = new Map<ID, number>();
  const nextReceipt = new Map<ID, ISODate>();
  for (const po of db.purchaseOrders) {
    if (po.state !== "ordered") continue;
    for (const l of po.lines) {
      const open = l.quantity - (received.get(l.id) ?? 0);
      if (open <= 0) continue;
      onOrder.set(l.materialId, (onOrder.get(l.materialId) ?? 0) + open);
      const cur = nextReceipt.get(l.materialId);
      if (!cur || l.dueDate < cur) nextReceipt.set(l.materialId, l.dueDate);
    }
  }
  const units = new Map(db.units.map((u) => [u.id, u]));
  const suppliers = new Map(db.suppliers.map((s) => [s.id, s.shortName || s.name]));
  return db.materials.map((m) => {
    const key = itemKey("material", m.id);
    const qty = roundQty(stock.byItem.get(key) ?? 0);
    const incoming = roundQty(onOrder.get(m.id) ?? 0);
    const req = roundQty(required.get(m.id) ?? 0);
    const projected = roundQty(qty + incoming - req);
    const unit = units.get(m.unitId);
    const needsOrder = m.active && projected <= m.reorderPoint;
    let suggested = needsOrder ? Math.max(m.reorderQty, m.reorderPoint - projected) : 0;
    suggested = unit?.allowDecimal ? roundQty(suggested) : Math.ceil(suggested);
    return {
      material: m,
      unit: unit?.name ?? "",
      allowDecimal: unit?.allowDecimal ?? false,
      stock: qty,
      onOrder: incoming,
      required: req,
      projected,
      level: materialStockLevel(qty, m.reorderPoint, m.safetyStock),
      needsOrder,
      suggestedQty: suggested,
      value: Math.round(qty * m.unitPrice),
      locations: locations.get(key) ?? [],
      supplierName: suppliers.get(m.supplierId) ?? "",
      nextReceipt: nextReceipt.get(m.id) ?? null,
      lastMovedAt: lastMoved.get(key) ?? null,
    };
  });
});

/* ───────── 製品在庫 ───────── */

export type ProductStockState = "short" | "below_safety" | "ok" | "none";

export interface ProductInventoryRow {
  product: Product;
  unit: string;
  allowDecimal: boolean;
  stock: number;
  allocated: number;
  /** 出荷可能（在庫 − 引当） */
  free: number;
  /** 生産中（指示済み・作業中で、まだ完成入庫していない数） */
  inProduction: number;
  /** 受注残（出荷が終わっていない数） */
  backlog: number;
  /** 受注残のうち、在庫でも生産中の数でも足りない数 */
  shortage: number;
  state: ProductStockState;
  value: number;
  locations: LocationQty[];
  /** 出荷が終わっていない受注明細のいちばん早い納期 */
  nextDue: ISODate | null;
  lastMovedAt: ISODateTime | null;
}

export const productInventoryRows = memoByDb((db: Database): ProductInventoryRow[] => {
  const stock = buildStockIndex(db.inventoryTransactions);
  const allocated = buildAllocationIndex(db);
  const completed = buildCompletedIndex(db);
  const shipped = buildShippedIndex(db);
  const { locations, lastMoved } = locationIndex(db);
  const inProduction = new Map<ID, number>();
  for (const o of db.productionOrders) {
    if (o.status === "completed" || o.status === "cancelled") continue;
    inProduction.set(o.productId, (inProduction.get(o.productId) ?? 0) + Math.max(0, o.quantity - (completed.get(o.id) ?? 0)));
  }
  const backlog = new Map<ID, number>();
  const nextDue = new Map<ID, ISODate>();
  for (const order of db.salesOrders) {
    if (order.cancelled) continue;
    for (const l of order.lines) {
      const open = l.quantity - (shipped.get(l.id) ?? 0);
      if (open <= 0) continue;
      backlog.set(l.productId, (backlog.get(l.productId) ?? 0) + open);
      const cur = nextDue.get(l.productId);
      if (!cur || l.confirmedDate < cur) nextDue.set(l.productId, l.confirmedDate);
    }
  }
  const units = new Map(db.units.map((u) => [u.id, u]));
  return db.products.map((p) => {
    const key = itemKey("product", p.id);
    const qty = roundQty(stock.byItem.get(key) ?? 0);
    const alloc = roundQty(allocated.get(p.id) ?? 0);
    const making = roundQty(inProduction.get(p.id) ?? 0);
    const open = roundQty(backlog.get(p.id) ?? 0);
    const shortage = Math.max(0, roundQty(open - qty - making));
    const state: ProductStockState = shortage > 0 ? "short" : qty === 0 && open === 0 ? "none" : p.safetyStock > 0 && qty - alloc < p.safetyStock ? "below_safety" : "ok";
    const unit = units.get(p.unitId);
    return {
      product: p,
      unit: unit?.name ?? "",
      allowDecimal: unit?.allowDecimal ?? false,
      stock: qty,
      allocated: alloc,
      free: roundQty(qty - alloc),
      inProduction: making,
      backlog: open,
      shortage,
      state,
      value: Math.round(qty * p.standardCost),
      locations: locations.get(key) ?? [],
      nextDue: nextDue.get(p.id) ?? null,
      lastMovedAt: lastMoved.get(key) ?? null,
    };
  });
});

/* ───────── 入出庫履歴 ───────── */

export interface TransactionRow {
  tx: InventoryTransaction;
  itemName: string;
  itemCode: string;
  unit: string;
  locationName: string;
  /** 元の伝票（番号と移動先） */
  ref: { label: string; href: string | null };
  employeeName: string;
  amount: number;
  /** 取り消した処理（取消の記録が付いている） */
  reversed: boolean;
}

function refOf(db: Database, refType: InventoryRefType, refId: ID | null, tx: InventoryTransaction): { label: string; href: string | null } {
  if (refType === "receipt" && refId) {
    const r = db.receipts.find((x) => x.id === refId);
    const po = r ? db.purchaseOrders.find((p) => p.id === r.purchaseOrderId) : undefined;
    return { label: r ? `入荷 ${r.number}` : "入荷", href: po ? `/purchasing/${po.id}` : null };
  }
  if (refType === "production" && refId) {
    const o = db.productionOrders.find((x) => x.id === refId);
    return { label: o ? `生産 ${o.number}` : "生産指示", href: o ? `/production/${o.id}` : null };
  }
  if (refType === "shipment" && refId) {
    const s = db.shipments.find((x) => x.id === refId);
    return { label: s ? `出荷 ${s.number}` : "出荷", href: s ? `/shipments/${s.id}` : null };
  }
  if (refType === "stocktake" && refId) {
    const st = db.stocktakes.find((x) => x.id === refId);
    return { label: st ? `棚卸 ${st.number}` : "棚卸", href: st ? `/inventory/stocktaking?id=${st.id}` : null };
  }
  if (tx.type === "reversal" && refId) {
    const original = db.inventoryTransactions.find((x) => x.id === refId);
    return { label: original ? `${original.number} の取消` : "取消", href: null };
  }
  return { label: "手入力", href: null };
}

export const transactionRows = memoByDb((db: Database): TransactionRow[] => {
  const materials = new Map(db.materials.map((m) => [m.id, m]));
  const products = new Map(db.products.map((p) => [p.id, p]));
  const units = new Map(db.units.map((u) => [u.id, u.name]));
  const locations = new Map(db.locations.map((l) => [l.id, l.name]));
  const employees = new Map(db.employees.map((e) => [e.id, e.name]));
  const reversed = new Set<ID>();
  for (const tx of db.inventoryTransactions) if (tx.type === "reversal" && tx.refId) reversed.add(tx.refId);
  return db.inventoryTransactions.map((tx) => {
    const item = tx.itemType === "material" ? materials.get(tx.itemId) : products.get(tx.itemId);
    return {
      tx,
      itemName: item?.name ?? "不明な品目",
      itemCode: item?.code ?? "",
      unit: units.get(item?.unitId ?? "") ?? "",
      locationName: locations.get(tx.locationId) ?? "",
      ref: refOf(db, tx.refType, tx.refId, tx),
      employeeName: employees.get(tx.employeeId ?? "") ?? "",
      amount: Math.round(tx.quantity * tx.unitPrice),
      reversed: reversed.has(tx.id),
    };
  });
});

/** 品目の受払（期間の前の残高・入・出・期間末の残高） */
export function itemLedgerSummary(
  db: Pick<Database, "inventoryTransactions">,
  itemType: ItemType,
  itemId: ID,
  from: ISODate | null,
  to: ISODate | null,
  locationId?: ID,
): { opening: number; inQty: number; outQty: number; closing: number } {
  let opening = 0;
  let inQty = 0;
  let outQty = 0;
  for (const tx of db.inventoryTransactions) {
    if (tx.itemType !== itemType || tx.itemId !== itemId) continue;
    if (locationId && tx.locationId !== locationId) continue;
    const date = tx.datetime.slice(0, 10);
    if (from && date < from) {
      opening += tx.quantity;
      continue;
    }
    if (to && date > to) continue;
    if (tx.quantity > 0) inQty += tx.quantity;
    else outQty -= tx.quantity;
  }
  return { opening: roundQty(opening), inQty: roundQty(inQty), outQty: roundQty(outQty), closing: roundQty(opening + inQty - outQty) };
}

/* ───────── 棚卸 ───────── */

export interface StocktakeLineView {
  id: ID;
  itemType: ItemType;
  itemId: ID;
  itemName: string;
  itemCode: string;
  unit: string;
  allowDecimal: boolean;
  locationId: ID;
  locationName: string;
  /** 棚卸を始めた時点の帳簿数 */
  systemQty: number;
  /** いまの帳簿数（棚卸の途中で入出庫があれば変わる） */
  currentQty: number;
  countedQty: number | null;
  /** 差異（実棚 − いまの帳簿数。未入力は null） */
  diff: number | null;
  unitPrice: number;
}

export function stocktakeLines(db: Database, st: Stocktake): StocktakeLineView[] {
  const stock = buildStockIndex(db.inventoryTransactions);
  const units = new Map(db.units.map((u) => [u.id, u]));
  const locations = new Map(db.locations.map((l) => [l.id, l]));
  // 確定した棚卸は、確定時に在庫へ反映した差異をそのまま見せる
  const posted = new Map<string, number>();
  if (st.status === "confirmed") {
    for (const tx of db.inventoryTransactions) {
      if (tx.refType !== "stocktake" || tx.refId !== st.id) continue;
      const key = locationKey(tx.itemType, tx.itemId, tx.locationId);
      posted.set(key, roundQty((posted.get(key) ?? 0) + tx.quantity));
    }
  }
  return st.lines
    .map((l) => {
      const item = l.itemType === "material" ? db.materials.find((m) => m.id === l.itemId) : db.products.find((p) => p.id === l.itemId);
      const unit = units.get(item?.unitId ?? "");
      const key = locationKey(l.itemType, l.itemId, l.locationId);
      const currentQty =
        st.status === "counting"
          ? roundQty(stock.byLocation.get(key) ?? 0)
          : st.status === "confirmed"
            ? roundQty((l.countedQty ?? 0) - (posted.get(key) ?? 0))
            : l.systemQty;
      const unitPrice = l.itemType === "material" ? ((item as Material | undefined)?.unitPrice ?? 0) : ((item as Product | undefined)?.standardCost ?? 0);
      return {
        id: l.id,
        itemType: l.itemType,
        itemId: l.itemId,
        itemName: item?.name ?? "不明な品目",
        itemCode: item?.code ?? "",
        unit: unit?.name ?? "",
        allowDecimal: unit?.allowDecimal ?? false,
        locationId: l.locationId,
        locationName: locations.get(l.locationId)?.name ?? "",
        systemQty: l.systemQty,
        currentQty,
        countedQty: l.countedQty,
        diff: l.countedQty === null ? null : roundQty(l.countedQty - currentQty),
        unitPrice,
      };
    })
    .sort((a, b) => {
      const la = locations.get(a.locationId)?.code ?? "";
      const lb = locations.get(b.locationId)?.code ?? "";
      return la.localeCompare(lb) || a.itemType.localeCompare(b.itemType) || a.itemCode.localeCompare(b.itemCode);
    });
}

export interface StocktakeSummary {
  lines: number;
  counted: number;
  diffLines: number;
  diffAmount: number;
}

export function stocktakeSummary(db: Database, st: Stocktake): StocktakeSummary {
  const lines = stocktakeLines(db, st);
  const counted = lines.filter((l) => l.countedQty !== null);
  const diffs = counted.filter((l) => l.diff !== 0);
  return {
    lines: lines.length,
    counted: counted.length,
    diffLines: diffs.length,
    diffAmount: Math.round(diffs.reduce((s, l) => s + (l.diff ?? 0) * l.unitPrice, 0)),
  };
}
