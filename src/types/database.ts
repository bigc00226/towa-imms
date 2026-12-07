import type { ID, ISODate } from "./common";
import type {
  Customer,
  Department,
  Employee,
  Location,
  Material,
  PaymentTerm,
  Process,
  Product,
  Supplier,
  Unit,
} from "./masters";
import type {
  Attendance,
  AuditLog,
  InventoryTransaction,
  Invoice,
  Payment,
  ProductionOrder,
  PurchaseOrder,
  Quotation,
  Receipt,
  Sale,
  SalesOrder,
  Shipment,
  Stocktake,
  WorkRecord,
  WorkSession,
} from "./transactions";

/**
 * ブラウザに保存する業務データ全体の型。
 * 1つのスナップショットとして読み書きし、業務処理（services/）はこの型を更新する。
 */

/** 保存データの版。構造を変えたら上げ、lib/storage/migrations.ts に移行処理を足す。 */
export const SCHEMA_VERSION = 1;

export interface CompanyProfile {
  name: string;
  nameEn: string;
  postalCode: string;
  address: string;
  phone: string;
  fax: string;
  representative: string;
  /** 適格請求書発行事業者の登録番号（T＋13桁） */
  invoiceRegistrationNo: string;
  /** 請求書に載せる振込先 */
  bankAccounts: string[];
}

export type RoundingMode = "floor" | "round" | "ceil";

export interface Settings {
  company: CompanyProfile;
  /** 消費税率（%） */
  taxRate: number;
  /** 消費税の端数処理 */
  taxRounding: RoundingMode;
  /** 期首月（1〜12） */
  fiscalYearStartMonth: number;
  /** 会社休日（土日・祝日以外の休み：年末年始・夏季休暇など） */
  companyHolidays: ISODate[];
  /** 操作中のユーザー（社員ID） */
  currentUserId: ID | null;
}

export interface DatabaseMeta {
  schemaVersion: number;
  /** 初期データを作った日時（ISO 8601） */
  createdAt: string;
  /** 初期データの日付の基準日（YYYY-MM-DD） */
  seedBaseDate: string;
  /** 最後に保存した日時（ISO 8601） */
  savedAt: string | null;
}

export interface Database {
  meta: DatabaseMeta;
  settings: Settings;
  /** 採番カウンタ（キー：接頭辞-年月） */
  counters: Record<string, number>;

  departments: Department[];
  employees: Employee[];
  customers: Customer[];
  suppliers: Supplier[];
  products: Product[];
  materials: Material[];
  processes: Process[];
  units: Unit[];
  locations: Location[];
  paymentTerms: PaymentTerm[];

  quotations: Quotation[];
  salesOrders: SalesOrder[];
  purchaseOrders: PurchaseOrder[];
  receipts: Receipt[];
  productionOrders: ProductionOrder[];
  workSessions: WorkSession[];
  workRecords: WorkRecord[];
  inventoryTransactions: InventoryTransaction[];
  stocktakes: Stocktake[];
  shipments: Shipment[];
  sales: Sale[];
  invoices: Invoice[];
  payments: Payment[];
  attendance: Attendance[];
  auditLogs: AuditLog[];
}

/** マスタのコレクション名 */
export type MasterCollection =
  | "departments"
  | "employees"
  | "customers"
  | "suppliers"
  | "products"
  | "materials"
  | "processes"
  | "units"
  | "locations"
  | "paymentTerms";
