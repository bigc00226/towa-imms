import { roundQty } from "@/lib/calculations/money";
import { stepProgress, weightedProgress } from "@/lib/calculations/progress";
import type { ID } from "@/types/common";
import type { Database } from "@/types/database";
import type { ProcessStep, ProductionOrder, WorkRecord } from "@/types/transactions";

export interface StepActuals {
  goodQty: number;
  defectQty: number;
  workMinutes: number;
  records: number;
}

const EMPTY_ACTUALS: StepActuals = { goodQty: 0, defectQty: 0, workMinutes: 0, records: 0 };

/** 工程ごとの実績（作業実績の合計） */
export function buildStepActualsIndex(records: readonly WorkRecord[]): Map<ID, StepActuals> {
  const map = new Map<ID, StepActuals>();
  for (const r of records) {
    const cur = map.get(r.stepId) ?? { ...EMPTY_ACTUALS };
    cur.goodQty += r.goodQty;
    cur.defectQty += r.defectQty;
    cur.workMinutes += r.workMinutes;
    cur.records += 1;
    map.set(r.stepId, cur);
  }
  return map;
}

export function stepActualsOf(db: Pick<Database, "workRecords">, stepId: ID): StepActuals {
  const result = { ...EMPTY_ACTUALS };
  for (const r of db.workRecords) {
    if (r.stepId !== stepId) continue;
    result.goodQty += r.goodQty;
    result.defectQty += r.defectQty;
    result.workMinutes += r.workMinutes;
    result.records += 1;
  }
  return result;
}

/** 生産指示ごとの完成入庫数（入出庫台帳の完成入庫の合計） */
export function buildCompletedIndex(db: Pick<Database, "inventoryTransactions">): Map<ID, number> {
  const map = new Map<ID, number>();
  for (const tx of db.inventoryTransactions) {
    if (tx.type === "completion" && tx.refId) map.set(tx.refId, roundQty((map.get(tx.refId) ?? 0) + tx.quantity));
  }
  return map;
}

export function completedQtyOf(db: Pick<Database, "inventoryTransactions">, productionOrderId: ID): number {
  let total = 0;
  for (const tx of db.inventoryTransactions) {
    if (tx.type === "completion" && tx.refId === productionOrderId) total += tx.quantity;
  }
  return roundQty(total);
}

/** 材料を出庫済みか */
export function materialIssuedOf(db: Pick<Database, "inventoryTransactions">, productionOrderId: ID): boolean {
  return db.inventoryTransactions.some((tx) => tx.type === "consumption" && tx.refId === productionOrderId);
}

/** 完成入庫できる数 = 最終工程の良品数 − 完成入庫済み数 */
export function receivableQtyOf(
  order: ProductionOrder,
  actualsOf: (stepId: ID) => StepActuals,
  completedQty: number,
): number {
  const last = order.steps[order.steps.length - 1];
  if (!last) return roundQty(order.quantity - completedQty);
  return Math.max(0, roundQty(actualsOf(last.id).goodQty - completedQty));
}

/** 工程の進捗率 */
export function progressOfStep(step: ProcessStep, actuals: StepActuals): number {
  return stepProgress(actuals.goodQty, step.plannedQty, step.status === "completed");
}

/** 生産指示全体の進捗率（計画工数で重み付け） */
export function progressOfOrder(order: ProductionOrder, actualsOf: (stepId: ID) => StepActuals): number {
  if (order.status === "completed") return 1;
  return weightedProgress(
    order.steps.map((s) => ({ progress: progressOfStep(s, actualsOf(s.id)), weight: s.standardMinutes })),
  );
}

/** 生産中の工程（最初の未完了工程） */
export function currentStepOf(order: ProductionOrder): ProcessStep | undefined {
  return order.steps.find((s) => s.status !== "completed");
}

/** 受注明細に対して生産中（未完成）の数 */
export function openProductionQtyForLine(
  db: Pick<Database, "productionOrders" | "inventoryTransactions">,
  salesOrderLineId: ID,
): number {
  let total = 0;
  for (const po of db.productionOrders) {
    if (po.salesOrderLineId !== salesOrderLineId) continue;
    if (po.status === "cancelled" || po.status === "completed") continue;
    total += Math.max(0, po.quantity - completedQtyOf(db, po.id));
  }
  return roundQty(total);
}

/**
 * 工程の段取時間・1個あたりの時間。
 * 登録時の値を使い、古い保存データでないときは製品の標準工程から補う（それもなければ計画工数を数量で割る）。
 */
export function stepTimeOf(
  db: Pick<Database, "products">,
  order: Pick<ProductionOrder, "productId">,
  step: ProcessStep,
  index: number,
): { setupMinutes: number; minutesPerUnit: number } {
  if (step.setupMinutes !== undefined && step.minutesPerUnit !== undefined) return { setupMinutes: step.setupMinutes, minutesPerUnit: step.minutesPerUnit };
  const routing = db.products.find((p) => p.id === order.productId)?.routing;
  const r = routing?.[index]?.processId === step.processId ? routing[index] : routing?.find((x) => x.processId === step.processId);
  if (r) return { setupMinutes: r.setupMinutes, minutesPerUnit: r.minutesPerUnit };
  return { setupMinutes: 0, minutesPerUnit: step.plannedQty > 0 ? Math.round((step.standardMinutes / step.plannedQty) * 100) / 100 : 0 };
}
