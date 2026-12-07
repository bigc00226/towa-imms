import type { ISODateTime } from "@/types/common";
import { END_OF_MONTH, type Location, type PaymentMethodKind, type PaymentTerm, type Process, type Unit } from "@/types/masters";
import { audited } from "./common";
import { DEPT } from "./organization";

export const TERM = {
  eomNextEom: "pt-01",
  d20NextEom: "pt-02",
  eomTwoMonths10: "pt-03",
  eomNext25: "pt-04",
  d20Densai: "pt-05",
  eomBill: "pt-06",
} as const;

const TERM_ROWS: [string, string, string, number, number, number, PaymentMethodKind][] = [
  [TERM.eomNextEom, "PT01", "末日締め 翌月末日払い（振込）", END_OF_MONTH, 1, END_OF_MONTH, "銀行振込"],
  [TERM.d20NextEom, "PT02", "20日締め 翌月末日払い（振込）", 20, 1, END_OF_MONTH, "銀行振込"],
  [TERM.eomTwoMonths10, "PT03", "末日締め 翌々月10日払い（振込）", END_OF_MONTH, 2, 10, "銀行振込"],
  [TERM.eomNext25, "PT04", "末日締め 翌月25日払い（振込）", END_OF_MONTH, 1, 25, "銀行振込"],
  [TERM.d20Densai, "PT05", "20日締め 翌々月5日払い（電子記録債権）", 20, 2, 5, "電子記録債権"],
  [TERM.eomBill, "PT06", "末日締め 翌々月末日払い（手形）", END_OF_MONTH, 2, END_OF_MONTH, "手形"],
];

export function buildPaymentTerms(at: ISODateTime): PaymentTerm[] {
  return TERM_ROWS.map(([id, code, name, closingDay, paymentMonthOffset, paymentDay, method]) => ({
    ...audited(id, at),
    code,
    name,
    closingDay,
    paymentMonthOffset,
    paymentDay,
    method,
    active: true,
  }));
}

export const UNIT = {
  piece: "unit-01",
  bar: "unit-02",
  kg: "unit-03",
  sheet: "unit-04",
  box: "unit-05",
  lot: "unit-06",
  set: "unit-07",
  meter: "unit-08",
  liter: "unit-09",
} as const;

const UNIT_ROWS: [string, string, string, boolean][] = [
  [UNIT.piece, "PCS", "個", false],
  [UNIT.bar, "BAR", "本", false],
  [UNIT.kg, "KG", "kg", true],
  [UNIT.sheet, "SHT", "枚", false],
  [UNIT.box, "BOX", "箱", false],
  [UNIT.lot, "LOT", "式", false],
  [UNIT.set, "SET", "セット", false],
  [UNIT.meter, "M", "m", true],
  [UNIT.liter, "L", "L", true],
];

export function buildUnits(at: ISODateTime): Unit[] {
  return UNIT_ROWS.map(([id, code, name, allowDecimal]) => ({ ...audited(id, at), code, name, allowDecimal, active: true }));
}

export const LOC = {
  rackA: "loc-01",
  rackB: "loc-02",
  yard: "loc-03",
  products1F: "loc-04",
  products2F: "loc-05",
  shipping: "loc-06",
  wip: "loc-07",
} as const;

const LOCATION_ROWS: [string, string, string, Location["kind"], string][] = [
  [LOC.rackA, "MA", "第1倉庫 材料棚A", "material", "鉄鋼系の丸棒・角材"],
  [LOC.rackB, "MB", "第1倉庫 材料棚B", "material", "ステンレス・非鉄・梱包資材・油剤"],
  [LOC.yard, "MY", "屋外鋼材置場", "material", "鋼板・パイプ（屋根付き）"],
  [LOC.products1F, "P1", "製品倉庫 1F", "product", "大物・重量品"],
  [LOC.products2F, "P2", "製品倉庫 2F", "product", "小物部品"],
  [LOC.shipping, "SH", "出荷場", "product", "出荷待ちの製品を仮置きする"],
  [LOC.wip, "W1", "工場 仕掛品置場", "wip", "工程間の仕掛品"],
];

export function buildLocations(at: ISODateTime): Location[] {
  return LOCATION_ROWS.map(([id, code, name, kind, note]) => ({ ...audited(id, at), code, name, kind, note, active: true }));
}

export const PRC = {
  prep: "prc-01",
  cutting: "prc-02",
  turning: "prc-03",
  milling: "prc-04",
  drilling: "prc-05",
  surface: "prc-06",
  inspection: "prc-07",
  packing: "prc-08",
  shipping: "prc-09",
} as const;

/** [id, コード, 工程名, 担当部署, チャージ(円/時), 説明] */
const PROCESS_ROWS: [string, string, string, string, number, string][] = [
  [PRC.prep, "P01", "材料準備", DEPT.machining, 3000, "材料の払い出し・寸法確認・段取り"],
  [PRC.cutting, "P02", "切断", DEPT.machining, 4200, "バンドソー・メタルソーによる定尺切断"],
  [PRC.turning, "P03", "旋盤加工", DEPT.machining, 6500, "NC旋盤・複合旋盤による外径・内径加工"],
  [PRC.milling, "P04", "フライス加工", DEPT.machining, 7000, "マシニングセンタによる平面・溝・ポケット加工"],
  [PRC.drilling, "P05", "穴あけ", DEPT.machining, 4800, "ボール盤・タッピングによる穴あけ・ねじ立て"],
  [PRC.surface, "P06", "表面処理", DEPT.finishing, 4500, "バレル研磨・脱脂洗浄・防錆処理"],
  [PRC.inspection, "P07", "検査", DEPT.finishing, 5000, "寸法・外観検査、検査成績書の作成"],
  [PRC.packing, "P08", "梱包", DEPT.finishing, 3000, "防錆梱包・ラベル貼り"],
  [PRC.shipping, "P09", "出荷", DEPT.finishing, 3000, "出荷伝票で管理（積込・納品）"],
];

export function buildProcesses(at: ISODateTime): Process[] {
  return PROCESS_ROWS.map(([id, code, name, departmentId, chargeRate, description], i) => ({
    ...audited(id, at),
    code,
    name,
    departmentId,
    chargeRate,
    sortOrder: (i + 1) * 10,
    description,
    active: true,
  }));
}

/** 工程ごとの標準時間の基準値（複雑さの係数をかけて製品ごとの値にする） */
export const PROCESS_BASE: Record<string, { setup: number; perUnit: number }> = {
  [PRC.prep]: { setup: 15, perUnit: 0.5 },
  [PRC.cutting]: { setup: 20, perUnit: 2.0 },
  [PRC.turning]: { setup: 60, perUnit: 12 },
  [PRC.milling]: { setup: 75, perUnit: 15 },
  [PRC.drilling]: { setup: 30, perUnit: 3.5 },
  [PRC.surface]: { setup: 45, perUnit: 2.0 },
  [PRC.inspection]: { setup: 20, perUnit: 3.0 },
  [PRC.packing]: { setup: 15, perUnit: 0.8 },
};

export const PROCESS_CHARGE: Record<string, number> = Object.fromEntries(PROCESS_ROWS.map((r) => [r[0], r[4]]));
