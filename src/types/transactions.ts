import type { Audited, ID, ISODate, ISODateTime, TimeHM } from "./common";
import type { PaymentMethodKind } from "./masters";

/* ───────── 営業 ───────── */

export const QUOTATION_STATUSES = ["draft", "submitted", "negotiating", "won", "lost", "expired"] as const;
export type QuotationStatus = (typeof QUOTATION_STATUSES)[number];

export interface QuotationLine {
  id: ID;
  productId: ID;
  /** 品名・仕様（製品名に追記できる） */
  itemName: string;
  quantity: number;
  unitPrice: number;
  unitCost: number;
  note: string;
}

export interface Quotation extends Audited {
  number: string;
  customerId: ID;
  subject: string;
  salesRepId: ID | null;
  issueDate: ISODate;
  validUntil: ISODate;
  deliveryTerms: string;
  deliveryPlace: string;
  paymentTerms: string;
  taxRate: number;
  lines: QuotationLine[];
  status: QuotationStatus;
  lostReason: string;
  /** 受注に変換したときの受注 */
  orderId: ID | null;
  /** 複製元の見積 */
  copiedFromId: ID | null;
  note: string;
}

export interface SalesOrderLine {
  id: ID;
  productId: ID;
  itemName: string;
  quantity: number;
  unitPrice: number;
  unitCost: number;
  requestedDate: ISODate;
  confirmedDate: ISODate;
  /** 引当数（在庫を確保していて、まだ出荷していない数） */
  allocatedQty: number;
  quotationLineId: ID | null;
  note: string;
}

export interface SalesOrder extends Audited {
  number: string;
  customerId: ID;
  quotationId: ID | null;
  customerPoNumber: string;
  orderDate: ISODate;
  salesRepId: ID | null;
  productionManagerId: ID | null;
  deliveryPlace: string;
  taxRate: number;
  lines: SalesOrderLine[];
  cancelled: boolean;
  cancelReason: string;
  note: string;
}

/** 受注のステータス（明細の状態から求める） */
export type SalesOrderStatus =
  | "confirmed"
  | "arranging"
  | "in_production"
  | "ready"
  | "partially_shipped"
  | "shipped"
  | "completed"
  | "cancelled";

/* ───────── 購買 ───────── */

export interface PurchaseOrderLine {
  id: ID;
  materialId: ID;
  quantity: number;
  unitPrice: number;
  dueDate: ISODate;
  note: string;
}

export type PurchaseOrderState = "draft" | "ordered" | "cancelled";
export type PurchaseOrderStatus = "draft" | "ordered" | "partially_received" | "received" | "cancelled";

export interface PurchaseOrder extends Audited {
  number: string;
  supplierId: ID;
  orderDate: ISODate;
  deliveryLocationId: ID;
  buyerId: ID | null;
  taxRate: number;
  lines: PurchaseOrderLine[];
  state: PurchaseOrderState;
  /** 手配元の生産指示 */
  productionOrderId: ID | null;
  note: string;
  /** 取消理由（取り消したとき） */
  cancelReason?: string;
}

export interface Receipt extends Audited {
  number: string;
  purchaseOrderId: ID;
  purchaseOrderLineId: ID;
  materialId: ID;
  date: ISODate;
  quantity: number;
  unitPrice: number;
  locationId: ID;
  receivedBy: ID | null;
  cancelled: boolean;
  note: string;
}

/* ───────── 生産 ───────── */

export const PRIORITIES = ["urgent", "high", "normal", "low"] as const;
export type Priority = (typeof PRIORITIES)[number];

export type ProductionStatus = "planned" | "released" | "in_progress" | "completed" | "on_hold" | "cancelled";
export type StepStatus = "pending" | "in_progress" | "completed" | "on_hold";

export interface ProcessStep {
  id: ID;
  /** 工程番号（10, 20, 30 …） */
  seq: number;
  processId: ID;
  assigneeId: ID | null;
  plannedStart: ISODateTime;
  plannedEnd: ISODateTime;
  actualStart: ISODateTime | null;
  actualEnd: ISODateTime | null;
  plannedQty: number;
  /** 計画工数（分）= 段取時間 + 1個あたりの時間 × 計画数 */
  standardMinutes: number;
  /** 段取時間（分）。古い保存データにはないので、ないときは製品の標準工程から補う */
  setupMinutes?: number;
  /** 1個あたりの時間（分） */
  minutesPerUnit?: number;
  status: StepStatus;
  /** 計画数に届かないまま手動で完了にした */
  manuallyCompleted: boolean;
  note: string;
}

export interface ProductionOrder extends Audited {
  number: string;
  salesOrderId: ID | null;
  salesOrderLineId: ID | null;
  productId: ID;
  quantity: number;
  plannedStart: ISODate;
  plannedEnd: ISODate;
  departmentId: ID;
  managerId: ID | null;
  priority: Priority;
  status: ProductionStatus;
  steps: ProcessStep[];
  releasedAt: ISODateTime | null;
  completedAt: ISODateTime | null;
  note: string;
}

/** 現場で「作業開始」を押してから「作業終了」を押すまでの作業 */
export interface WorkSession {
  id: ID;
  employeeId: ID;
  productionOrderId: ID;
  stepId: ID;
  startedAt: ISODateTime;
}

export interface WorkRecord extends Audited {
  number: string;
  date: ISODate;
  employeeId: ID;
  productionOrderId: ID;
  stepId: ID;
  processId: ID;
  startTime: TimeHM;
  endTime: TimeHM;
  breakMinutes: number;
  workMinutes: number;
  goodQty: number;
  defectQty: number;
  memo: string;
}

/* ───────── 在庫 ───────── */

export type ItemType = "material" | "product";

export type InventoryTxType =
  | "opening"
  | "receipt"
  | "receipt_cancel"
  | "issue"
  | "consumption"
  | "completion"
  | "shipment"
  | "shipment_cancel"
  | "adjustment"
  | "stocktake"
  | "transfer_out"
  | "transfer_in"
  | "inbound"
  /** 誤って登録した在庫処理の取消（元の処理と逆の数量） */
  | "reversal";

export type InventoryRefType = "receipt" | "production" | "shipment" | "stocktake" | "manual";

/** 入出庫台帳（追記のみ。在庫数はこの合計で求める） */
export interface InventoryTransaction {
  id: ID;
  number: string;
  datetime: ISODateTime;
  type: InventoryTxType;
  itemType: ItemType;
  itemId: ID;
  locationId: ID;
  /** 増減数（入庫は正、出庫は負） */
  quantity: number;
  unitPrice: number;
  refType: InventoryRefType;
  refId: ID | null;
  /** 在庫移動の出と入を結ぶ */
  transferId: ID | null;
  reason: string;
  employeeId: ID | null;
  createdAt: ISODateTime;
  createdBy: ID | null;
}

export interface StocktakeLine {
  id: ID;
  itemType: ItemType;
  itemId: ID;
  locationId: ID;
  systemQty: number;
  countedQty: number | null;
}

export type StocktakeStatus = "counting" | "confirmed" | "cancelled";

export interface Stocktake extends Audited {
  number: string;
  date: ISODate;
  locationId: ID | null;
  status: StocktakeStatus;
  lines: StocktakeLine[];
  confirmedAt: ISODateTime | null;
  note: string;
}

/* ───────── 出荷・売上 ───────── */

export interface ShipmentLine {
  id: ID;
  salesOrderLineId: ID;
  productId: ID;
  quantity: number;
}

export type ShipmentState = "planned" | "shipped" | "cancelled";

export interface Shipment extends Audited {
  number: string;
  salesOrderId: ID;
  customerId: ID;
  plannedDate: ISODate;
  shipDate: ISODate | null;
  deliveryDate: ISODate | null;
  deliveryPlace: string;
  carrier: string;
  locationId: ID;
  lines: ShipmentLine[];
  state: ShipmentState;
  saleId: ID | null;
  note: string;
}

export interface SaleLine {
  id: ID;
  salesOrderLineId: ID;
  productId: ID;
  itemName: string;
  quantity: number;
  unitPrice: number;
  amount: number;
  unitCost: number;
}

export interface Sale extends Audited {
  number: string;
  shipmentId: ID;
  salesOrderId: ID;
  customerId: ID;
  salesDate: ISODate;
  lines: SaleLine[];
  /** 税抜金額 */
  subtotal: number;
  taxRate: number;
  invoiceId: ID | null;
  note: string;
}

/* ───────── 請求・入金 ───────── */

export type InvoiceState = "issued" | "cancelled";
export type InvoiceStatus = "issued" | "partially_paid" | "paid" | "cancelled";

export interface Invoice extends Audited {
  number: string;
  customerId: ID;
  issueDate: ISODate;
  closingDate: ISODate;
  dueDate: ISODate;
  saleIds: ID[];
  subtotal: number;
  taxRate: number;
  tax: number;
  total: number;
  state: InvoiceState;
  note: string;
}

export interface PaymentAllocation {
  invoiceId: ID;
  amount: number;
}

export interface Payment extends Audited {
  number: string;
  customerId: ID;
  date: ISODate;
  /** 入金額（実際に振り込まれた額） */
  amount: number;
  /** 振込手数料（先方が差し引いた額。当社負担として消込に含める） */
  fee: number;
  method: PaymentMethodKind;
  bankAccount: string;
  allocations: PaymentAllocation[];
  note: string;
}

/* ───────── 勤怠 ───────── */

export const ATTENDANCE_KINDS = ["work", "holiday_work", "paid_leave", "special_leave", "absence"] as const;
export type AttendanceKind = (typeof ATTENDANCE_KINDS)[number];

export interface Attendance extends Audited {
  employeeId: ID;
  date: ISODate;
  kind: AttendanceKind;
  clockIn: TimeHM | null;
  clockOut: TimeHM | null;
  breakMinutes: number;
  note: string;
}

/* ───────── 操作ログ ───────── */

export type EntityType =
  | "customer"
  | "supplier"
  | "employee"
  | "department"
  | "product"
  | "material"
  | "process"
  | "unit"
  | "location"
  | "paymentTerm"
  | "quotation"
  | "salesOrder"
  | "purchaseOrder"
  | "receipt"
  | "productionOrder"
  | "workRecord"
  | "inventory"
  | "stocktake"
  | "shipment"
  | "sale"
  | "invoice"
  | "payment"
  | "attendance"
  | "settings";

export interface FieldChange {
  label: string;
  before: string;
  after: string;
}

export interface AuditLog {
  id: ID;
  at: ISODateTime;
  userId: ID | null;
  entityType: EntityType;
  entityId: ID;
  /** 伝票番号・名称 */
  entityLabel: string;
  action: string;
  summary: string;
  changes: FieldChange[];
}
