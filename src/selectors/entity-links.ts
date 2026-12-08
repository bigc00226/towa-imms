import type { ID } from "@/types/common";
import type { Database } from "@/types/database";
import type { EntityType } from "@/types/transactions";
import { memoByDb } from "./memo";

/** 操作ログ・全体検索で使う、データの種類の名前 */
export const ENTITY_LABEL: Record<EntityType, string> = {
  customer: "顧客",
  supplier: "仕入先",
  employee: "社員",
  department: "部門",
  product: "製品",
  material: "材料",
  process: "工程",
  unit: "単位",
  location: "保管場所",
  paymentTerm: "支払条件",
  quotation: "見積",
  salesOrder: "受注",
  purchaseOrder: "発注",
  receipt: "入荷",
  productionOrder: "生産指示",
  workRecord: "作業実績",
  inventory: "在庫処理",
  stocktake: "棚卸",
  shipment: "出荷",
  sale: "売上",
  invoice: "請求",
  payment: "入金",
  attendance: "勤怠",
  settings: "システム設定",
};

/** データの種類の並び（操作ログの絞り込みの選択肢の順） */
export const ENTITY_TYPES = Object.keys(ENTITY_LABEL) as EntityType[];

/** 一覧画面だけのもの（詳細画面がない） */
const LIST_HREF: Partial<Record<EntityType, string>> = {
  department: "/masters/departments",
  process: "/masters/processes",
  unit: "/masters/units",
  location: "/masters/locations",
  paymentTerm: "/masters/payment-terms",
  receipt: "/purchasing/receipts",
  inventory: "/inventory/transactions",
  settings: "/settings",
};

/** 詳細画面のあるデータの URL（「種類:ID」→ URL）。データが変わるたびに作り直す */
const detailHrefs = memoByDb((db) => {
  const map = new Map<string, string>();
  const add = (type: EntityType, list: readonly { id: ID }[], href: (x: { id: ID }) => string) => {
    for (const x of list) map.set(`${type}:${x.id}`, href(x));
  };
  add("customer", db.customers, (x) => `/masters/customers/${x.id}`);
  add("supplier", db.suppliers, (x) => `/masters/suppliers/${x.id}`);
  add("employee", db.employees, (x) => `/masters/employees/${x.id}`);
  add("product", db.products, (x) => `/masters/products/${x.id}`);
  add("material", db.materials, (x) => `/masters/materials/${x.id}`);
  add("quotation", db.quotations, (x) => `/quotations/${x.id}`);
  add("salesOrder", db.salesOrders, (x) => `/orders/${x.id}`);
  add("purchaseOrder", db.purchaseOrders, (x) => `/purchasing/${x.id}`);
  add("productionOrder", db.productionOrders, (x) => `/production/${x.id}`);
  add("workRecord", db.workRecords, () => "/work-records");
  add("stocktake", db.stocktakes, (x) => `/inventory/stocktaking?id=${x.id}`);
  add("shipment", db.shipments, (x) => `/shipments/${x.id}`);
  add("sale", db.sales, (x) => `/sales/${x.id}`);
  add("invoice", db.invoices, (x) => `/invoices/${x.id}`);
  add("payment", db.payments, (x) => `/payments/${x.id}`);
  for (const a of db.attendance) map.set(`attendance:${a.id}`, `/attendance?date=${a.date}`);
  return map;
});

/**
 * データを開く画面の URL。詳細画面のあるものは詳細へ、ないものは一覧へ。
 * 削除したデータ（詳細画面のあるもの）は null（リンクにしない）。
 */
export function entityHref(db: Database, type: EntityType, id: ID): string | null {
  const list = LIST_HREF[type];
  if (list) return list;
  return detailHrefs(db).get(`${type}:${id}`) ?? (type === "attendance" ? "/attendance" : null);
}
