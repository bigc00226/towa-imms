import { roundQty } from "@/lib/calculations/money";
import type { ID, ISODate } from "@/types/common";
import type { Database } from "@/types/database";
import type { ProcessStep, ProductionOrder, WorkRecord } from "@/types/transactions";
import { memoByDb } from "./memo";
import {
  buildCompletedIndex,
  buildStepActualsIndex,
  currentStepOf,
  progressOfOrder,
  progressOfStep,
  receivableQtyOf,
  stepTimeOf,
  type StepActuals,
} from "./production";

/**
 * 生産管理・工数管理の画面で使う集計。
 * どれも業務データが変わるまで結果を使い回す（memoByDb）。
 */

const EMPTY: StepActuals = { goodQty: 0, defectQty: 0, workMinutes: 0, records: 0 };

export const stepActualsIndex = memoByDb((db: Database) => buildStepActualsIndex(db.workRecords));
export const completedIndex = memoByDb((db: Database) => buildCompletedIndex(db));
export const materialIssuedIndex = memoByDb((db: Database): Set<ID> => {
  const set = new Set<ID>();
  for (const tx of db.inventoryTransactions) if (tx.type === "consumption" && tx.refId) set.add(tx.refId);
  return set;
});

export function isOpenProduction(order: Pick<ProductionOrder, "status">): boolean {
  return order.status !== "completed" && order.status !== "cancelled";
}

/** 生産指示が遅れているか（完了予定日を過ぎて完了していない） */
export function isProductionDelayed(order: Pick<ProductionOrder, "status" | "plannedEnd">, today: ISODate): boolean {
  return isOpenProduction(order) && order.plannedEnd < today;
}

/** 工程が遅れているか（完了予定日時を過ぎて完了していない） */
export function isStepDelayed(step: Pick<ProcessStep, "status" | "plannedEnd">, today: ISODate): boolean {
  return step.status !== "completed" && step.plannedEnd.slice(0, 10) < today;
}

export interface ProductionOrderRow {
  order: ProductionOrder;
  productName: string;
  productCode: string;
  unit: string;
  /** 受注番号と顧客（見込生産なら空） */
  salesOrderNumber: string;
  customerName: string;
  /** 受注明細の確定納期 */
  dueDate: ISODate | null;
  progress: number;
  completedQty: number;
  goodQty: number;
  defectQty: number;
  actualMinutes: number;
  standardMinutes: number;
  currentStep: ProcessStep | undefined;
  currentProcessName: string;
  materialIssued: boolean;
  receivableQty: number;
  delayed: boolean;
  managerName: string;
}

export const productionOrderRows = memoByDb((db: Database, today: ISODate): ProductionOrderRow[] => {
  const actuals = stepActualsIndex(db);
  const completed = completedIndex(db);
  const issued = materialIssuedIndex(db);
  const products = new Map(db.products.map((p) => [p.id, p]));
  const units = new Map(db.units.map((u) => [u.id, u.name]));
  const processName = new Map(db.processes.map((p) => [p.id, p.name]));
  const employeeName = new Map(db.employees.map((e) => [e.id, e.name]));
  const customers = new Map(db.customers.map((c) => [c.id, c.shortName || c.name]));
  const salesOrders = new Map(db.salesOrders.map((o) => [o.id, o]));
  const actualsOf = (id: ID) => actuals.get(id) ?? EMPTY;
  return db.productionOrders.map((order) => {
    const product = products.get(order.productId);
    const so = order.salesOrderId ? salesOrders.get(order.salesOrderId) : undefined;
    const line = so?.lines.find((l) => l.id === order.salesOrderLineId);
    const last = order.steps[order.steps.length - 1];
    const current = isOpenProduction(order) ? currentStepOf(order) : undefined;
    let defect = 0;
    let minutes = 0;
    for (const s of order.steps) {
      const a = actualsOf(s.id);
      defect += a.defectQty;
      minutes += a.workMinutes;
    }
    const completedQty = completed.get(order.id) ?? 0;
    return {
      order,
      productName: product?.name ?? "",
      productCode: product?.code ?? "",
      unit: units.get(product?.unitId ?? "") ?? "",
      salesOrderNumber: so?.number ?? "",
      customerName: so ? (customers.get(so.customerId) ?? "") : "",
      dueDate: line?.confirmedDate ?? null,
      progress: progressOfOrder(order, actualsOf),
      completedQty,
      goodQty: last ? actualsOf(last.id).goodQty : 0,
      defectQty: defect,
      actualMinutes: minutes,
      standardMinutes: order.steps.reduce((s, x) => s + x.standardMinutes, 0),
      currentStep: current,
      currentProcessName: current ? (processName.get(current.processId) ?? "") : "",
      materialIssued: issued.has(order.id),
      receivableQty: isOpenProduction(order) ? receivableQtyOf(order, actualsOf, completedQty) : 0,
      delayed: isProductionDelayed(order, today),
      managerName: order.managerId ? (employeeName.get(order.managerId) ?? "") : "",
    };
  });
});

export interface StepRow {
  order: ProductionOrder;
  step: ProcessStep;
  index: number;
  productName: string;
  processName: string;
  assigneeName: string;
  actuals: StepActuals;
  progress: number;
  /** 前の工程の良品数（最初の工程は生産数量）。この工程で作業できる数の上限 */
  availableQty: number;
  /** 最初の未完了工程か */
  isCurrent: boolean;
  delayed: boolean;
  /** 作業中の作業者（現場の作業開始で登録された人） */
  workingNames: string[];
}

/** 進行中（計画・指示済み・生産中・中断）の生産指示の、全工程の行 */
export const activeStepRows = memoByDb((db: Database, today: ISODate): StepRow[] => {
  const actuals = stepActualsIndex(db);
  const productName = new Map(db.products.map((p) => [p.id, p.name]));
  const processName = new Map(db.processes.map((p) => [p.id, p.name]));
  const employeeName = new Map(db.employees.map((e) => [e.id, e.name]));
  const working = new Map<ID, string[]>();
  for (const s of db.workSessions) working.set(s.stepId, [...(working.get(s.stepId) ?? []), employeeName.get(s.employeeId) ?? ""]);
  const rows: StepRow[] = [];
  for (const order of db.productionOrders) {
    if (!isOpenProduction(order)) continue;
    const current = currentStepOf(order);
    let available = order.quantity;
    order.steps.forEach((step, index) => {
      const a = actuals.get(step.id) ?? EMPTY;
      rows.push({
        order,
        step,
        index,
        productName: productName.get(order.productId) ?? "",
        processName: processName.get(step.processId) ?? "",
        assigneeName: step.assigneeId ? (employeeName.get(step.assigneeId) ?? "") : "",
        actuals: a,
        progress: progressOfStep(step, a),
        availableQty: available,
        isCurrent: current?.id === step.id,
        delayed: order.status !== "on_hold" && isStepDelayed(step, today),
        workingNames: working.get(step.id) ?? [],
      });
      available = a.goodQty;
    });
  }
  return rows;
});

/* ───────── 作業実績 ───────── */

export interface WorkRecordRow {
  record: WorkRecord;
  employeeName: string;
  departmentId: ID | null;
  departmentName: string;
  orderNumber: string;
  productId: ID | null;
  productName: string;
  processName: string;
  stepSeq: number;
  /** 標準時間（出来高）= 良品数 × 1個あたりの時間 ＋ その工程の最初の実績なら段取時間 */
  earnedMinutes: number;
}

export const workRecordRows = memoByDb((db: Database): WorkRecordRow[] => {
  const employees = new Map(db.employees.map((e) => [e.id, e]));
  const departments = new Map(db.departments.map((d) => [d.id, d.name]));
  const orders = new Map(db.productionOrders.map((o) => [o.id, o]));
  const productName = new Map(db.products.map((p) => [p.id, p.name]));
  const processName = new Map(db.processes.map((p) => [p.id, p.name]));
  // 工程ごとに最初の実績を決める（段取時間はその実績に含める）
  const firstOfStep = new Map<ID, WorkRecord>();
  for (const r of db.workRecords) {
    const cur = firstOfStep.get(r.stepId);
    if (!cur || r.date + r.startTime < cur.date + cur.startTime) firstOfStep.set(r.stepId, r);
  }
  return db.workRecords.map((record) => {
    const employee = employees.get(record.employeeId);
    const order = orders.get(record.productionOrderId);
    const index = order ? order.steps.findIndex((s) => s.id === record.stepId) : -1;
    const step = order && index >= 0 ? order.steps[index] : undefined;
    let earned = 0;
    if (order && step) {
      const t = stepTimeOf(db, order, step, index);
      earned = record.goodQty * t.minutesPerUnit + (firstOfStep.get(step.id)?.id === record.id ? t.setupMinutes : 0);
    }
    return {
      record,
      employeeName: employee?.name ?? "",
      departmentId: employee?.departmentId ?? null,
      departmentName: employee ? (departments.get(employee.departmentId) ?? "") : "",
      orderNumber: order?.number ?? "",
      productId: order?.productId ?? null,
      productName: order ? (productName.get(order.productId) ?? "") : "",
      processName: processName.get(record.processId) ?? "",
      stepSeq: step?.seq ?? 0,
      earnedMinutes: Math.round(earned),
    };
  });
});

export type WorkSummaryGroup = "employee" | "process" | "department" | "product" | "order";

export interface WorkSummaryRow {
  key: ID;
  name: string;
  /** 補足（社員なら部署、生産指示なら製品） */
  sub: string;
  records: number;
  minutes: number;
  earnedMinutes: number;
  goodQty: number;
  defectQty: number;
  /** 作業した日数（社員ごとの集計のときの稼働日） */
  days: number;
}

/** 期間の作業実績を、社員・工程・部署・製品・生産指示ごとに集計する */
export const workSummary = memoByDb((db: Database, from: ISODate, to: ISODate, group: WorkSummaryGroup): WorkSummaryRow[] => {
  const rows = workRecordRows(db);
  const map = new Map<ID, WorkSummaryRow & { dates: Set<string> }>();
  for (const r of rows) {
    const rec = r.record;
    if (rec.date < from || rec.date > to) continue;
    let key: ID;
    let name: string;
    let sub = "";
    switch (group) {
      case "employee":
        key = rec.employeeId;
        name = r.employeeName;
        sub = r.departmentName;
        break;
      case "process":
        key = rec.processId;
        name = r.processName;
        break;
      case "department":
        key = r.departmentId ?? "";
        name = r.departmentName || "（部署なし）";
        break;
      case "product":
        key = r.productId ?? "";
        name = r.productName;
        break;
      case "order":
        key = rec.productionOrderId;
        name = r.orderNumber;
        sub = r.productName;
        break;
    }
    const cur = map.get(key) ?? { key, name, sub, records: 0, minutes: 0, earnedMinutes: 0, goodQty: 0, defectQty: 0, days: 0, dates: new Set<string>() };
    cur.records += 1;
    cur.minutes += rec.workMinutes;
    cur.earnedMinutes += r.earnedMinutes;
    cur.goodQty += rec.goodQty;
    cur.defectQty += rec.defectQty;
    cur.dates.add(rec.date);
    map.set(key, cur);
  }
  return [...map.values()].map(({ dates, ...row }) => ({ ...row, days: dates.size }));
});

/** 期間の日別工数（グラフ用） */
export const dailyWorkMinutes = memoByDb((db: Database, from: ISODate, to: ISODate): { date: ISODate; minutes: number; earned: number }[] => {
  const map = new Map<ISODate, { minutes: number; earned: number }>();
  for (const r of workRecordRows(db)) {
    const d = r.record.date;
    if (d < from || d > to) continue;
    const cur = map.get(d) ?? { minutes: 0, earned: 0 };
    cur.minutes += r.record.workMinutes;
    cur.earned += r.earnedMinutes;
    map.set(d, cur);
  }
  return [...map.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, v]) => ({ date, ...v }));
});

/** 工程の作業実績（数量のつながりの確認用：その工程で作業できる残り） */
export function stepRemaining(order: ProductionOrder, stepId: ID, actualsOf: (id: ID) => StepActuals): { available: number; used: number; remaining: number } {
  let available = order.quantity;
  for (const s of order.steps) {
    const a = actualsOf(s.id);
    if (s.id === stepId) {
      const used = a.goodQty + a.defectQty;
      return { available, used, remaining: Math.max(0, roundQty(available - used)) };
    }
    available = a.goodQty;
  }
  return { available: 0, used: 0, remaining: 0 };
}
