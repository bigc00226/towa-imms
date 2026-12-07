import type { MasterCollection } from "@/types/database";
import type { EntityType } from "@/types/transactions";

/** マスタの種類ごとの表示名・URL など */
export interface MasterMeta {
  noun: string;
  title: string;
  href: string;
  entityType: EntityType;
  description: string;
  /** 新規登録でコードの初期値を出すときの形（なければ空欄で始める） */
  codeFallback?: { prefix: string; width: number };
}

export const MASTER_META: Record<MasterCollection, MasterMeta> = {
  customers: { noun: "顧客", title: "顧客マスタ", href: "/masters/customers", entityType: "customer", description: "見積・受注・請求の相手先。締日と支払条件、担当営業、与信限度額を管理します。", codeFallback: { prefix: "C", width: 4 } },
  suppliers: { noun: "仕入先", title: "仕入先マスタ", href: "/masters/suppliers", entityType: "supplier", description: "材料の発注先。取引条件・支払条件・標準リードタイムを管理します。", codeFallback: { prefix: "S", width: 4 } },
  employees: { noun: "社員", title: "社員マスタ", href: "/masters/employees", entityType: "employee", description: "所属部門・所定勤務時間・工数単価。作業実績や勤怠、伝票の担当者に使います。", codeFallback: { prefix: "1", width: 3 } },
  departments: { noun: "部門", title: "部門マスタ", href: "/masters/departments", entityType: "department", description: "社員の所属と、工程の担当部門。区分（間接・製造）で工数集計を分けます。", codeFallback: { prefix: "D", width: 2 } },
  products: { noun: "製品", title: "製品マスタ", href: "/masters/products", entityType: "product", description: "品番・標準単価・標準原価と、材料構成・標準工程。生産指示の工程展開と所要量計算に使います。" },
  materials: { noun: "材料", title: "材料マスタ", href: "/masters/materials", entityType: "material", description: "材質・規格・単価と、安全在庫・発注点・標準発注量。在庫不足の判定と発注に使います。", codeFallback: { prefix: "M", width: 3 } },
  processes: { noun: "工程", title: "工程マスタ", href: "/masters/processes", entityType: "process", description: "加工の工程とチャージ（円/時間）。製品の標準工程と作業実績に使います。", codeFallback: { prefix: "P", width: 2 } },
  units: { noun: "単位", title: "単位マスタ", href: "/masters/units", entityType: "unit", description: "数量の単位と、小数で入力できるかどうか。" },
  locations: { noun: "保管場所", title: "保管場所マスタ", href: "/masters/locations", entityType: "location", description: "材料・製品・仕掛品を置く場所。在庫は保管場所ごとに管理します。" },
  paymentTerms: { noun: "支払条件", title: "支払条件マスタ", href: "/masters/payment-terms", entityType: "paymentTerm", description: "締日・支払月・支払日・支払方法。請求書の支払期限の計算に使います。", codeFallback: { prefix: "PT", width: 2 } },
};

export const MASTER_ORDER: MasterCollection[] = ["customers", "suppliers", "employees", "departments", "products", "materials", "processes", "units", "locations", "paymentTerms"];

/** 一覧の右側に詳細を出すマスタ（それ以外は詳細画面へ移る） */
export const PANEL_MASTERS: ReadonlySet<MasterCollection> = new Set(["departments", "processes", "units", "locations", "paymentTerms"]);

/** マスタの1件を開く URL */
export function masterRecordHref(collection: MasterCollection, id: string): string {
  const href = MASTER_META[collection].href;
  return PANEL_MASTERS.has(collection) ? `${href}?id=${id}` : `${href}/${id}`;
}

/** 変更履歴の対象の種類から、マスタの種類を引く */
export function masterOfEntityType(entityType: EntityType): MasterCollection | undefined {
  return MASTER_ORDER.find((c) => MASTER_META[c].entityType === entityType);
}
