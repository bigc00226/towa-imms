import type { ISODateTime } from "@/types/common";
import type { BomLine, Material, Product, RoutingStep } from "@/types/masters";
import { audited } from "./common";
import { LOC, PRC, PROCESS_BASE, PROCESS_CHARGE, UNIT } from "./settings-masters";

/* ───────── 材料 ───────── */

interface MaterialRow {
  id: string;
  code: string;
  name: string;
  grade: string;
  spec: string;
  unit: string;
  price: number;
  safety: number;
  reorderPoint: number;
  reorderQty: number;
  supplier: string;
  location: string;
  note?: string;
}

const MATERIAL_ROWS: MaterialRow[] = [
  { id: "mat-01", code: "M001", name: "SS400 丸棒 φ20", grade: "SS400", spec: "φ20×4000", unit: UNIT.kg, price: 182, safety: 30, reorderPoint: 60, reorderQty: 100, supplier: "sup-001", location: LOC.rackA },
  { id: "mat-02", code: "M002", name: "SS400 丸棒 φ40", grade: "SS400", spec: "φ40×4000", unit: UNIT.kg, price: 176, safety: 20, reorderPoint: 60, reorderQty: 90, supplier: "sup-001", location: LOC.rackA },
  { id: "mat-03", code: "M003", name: "SS400 鋼板 t6", grade: "SS400", spec: "t6×1219×2438", unit: UNIT.kg, price: 168, safety: 60, reorderPoint: 130, reorderQty: 220, supplier: "sup-009", location: LOC.yard },
  { id: "mat-04", code: "M004", name: "SS400 鋼板 t12", grade: "SS400", spec: "t12×1219×2438", unit: UNIT.kg, price: 162, safety: 80, reorderPoint: 180, reorderQty: 300, supplier: "sup-009", location: LOC.yard },
  { id: "mat-05", code: "M005", name: "S45C 丸棒 φ25", grade: "S45C", spec: "φ25×4000 黒皮", unit: UNIT.kg, price: 236, safety: 60, reorderPoint: 130, reorderQty: 210, supplier: "sup-001", location: LOC.rackA },
  { id: "mat-06", code: "M006", name: "S45C 丸棒 φ50", grade: "S45C", spec: "φ50×4000 黒皮", unit: UNIT.kg, price: 228, safety: 10, reorderPoint: 30, reorderQty: 50, supplier: "sup-001", location: LOC.rackA },
  { id: "mat-07", code: "M007", name: "S45C 丸棒 φ80", grade: "S45C", spec: "φ80×3000 黒皮", unit: UNIT.kg, price: 224, safety: 20, reorderPoint: 40, reorderQty: 70, supplier: "sup-001", location: LOC.rackA },
  { id: "mat-08", code: "M008", name: "S45C 角材 50×50", grade: "S45C", spec: "50×50×4000", unit: UNIT.kg, price: 248, safety: 50, reorderPoint: 100, reorderQty: 170, supplier: "sup-001", location: LOC.rackA },
  { id: "mat-09", code: "M009", name: "SCM435 丸棒 φ30", grade: "SCM435", spec: "φ30×4000 調質", unit: UNIT.kg, price: 318, safety: 40, reorderPoint: 90, reorderQty: 150, supplier: "sup-004", location: LOC.rackA },
  { id: "mat-10", code: "M010", name: "SCM440 丸棒 φ60", grade: "SCM440", spec: "φ60×4000 調質", unit: UNIT.kg, price: 334, safety: 10, reorderPoint: 30, reorderQty: 50, supplier: "sup-004", location: LOC.rackA },
  { id: "mat-11", code: "M011", name: "SUS304 丸棒 φ20", grade: "SUS304", spec: "φ20×4000 研磨", unit: UNIT.kg, price: 624, safety: 15, reorderPoint: 35, reorderQty: 60, supplier: "sup-002", location: LOC.rackB },
  { id: "mat-12", code: "M012", name: "SUS304 丸棒 φ45", grade: "SUS304", spec: "φ45×4000 ピーリング", unit: UNIT.kg, price: 602, safety: 30, reorderPoint: 60, reorderQty: 100, supplier: "sup-002", location: LOC.rackB },
  { id: "mat-13", code: "M013", name: "SUS304 板 t3", grade: "SUS304", spec: "t3×1000×2000 2B", unit: UNIT.kg, price: 655, safety: 15, reorderPoint: 40, reorderQty: 80, supplier: "sup-002", location: LOC.rackB },
  { id: "mat-14", code: "M014", name: "SUS303 丸棒 φ16", grade: "SUS303", spec: "φ16×2500 研磨", unit: UNIT.kg, price: 688, safety: 10, reorderPoint: 20, reorderQty: 40, supplier: "sup-002", location: LOC.rackB },
  { id: "mat-15", code: "M015", name: "SUS410 丸棒 φ30", grade: "SUS410", spec: "φ30×4000", unit: UNIT.kg, price: 566, safety: 10, reorderPoint: 25, reorderQty: 40, supplier: "sup-002", location: LOC.rackB },
  { id: "mat-16", code: "M016", name: "A5052 板 t5", grade: "A5052P", spec: "t5×1250×2500", unit: UNIT.kg, price: 826, safety: 10, reorderPoint: 20, reorderQty: 40, supplier: "sup-003", location: LOC.rackB },
  { id: "mat-17", code: "M017", name: "A5052 板 t10", grade: "A5052P", spec: "t10×1250×2500", unit: UNIT.kg, price: 806, safety: 20, reorderPoint: 40, reorderQty: 70, supplier: "sup-003", location: LOC.rackB },
  { id: "mat-18", code: "M018", name: "A2017 丸棒 φ30", grade: "A2017BE", spec: "φ30×2500", unit: UNIT.kg, price: 948, safety: 5, reorderPoint: 15, reorderQty: 30, supplier: "sup-003", location: LOC.rackB },
  { id: "mat-19", code: "M019", name: "A6061 角材 40×60", grade: "A6061BE", spec: "40×60×2500", unit: UNIT.kg, price: 884, safety: 20, reorderPoint: 50, reorderQty: 80, supplier: "sup-003", location: LOC.rackB },
  { id: "mat-20", code: "M020", name: "C3604 丸棒 φ12", grade: "C3604BD", spec: "φ12×2500", unit: UNIT.kg, price: 1342, safety: 10, reorderPoint: 25, reorderQty: 40, supplier: "sup-005", location: LOC.rackB },
  { id: "mat-21", code: "M021", name: "C3604 丸棒 φ25", grade: "C3604BD", spec: "φ25×2500", unit: UNIT.kg, price: 1318, safety: 15, reorderPoint: 30, reorderQty: 50, supplier: "sup-005", location: LOC.rackB },
  { id: "mat-22", code: "M022", name: "SUJ2 丸棒 φ35", grade: "SUJ2", spec: "φ35×3000 球状化焼なまし", unit: UNIT.kg, price: 426, safety: 15, reorderPoint: 35, reorderQty: 60, supplier: "sup-004", location: LOC.rackA },
  { id: "mat-23", code: "M023", name: "SKD11 角材 40×40", grade: "SKD11", spec: "40×40×1000 焼なまし", unit: UNIT.kg, price: 1452, safety: 3, reorderPoint: 6, reorderQty: 10, supplier: "sup-004", location: LOC.rackA },
  { id: "mat-24", code: "M024", name: "STKM13A 鋼管 φ34", grade: "STKM13A", spec: "φ34.0×t4.5×5500", unit: UNIT.meter, price: 968, safety: 5.5, reorderPoint: 11, reorderQty: 22, supplier: "sup-011", location: LOC.yard },
  { id: "mat-25", code: "M025", name: "STKM13A 鋼管 φ60.5", grade: "STKM13A", spec: "φ60.5×t5.0×5500", unit: UNIT.meter, price: 1648, safety: 5.5, reorderPoint: 16.5, reorderQty: 27.5, supplier: "sup-011", location: LOC.yard },
  { id: "mat-26", code: "M026", name: "S45C 丸棒 φ100", grade: "S45C", spec: "φ100×3000 黒皮", unit: UNIT.kg, price: 222, safety: 20, reorderPoint: 40, reorderQty: 60, supplier: "sup-001", location: LOC.rackA },
  { id: "mat-27", code: "M027", name: "段ボール箱（中）", grade: "", spec: "400×300×200 Aフルート", unit: UNIT.sheet, price: 86, safety: 20, reorderPoint: 40, reorderQty: 100, supplier: "sup-007", location: LOC.rackB, note: "梱包工程で使用" },
  { id: "mat-28", code: "M028", name: "防錆紙", grade: "", spec: "VCI 900×1200", unit: UNIT.sheet, price: 19, safety: 50, reorderPoint: 100, reorderQty: 200, supplier: "sup-007", location: LOC.rackB, note: "鉄鋼製品の梱包で使用" },
  { id: "mat-29", code: "M029", name: "水溶性切削油", grade: "", spec: "18L ペール缶", unit: UNIT.liter, price: 512, safety: 18, reorderPoint: 36, reorderQty: 72, supplier: "sup-012", location: LOC.rackB, note: "NC旋盤・マシニングセンタで使用" },
  { id: "mat-30", code: "M030", name: "防錆油", grade: "", spec: "18L ペール缶", unit: UNIT.liter, price: 438, safety: 18, reorderPoint: 18, reorderQty: 36, supplier: "sup-012", location: LOC.rackB, note: "表面処理工程で使用" },
];

export function buildMaterials(at: ISODateTime): Material[] {
  return MATERIAL_ROWS.map((r) => ({
    ...audited(r.id, at),
    code: r.code,
    name: r.name,
    grade: r.grade,
    spec: r.spec,
    unitId: r.unit,
    unitPrice: r.price,
    safetyStock: r.safety,
    reorderPoint: r.reorderPoint,
    reorderQty: r.reorderQty,
    supplierId: r.supplier,
    locationId: r.location,
    note: r.note ?? "",
    active: true,
  }));
}

/** 梱包・油剤など、生産指示の材料出庫ではなく日々の出庫で使う材料 */
export const CONSUMABLE_MATERIALS = ["mat-27", "mat-28", "mat-29", "mat-30"] as const;

/* ───────── 製品 ───────── */

type Step = "prep" | "cut" | "turn" | "mill" | "drill" | "surf" | "insp" | "pack";

const STEP_PROCESS: Record<Step, string> = {
  prep: PRC.prep,
  cut: PRC.cutting,
  turn: PRC.turning,
  mill: PRC.milling,
  drill: PRC.drilling,
  surf: PRC.surface,
  insp: PRC.inspection,
  pack: PRC.packing,
};

const SHAFT: Step[] = ["prep", "cut", "turn", "drill", "surf", "insp", "pack"];
const TURNED: Step[] = ["prep", "cut", "turn", "insp", "pack"];
const TURNED_DRILLED: Step[] = ["prep", "cut", "turn", "drill", "insp", "pack"];
const MILLED: Step[] = ["prep", "cut", "mill", "drill", "surf", "insp", "pack"];
const MILLED_PLAIN: Step[] = ["prep", "cut", "mill", "drill", "insp", "pack"];
const FULL: Step[] = ["prep", "cut", "turn", "mill", "drill", "surf", "insp", "pack"];
const TURN_MILL: Step[] = ["prep", "cut", "turn", "mill", "surf", "insp", "pack"];
const PLATE_SIMPLE: Step[] = ["prep", "cut", "drill", "insp", "pack"];
const TURN_SURF: Step[] = ["prep", "cut", "turn", "surf", "insp", "pack"];

interface ProductRow {
  id: string;
  code: string;
  name: string;
  category: string;
  unit: string;
  bom: [string, number][];
  steps: Step[];
  /** 加工の複雑さ（標準時間の係数） */
  factor: number;
  /** 目標の粗利率 */
  margin: number;
  leadTimeDays: number;
  location: string;
  safetyStock?: number;
  /** 受注の数量の候補 */
  lots: number[];
  rev?: string;
}

const PRODUCT_ROWS: ProductRow[] = [
  { id: "prd-01", code: "SS-250", name: "精密シャフト φ25×250", category: "シャフト", unit: UNIT.bar, bom: [["mat-05", 1.1]], steps: SHAFT, factor: 1.0, margin: 0.34, leadTimeDays: 8, location: LOC.products1F, lots: [100, 150, 200, 300], rev: "C" },
  { id: "prd-02", code: "SS-320", name: "精密シャフト φ25×320", category: "シャフト", unit: UNIT.bar, bom: [["mat-05", 1.4]], steps: SHAFT, factor: 1.15, margin: 0.33, leadTimeDays: 8, location: LOC.products1F, lots: [80, 100, 150, 200] },
  { id: "prd-03", code: "SS-180", name: "段付シャフト φ20×180", category: "シャフト", unit: UNIT.bar, bom: [["mat-01", 0.5]], steps: ["prep", "cut", "turn", "drill", "insp", "pack"], factor: 0.8, margin: 0.32, leadTimeDays: 6, location: LOC.products2F, safetyStock: 100, lots: [200, 300, 500] },
  { id: "prd-04", code: "SF-400", name: "スプラインシャフト φ30×400", category: "シャフト", unit: UNIT.bar, bom: [["mat-09", 2.4]], steps: TURN_MILL, factor: 1.6, margin: 0.36, leadTimeDays: 12, location: LOC.products1F, lots: [20, 30, 50, 60], rev: "B" },
  { id: "prd-05", code: "SUS-410", name: "ステンレス加工部品 SUS-410", category: "ステンレス部品", unit: UNIT.piece, bom: [["mat-12", 0.9]], steps: ["prep", "cut", "turn", "mill", "drill", "insp", "pack"], factor: 1.3, margin: 0.35, leadTimeDays: 10, location: LOC.products2F, lots: [50, 80, 100, 150] },
  { id: "prd-06", code: "SUS-210", name: "ステンレスカラー φ20", category: "カラー", unit: UNIT.piece, bom: [["mat-11", 0.12]], steps: TURNED, factor: 0.4, margin: 0.33, leadTimeDays: 5, location: LOC.products2F, safetyStock: 300, lots: [500, 800, 1000] },
  { id: "prd-07", code: "SUS-330", name: "ステンレスブラケット", category: "ステンレス部品", unit: UNIT.piece, bom: [["mat-13", 0.6]], steps: MILLED, factor: 0.9, margin: 0.34, leadTimeDays: 8, location: LOC.products2F, lots: [100, 150, 200, 300] },
  { id: "prd-08", code: "SUS-520", name: "ステンレスノズル", category: "ノズル", unit: UNIT.piece, bom: [["mat-14", 0.08]], steps: TURNED_DRILLED, factor: 0.7, margin: 0.38, leadTimeDays: 7, location: LOC.products2F, lots: [200, 300, 500] },
  { id: "prd-09", code: "AL-220", name: "アルミ製ブラケット", category: "アルミ部品", unit: UNIT.piece, bom: [["mat-17", 0.35]], steps: MILLED, factor: 0.8, margin: 0.35, leadTimeDays: 7, location: LOC.products2F, lots: [100, 150, 200, 300], rev: "D" },
  { id: "prd-10", code: "AL-350", name: "アルミベースプレート", category: "アルミ部品", unit: UNIT.piece, bom: [["mat-17", 1.8]], steps: MILLED, factor: 1.5, margin: 0.36, leadTimeDays: 10, location: LOC.products1F, lots: [20, 30, 50] },
  { id: "prd-11", code: "AL-120", name: "アルミスペーサー φ30", category: "スペーサー", unit: UNIT.piece, bom: [["mat-18", 0.05]], steps: TURNED, factor: 0.3, margin: 0.33, leadTimeDays: 5, location: LOC.products2F, safetyStock: 400, lots: [500, 1000, 1500] },
  { id: "prd-12", code: "AB-600", name: "アルミハウジング", category: "ハウジング", unit: UNIT.piece, bom: [["mat-19", 2.6]], steps: ["prep", "cut", "turn", "mill", "drill", "surf", "insp", "pack"], factor: 2.0, margin: 0.38, leadTimeDays: 14, location: LOC.products1F, lots: [10, 20, 30], rev: "B" },
  { id: "prd-13", code: "MP-150", name: "産業機械用取付プレート", category: "プレート", unit: UNIT.piece, bom: [["mat-03", 1.2]], steps: MILLED, factor: 0.7, margin: 0.32, leadTimeDays: 6, location: LOC.products1F, lots: [100, 150, 200, 300] },
  { id: "prd-14", code: "MP-300", name: "大型取付プレート", category: "プレート", unit: UNIT.piece, bom: [["mat-04", 6.5]], steps: MILLED, factor: 1.4, margin: 0.33, leadTimeDays: 9, location: LOC.products1F, lots: [20, 30, 50] },
  { id: "prd-15", code: "BP-200", name: "ベースプレート", category: "プレート", unit: UNIT.piece, bom: [["mat-04", 3.8]], steps: MILLED_PLAIN, factor: 1.1, margin: 0.32, leadTimeDays: 8, location: LOC.products1F, lots: [30, 50, 80] },
  { id: "prd-16", code: "SP-090", name: "スペーサープレート", category: "スペーサー", unit: UNIT.piece, bom: [["mat-03", 0.25]], steps: PLATE_SIMPLE, factor: 0.4, margin: 0.3, leadTimeDays: 5, location: LOC.products2F, safetyStock: 300, lots: [300, 500, 800] },
  { id: "prd-17", code: "PG-320", name: "精密ギア m2 Z32", category: "ギア", unit: UNIT.piece, bom: [["mat-07", 1.6]], steps: FULL, factor: 1.8, margin: 0.38, leadTimeDays: 14, location: LOC.products2F, lots: [20, 30, 50], rev: "E" },
  { id: "prd-18", code: "PG-160", name: "精密ギア m1.5 Z16", category: "ギア", unit: UNIT.piece, bom: [["mat-06", 0.4]], steps: FULL, factor: 1.2, margin: 0.37, leadTimeDays: 12, location: LOC.products2F, lots: [50, 80, 100] },
  { id: "prd-19", code: "SG-240", name: "スプロケット 40-24T", category: "ギア", unit: UNIT.piece, bom: [["mat-26", 1.9]], steps: TURN_MILL, factor: 1.4, margin: 0.35, leadTimeDays: 12, location: LOC.products1F, lots: [20, 30, 50] },
  { id: "prd-20", code: "BU-150", name: "黄銅ブッシュ φ15", category: "ブッシュ", unit: UNIT.piece, bom: [["mat-21", 0.06]], steps: TURNED, factor: 0.35, margin: 0.34, leadTimeDays: 5, location: LOC.products2F, safetyStock: 400, lots: [500, 1000, 1500] },
  { id: "prd-21", code: "BU-080", name: "黄銅スリーブ φ8", category: "ブッシュ", unit: UNIT.piece, bom: [["mat-20", 0.03]], steps: TURNED, factor: 0.25, margin: 0.33, leadTimeDays: 5, location: LOC.products2F, lots: [1000, 1500, 2000] },
  { id: "prd-22", code: "NZ-030", name: "エアノズル M6", category: "ノズル", unit: UNIT.piece, bom: [["mat-20", 0.02]], steps: TURNED_DRILLED, factor: 0.3, margin: 0.36, leadTimeDays: 5, location: LOC.products2F, lots: [500, 800, 1000] },
  { id: "prd-23", code: "FL-250", name: "フランジ φ250", category: "フランジ", unit: UNIT.piece, bom: [["mat-04", 4.2]], steps: ["prep", "cut", "turn", "drill", "surf", "insp", "pack"], factor: 1.3, margin: 0.33, leadTimeDays: 9, location: LOC.products1F, lots: [20, 30, 50] },
  { id: "prd-24", code: "CL-040", name: "シャフトカラー φ40", category: "カラー", unit: UNIT.piece, bom: [["mat-02", 0.15]], steps: ["prep", "cut", "turn", "drill", "surf", "insp", "pack"], factor: 0.35, margin: 0.32, leadTimeDays: 5, location: LOC.products2F, safetyStock: 300, lots: [300, 500, 800] },
  { id: "prd-25", code: "SP-012", name: "ストッパーピン φ12", category: "ピン", unit: UNIT.piece, bom: [["mat-22", 0.05]], steps: TURN_SURF, factor: 0.3, margin: 0.34, leadTimeDays: 6, location: LOC.products2F, lots: [500, 800, 1000] },
  { id: "prd-26", code: "JT-100", name: "ユニバーサルジョイント部品", category: "ジョイント", unit: UNIT.piece, bom: [["mat-10", 1.3]], steps: FULL, factor: 1.7, margin: 0.37, leadTimeDays: 14, location: LOC.products1F, lots: [10, 20, 30] },
  { id: "prd-27", code: "HS-500", name: "油圧シリンダーチューブ L500", category: "シリンダー部品", unit: UNIT.bar, bom: [["mat-25", 0.52]], steps: ["prep", "cut", "turn", "drill", "surf", "insp", "pack"], factor: 1.2, margin: 0.34, leadTimeDays: 10, location: LOC.products1F, lots: [20, 30, 50] },
  { id: "prd-28", code: "LB-070", name: "リニアガイドブロック", category: "ブロック", unit: UNIT.piece, bom: [["mat-08", 0.8]], steps: MILLED, factor: 1.4, margin: 0.36, leadTimeDays: 10, location: LOC.products2F, lots: [50, 80, 100] },
  { id: "prd-29", code: "GP-260", name: "ガイドピン φ26", category: "ピン", unit: UNIT.piece, bom: [["mat-22", 0.3]], steps: TURN_SURF, factor: 0.6, margin: 0.34, leadTimeDays: 7, location: LOC.products2F, safetyStock: 100, lots: [100, 150, 200] },
  { id: "prd-30", code: "AR-180", name: "アーム部品 L180", category: "アーム", unit: UNIT.piece, bom: [["mat-08", 1.1]], steps: MILLED_PLAIN, factor: 1.1, margin: 0.33, leadTimeDays: 9, location: LOC.products1F, lots: [30, 50, 80] },
  { id: "prd-31", code: "TB-045", name: "テンションボルト M16", category: "ピン", unit: UNIT.piece, bom: [["mat-09", 0.2]], steps: ["prep", "cut", "turn", "drill", "surf", "insp", "pack"], factor: 0.5, margin: 0.33, leadTimeDays: 7, location: LOC.products2F, lots: [200, 300, 500] },
  { id: "prd-32", code: "PP-340", name: "プッシャープレート", category: "プレート", unit: UNIT.piece, bom: [["mat-16", 0.5]], steps: MILLED_PLAIN, factor: 0.8, margin: 0.34, leadTimeDays: 7, location: LOC.products2F, lots: [50, 100, 150] },
  { id: "prd-33", code: "KT-110", name: "金型用パンチ SKD11", category: "金型部品", unit: UNIT.piece, bom: [["mat-23", 0.3]], steps: ["prep", "cut", "turn", "mill", "surf", "insp", "pack"], factor: 1.5, margin: 0.4, leadTimeDays: 12, location: LOC.products2F, lots: [10, 20, 30] },
  { id: "prd-34", code: "CT-034", name: "スリーブチューブ φ34", category: "シリンダー部品", unit: UNIT.bar, bom: [["mat-24", 0.3]], steps: TURNED_DRILLED, factor: 0.6, margin: 0.33, leadTimeDays: 7, location: LOC.products2F, lots: [100, 150, 200] },
  { id: "prd-35", code: "VS-030", name: "バルブステム SUS410", category: "ステンレス部品", unit: UNIT.piece, bom: [["mat-15", 0.35]], steps: ["prep", "cut", "turn", "drill", "surf", "insp", "pack"], factor: 0.9, margin: 0.35, leadTimeDays: 9, location: LOC.products2F, lots: [50, 80, 100] },
  { id: "prd-36", code: "SP-500", name: "試作ブラケット（設計変更前）", category: "アルミ部品", unit: UNIT.piece, bom: [["mat-16", 0.4]], steps: MILLED_PLAIN, factor: 0.9, margin: 0.3, leadTimeDays: 7, location: LOC.products2F, lots: [10], rev: "A" },
];

/** 使用停止の製品（設計変更で AL-220 に置き換え） */
const INACTIVE_PRODUCTS = new Set(["prd-36"]);

function routingOf(row: ProductRow): RoutingStep[] {
  return row.steps.map((s) => {
    const processId = STEP_PROCESS[s];
    const base = PROCESS_BASE[processId]!;
    // 準備・梱包は製品による差が小さいので係数を弱める
    const f = s === "prep" || s === "pack" ? Math.sqrt(row.factor) : row.factor;
    return {
      processId,
      setupMinutes: Math.round(base.setup * (0.8 + 0.4 * Math.min(row.factor, 2) / 2)),
      minutesPerUnit: Math.round(base.perUnit * f * 100) / 100,
    };
  });
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

function roundPrice(value: number): number {
  if (value < 1000) return Math.round(value / 10) * 10;
  if (value < 10000) return Math.round(value / 50) * 50;
  return Math.round(value / 100) * 100;
}

/** 間接費の配賦率 */
const OVERHEAD_RATE = 0.25;

/** 標準原価 = 材料費 + 加工費（チャージ×標準時間）+ 段取費（代表ロットで按分）+ 間接費 */
function standardCostOf(row: ProductRow, materials: Map<string, number>, routing: RoutingStep[]): number {
  const material = row.bom.reduce((s, [id, qty]) => s + (materials.get(id) ?? 0) * qty, 0);
  const lot = median(row.lots);
  const processing = routing.reduce((s, r) => {
    const charge = PROCESS_CHARGE[r.processId]! / 60;
    return s + r.minutesPerUnit * charge + (r.setupMinutes * charge) / lot;
  }, 0);
  return Math.round(((material + processing) * (1 + OVERHEAD_RATE)) / 10) * 10;
}

export function buildProducts(at: ISODateTime): Product[] {
  const materialPrices = new Map(MATERIAL_ROWS.map((m) => [m.id, m.price]));
  return PRODUCT_ROWS.map((r) => {
    const routing = routingOf(r);
    const standardCost = standardCostOf(r, materialPrices, routing);
    const bom: BomLine[] = r.bom.map(([materialId, quantityPerUnit]) => ({ materialId, quantityPerUnit }));
    return {
      ...audited(r.id, at),
      code: r.code,
      name: r.name,
      category: r.category,
      drawingNo: `TW-${r.code.replace("-", "")}-${r.rev ?? "A"}`,
      unitId: r.unit,
      standardPrice: roundPrice(standardCost / (1 - r.margin)),
      standardCost,
      bom,
      routing,
      locationId: r.location,
      safetyStock: r.safetyStock ?? 0,
      leadTimeDays: r.leadTimeDays,
      note: INACTIVE_PRODUCTS.has(r.id) ? "設計変更により AL-220 に切り替え。新規の受注は受けない" : "",
      active: !INACTIVE_PRODUCTS.has(r.id),
    };
  });
}

/** 業務シミュレーションで使う、製品ごとの受注数量の候補 */
export const PRODUCT_LOTS: Record<string, number[]> = Object.fromEntries(PRODUCT_ROWS.map((r) => [r.id, r.lots]));
