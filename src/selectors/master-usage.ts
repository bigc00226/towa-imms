import type { ID } from "@/types/common";
import type { Database, MasterCollection } from "@/types/database";
import { memoByDb } from "./memo";

/**
 * マスタがどこで使われているか。
 * 使われているマスタは削除できない（過去の伝票の表示や集計が壊れるため）。代わりに「無効」にする。
 */
export interface UsageEntry {
  label: string;
  count: number;
}

function count<T>(items: readonly T[], match: (item: T) => boolean): number {
  let n = 0;
  for (const item of items) if (match(item)) n += 1;
  return n;
}

export function masterUsage(db: Database, collection: MasterCollection, id: ID): UsageEntry[] {
  const entries: [string, number][] = [];
  const add = (label: string, n: number) => {
    if (n > 0) entries.push([label, n]);
  };

  switch (collection) {
    case "customers":
      add("見積", count(db.quotations, (q) => q.customerId === id));
      add("受注", count(db.salesOrders, (o) => o.customerId === id));
      add("出荷", count(db.shipments, (s) => s.customerId === id));
      add("売上", count(db.sales, (s) => s.customerId === id));
      add("請求", count(db.invoices, (i) => i.customerId === id));
      add("入金", count(db.payments, (p) => p.customerId === id));
      break;
    case "suppliers":
      add("発注", count(db.purchaseOrders, (p) => p.supplierId === id));
      add("材料マスタ（主仕入先）", count(db.materials, (m) => m.supplierId === id));
      break;
    case "employees":
      add("操作ユーザー", db.settings.currentUserId === id ? 1 : 0);
      add("顧客マスタ（担当営業）", count(db.customers, (c) => c.salesRepId === id));
      add("見積（担当営業）", count(db.quotations, (q) => q.salesRepId === id));
      add("受注（担当）", count(db.salesOrders, (o) => o.salesRepId === id || o.productionManagerId === id));
      add("発注（担当）", count(db.purchaseOrders, (p) => p.buyerId === id));
      add("入荷（受入者）", count(db.receipts, (r) => r.receivedBy === id));
      add("生産指示（担当・作業者）", count(db.productionOrders, (o) => o.managerId === id || o.steps.some((s) => s.assigneeId === id)));
      add("作業実績", count(db.workRecords, (r) => r.employeeId === id));
      add("作業中の作業", count(db.workSessions, (s) => s.employeeId === id));
      add("勤怠", count(db.attendance, (a) => a.employeeId === id));
      add("入出庫（作業者）", count(db.inventoryTransactions, (t) => t.employeeId === id));
      break;
    case "departments":
      add("社員マスタ", count(db.employees, (e) => e.departmentId === id));
      add("工程マスタ", count(db.processes, (p) => p.departmentId === id));
      add("生産指示", count(db.productionOrders, (o) => o.departmentId === id));
      break;
    case "products":
      add("見積", count(db.quotations, (q) => q.lines.some((l) => l.productId === id)));
      add("受注", count(db.salesOrders, (o) => o.lines.some((l) => l.productId === id)));
      add("生産指示", count(db.productionOrders, (o) => o.productId === id));
      add("出荷", count(db.shipments, (s) => s.lines.some((l) => l.productId === id)));
      add("入出庫", count(db.inventoryTransactions, (t) => t.itemType === "product" && t.itemId === id));
      add("棚卸", count(db.stocktakes, (s) => s.lines.some((l) => l.itemType === "product" && l.itemId === id)));
      break;
    case "materials":
      add("製品マスタ（材料構成）", count(db.products, (p) => p.bom.some((b) => b.materialId === id)));
      add("発注", count(db.purchaseOrders, (p) => p.lines.some((l) => l.materialId === id)));
      add("入荷", count(db.receipts, (r) => r.materialId === id));
      add("入出庫", count(db.inventoryTransactions, (t) => t.itemType === "material" && t.itemId === id));
      add("棚卸", count(db.stocktakes, (s) => s.lines.some((l) => l.itemType === "material" && l.itemId === id)));
      break;
    case "processes":
      add("製品マスタ（標準工程）", count(db.products, (p) => p.routing.some((r) => r.processId === id)));
      add("生産指示", count(db.productionOrders, (o) => o.steps.some((s) => s.processId === id)));
      add("作業実績", count(db.workRecords, (r) => r.processId === id));
      break;
    case "units":
      add("製品マスタ", count(db.products, (p) => p.unitId === id));
      add("材料マスタ", count(db.materials, (m) => m.unitId === id));
      break;
    case "locations":
      add("製品マスタ", count(db.products, (p) => p.locationId === id));
      add("材料マスタ", count(db.materials, (m) => m.locationId === id));
      add("発注（納入場所）", count(db.purchaseOrders, (p) => p.deliveryLocationId === id));
      add("入荷", count(db.receipts, (r) => r.locationId === id));
      add("出荷", count(db.shipments, (s) => s.locationId === id));
      add("入出庫", count(db.inventoryTransactions, (t) => t.locationId === id));
      add("棚卸", count(db.stocktakes, (s) => s.locationId === id || s.lines.some((l) => l.locationId === id)));
      break;
    case "paymentTerms":
      add("顧客マスタ", count(db.customers, (c) => c.paymentTermId === id));
      add("仕入先マスタ", count(db.suppliers, (s) => s.paymentTermId === id));
      break;
  }
  return entries.map(([label, n]) => ({ label, count: n }));
}

/** 「見積 12件・受注 8件」のような要約 */
export function describeUsage(entries: readonly UsageEntry[]): string {
  return entries.map((e) => `${e.label} ${e.count.toLocaleString("ja-JP")}件`).join("・");
}

/** 画面用（同じデータには同じ結果を返す） */
export const masterUsageOf = memoByDb(masterUsage);
