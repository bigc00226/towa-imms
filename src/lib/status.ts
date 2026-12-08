import type { MaterialStockLevel } from "@/selectors/inventory";
import type { ProductStockState } from "@/selectors/inventory-views";
import type {
  AttendanceKind,
  InventoryTxType,
  InvoiceStatus,
  Priority,
  ProductionStatus,
  PurchaseOrderStatus,
  QuotationStatus,
  SalesOrderStatus,
  ShipmentState,
  StepStatus,
  StocktakeStatus,
} from "@/types/transactions";

/**
 * ステータスの表示名と色の系統。画面・帳票・CSV で同じ表示名を使う。
 * 色は意味ごとに決め、色だけに頼らず必ず表示名を添える。
 */
export type StatusTone = "neutral" | "info" | "progress" | "success" | "warning" | "danger" | "muted";

export interface StatusDef {
  label: string;
  tone: StatusTone;
}

type StatusMap<K extends string> = Record<K, StatusDef>;

export const QUOTATION_STATUS: StatusMap<QuotationStatus> = {
  draft: { label: "作成中", tone: "neutral" },
  submitted: { label: "提出済み", tone: "info" },
  negotiating: { label: "商談中", tone: "progress" },
  won: { label: "受注", tone: "success" },
  lost: { label: "失注", tone: "muted" },
  expired: { label: "期限切れ", tone: "muted" },
};

export const SALES_ORDER_STATUS: StatusMap<SalesOrderStatus> = {
  confirmed: { label: "受注確定", tone: "info" },
  arranging: { label: "手配中", tone: "info" },
  in_production: { label: "生産中", tone: "progress" },
  ready: { label: "出荷待ち", tone: "warning" },
  partially_shipped: { label: "一部出荷", tone: "warning" },
  shipped: { label: "出荷済み", tone: "success" },
  completed: { label: "完了", tone: "success" },
  cancelled: { label: "取消", tone: "muted" },
};

export const PURCHASE_ORDER_STATUS: StatusMap<PurchaseOrderStatus> = {
  draft: { label: "作成中", tone: "neutral" },
  ordered: { label: "発注済み", tone: "info" },
  partially_received: { label: "一部入荷", tone: "warning" },
  received: { label: "入荷済み", tone: "success" },
  cancelled: { label: "取消", tone: "muted" },
};

export const PRODUCTION_STATUS: StatusMap<ProductionStatus> = {
  planned: { label: "計画", tone: "neutral" },
  released: { label: "指示済み", tone: "info" },
  in_progress: { label: "生産中", tone: "progress" },
  completed: { label: "完了", tone: "success" },
  on_hold: { label: "中断", tone: "danger" },
  cancelled: { label: "取消", tone: "muted" },
};

export const STEP_STATUS: StatusMap<StepStatus> = {
  pending: { label: "未着手", tone: "neutral" },
  in_progress: { label: "作業中", tone: "progress" },
  completed: { label: "完了", tone: "success" },
  on_hold: { label: "保留", tone: "warning" },
};

export const SHIPMENT_STATUS: StatusMap<ShipmentState> = {
  planned: { label: "出荷予定", tone: "info" },
  shipped: { label: "出荷済み", tone: "success" },
  cancelled: { label: "取消", tone: "muted" },
};

/** 請求の入金状況。期限超過は請求の状態とは別に判定して表示する */
export const INVOICE_STATUS: StatusMap<InvoiceStatus | "overdue"> = {
  issued: { label: "未入金", tone: "info" },
  partially_paid: { label: "一部入金", tone: "warning" },
  paid: { label: "入金済み", tone: "success" },
  cancelled: { label: "取消", tone: "muted" },
  overdue: { label: "期限超過", tone: "danger" },
};

/** 入金の消込の状況 */
export const PAYMENT_ALLOCATION: StatusMap<"done" | "partial"> = {
  done: { label: "消込済み", tone: "success" },
  partial: { label: "未消込あり", tone: "warning" },
};

export const STOCKTAKE_STATUS: StatusMap<StocktakeStatus> = {
  counting: { label: "棚卸中", tone: "progress" },
  confirmed: { label: "確定", tone: "success" },
  cancelled: { label: "取消", tone: "muted" },
};

export const PRIORITY: StatusMap<Priority> = {
  urgent: { label: "特急", tone: "danger" },
  high: { label: "高", tone: "warning" },
  normal: { label: "通常", tone: "neutral" },
  low: { label: "低", tone: "muted" },
};

export const ATTENDANCE_KIND: StatusMap<AttendanceKind> = {
  work: { label: "出勤", tone: "success" },
  holiday_work: { label: "休日出勤", tone: "progress" },
  paid_leave: { label: "有給休暇", tone: "info" },
  special_leave: { label: "特別休暇", tone: "info" },
  absence: { label: "欠勤", tone: "danger" },
};

export const MATERIAL_STOCK_LEVEL: StatusMap<MaterialStockLevel> = {
  ok: { label: "適正", tone: "success" },
  reorder: { label: "発注点以下", tone: "warning" },
  shortage: { label: "在庫不足", tone: "danger" },
};

/** 製品在庫の状態（受注残に対して足りるか・安全在庫を下回っていないか） */
export const PRODUCT_STOCK_STATE: StatusMap<ProductStockState> = {
  short: { label: "受注残に不足", tone: "danger" },
  below_safety: { label: "安全在庫割れ", tone: "warning" },
  ok: { label: "適正", tone: "success" },
  none: { label: "在庫なし", tone: "muted" },
};

/** 売上の請求状況 */
export const SALE_BILLING: StatusMap<"unbilled" | "billed"> = {
  unbilled: { label: "未請求", tone: "info" },
  billed: { label: "請求済み", tone: "success" },
};

/** マスタの有効・無効（無効は新しい伝票で選べない） */
export const MASTER_STATE: StatusMap<"active" | "inactive"> = {
  active: { label: "有効", tone: "success" },
  inactive: { label: "無効", tone: "muted" },
};

export function activeStatus(active: boolean): StatusDef {
  return active ? MASTER_STATE.active : MASTER_STATE.inactive;
}

/** 表示名だけの対応表（エラーメッセージ・CSV 用） */
export function labelsOf<K extends string>(map: StatusMap<K>): Record<K, string> {
  return Object.fromEntries(Object.entries(map).map(([k, v]) => [k, (v as StatusDef).label])) as Record<K, string>;
}

/** 入出庫の種類の表示名と、在庫が増えるか減るか */
export const INVENTORY_TX_TYPE: Record<InventoryTxType, { label: string; direction: "in" | "out" | "both" }> = {
  opening: { label: "期首在庫", direction: "in" },
  receipt: { label: "入荷", direction: "in" },
  receipt_cancel: { label: "入荷取消", direction: "out" },
  issue: { label: "出庫", direction: "out" },
  consumption: { label: "材料消費", direction: "out" },
  completion: { label: "完成入庫", direction: "in" },
  shipment: { label: "出荷", direction: "out" },
  shipment_cancel: { label: "出荷取消", direction: "in" },
  adjustment: { label: "在庫調整", direction: "both" },
  stocktake: { label: "棚卸差異", direction: "both" },
  transfer_out: { label: "移動（出）", direction: "out" },
  transfer_in: { label: "移動（入）", direction: "in" },
  inbound: { label: "入庫", direction: "in" },
  reversal: { label: "処理の取消", direction: "both" },
};
