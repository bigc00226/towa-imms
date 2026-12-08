import type { Audited, ID, ISODate, TimeHM } from "./common";

export type DepartmentKind = "indirect" | "production";

export interface Department extends Audited {
  code: string;
  name: string;
  kind: DepartmentKind;
  sortOrder: number;
  active: boolean;
}

export const EMPLOYMENT_TYPES = ["正社員", "契約社員", "パート", "嘱託", "役員"] as const;
export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number];

export interface Employee extends Audited {
  code: string;
  name: string;
  kana: string;
  departmentId: ID;
  position: string;
  employmentType: EmploymentType;
  hireDate: ISODate;
  email: string;
  extension: string;
  /** 工数単価（円/時間） */
  hourlyCost: number;
  /** 所定の始業・終業・休憩 */
  workStart: TimeHM;
  workEnd: TimeHM;
  breakMinutes: number;
  active: boolean;
}

export const PAYMENT_METHODS = ["銀行振込", "手形", "電子記録債権", "現金"] as const;
export type PaymentMethodKind = (typeof PAYMENT_METHODS)[number];

/** 締日・支払日の「末日」を表す値 */
export const END_OF_MONTH = 99;

export interface PaymentTerm extends Audited {
  code: string;
  name: string;
  /** 締日（1〜28、末日は 99） */
  closingDay: number;
  /** 支払月（0=当月、1=翌月、2=翌々月、3=3か月後） */
  paymentMonthOffset: number;
  /** 支払日（1〜28、末日は 99） */
  paymentDay: number;
  method: PaymentMethodKind;
  active: boolean;
}

export interface Unit extends Audited {
  code: string;
  name: string;
  allowDecimal: boolean;
  active: boolean;
}

export type LocationKind = "material" | "product" | "wip";

export interface Location extends Audited {
  code: string;
  name: string;
  kind: LocationKind;
  note: string;
  active: boolean;
}

export interface Customer extends Audited {
  code: string;
  name: string;
  kana: string;
  shortName: string;
  postalCode: string;
  address: string;
  phone: string;
  fax: string;
  contactName: string;
  contactDept: string;
  email: string;
  paymentTermId: ID;
  /** 自社の担当営業 */
  salesRepId: ID | null;
  /** 与信限度額（円） */
  creditLimit: number;
  note: string;
  active: boolean;
}

export interface Supplier extends Audited {
  code: string;
  name: string;
  kana: string;
  shortName: string;
  postalCode: string;
  address: string;
  phone: string;
  fax: string;
  contactName: string;
  email: string;
  /** 取引条件（運賃・最低発注量など） */
  tradeTerms: string;
  paymentTermId: ID;
  /** 標準リードタイム（日） */
  leadTimeDays: number;
  note: string;
  active: boolean;
}

export interface Process extends Audited {
  code: string;
  name: string;
  departmentId: ID;
  /** チャージ（円/時間） */
  chargeRate: number;
  sortOrder: number;
  description: string;
  active: boolean;
}

/** 製品の標準工程の1行 */
export interface RoutingStep {
  processId: ID;
  /** 段取時間（分） */
  setupMinutes: number;
  /** 1個あたりの標準時間（分） */
  minutesPerUnit: number;
}

/** 製品1個に使う材料 */
export interface BomLine {
  materialId: ID;
  quantityPerUnit: number;
}

export interface Product extends Audited {
  /** 品番 */
  code: string;
  name: string;
  category: string;
  drawingNo: string;
  unitId: ID;
  standardPrice: number;
  standardCost: number;
  bom: BomLine[];
  routing: RoutingStep[];
  locationId: ID;
  safetyStock: number;
  /** 標準の製造日数（営業日） */
  leadTimeDays: number;
  note: string;
  active: boolean;
}

export interface Material extends Audited {
  code: string;
  name: string;
  /** 材質 */
  grade: string;
  /** 規格 */
  spec: string;
  unitId: ID;
  /** 単価（最終仕入単価） */
  unitPrice: number;
  safetyStock: number;
  reorderPoint: number;
  /** 標準発注量 */
  reorderQty: number;
  supplierId: ID;
  locationId: ID;
  note: string;
  active: boolean;
}
