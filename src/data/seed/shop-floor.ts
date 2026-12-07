import { closeProductionOrder, receiveFinishedGoods, setStepCompleted } from "@/services/production";
import { registerWorkRecord } from "@/services/work";
import { lineFulfillment } from "@/selectors/sales";
import { buildStepActualsIndex, completedQtyOf, materialIssuedOf, receivableQtyOf, stepActualsOf, type StepActuals } from "@/selectors/production";
import type { ID, ISODate } from "@/types/common";
import type { Product } from "@/types/masters";
import type { Priority, ProductionOrder } from "@/types/transactions";
import { STAFF } from "../masters/organization";
import { PRC } from "../masters/settings-masters";
import { minutesToTime, type SimContext } from "./context";
import { DEFECT_MEMOS, WORK_MEMOS } from "./profiles";
import type { DayPlan } from "./workforce";

const LUNCH_START = 12 * 60;
const LUNCH_END = 13 * 60;
const PRIORITY_RANK: Record<Priority, number> = { urgent: 0, high: 1, normal: 2, low: 3 };

interface WorkerSlot {
  employeeId: ID;
  departmentId: ID;
  free: number;
  end: number;
}

/** 昼休みを除いた作業可能な分数 */
function workMinutesBetween(from: number, to: number): number {
  if (to <= from) return 0;
  const lunch = Math.max(0, Math.min(to, LUNCH_END) - Math.max(from, LUNCH_START));
  return to - from - lunch;
}

/** 昼休みにかかる開始時刻は昼休み明けにずらす */
function normalizeStart(minute: number): number {
  return minute >= LUNCH_START && minute < LUNCH_END ? LUNCH_END : minute;
}

/** 開始時刻から作業分数だけ進めた終了時刻（昼休みをまたぐ） */
function addWorkMinutes(start: number, minutes: number): number {
  if (start < LUNCH_START && start + minutes > LUNCH_START) return start + minutes + (LUNCH_END - LUNCH_START);
  return start + minutes;
}

function lunchOverlap(start: number, end: number): number {
  return Math.max(0, Math.min(end, LUNCH_END) - Math.max(start, LUNCH_START));
}

/** 受注の確定納期（見込生産は完了予定日） */
function dueDateOf(sim: SimContext, order: ProductionOrder): ISODate {
  if (order.salesOrderId && order.salesOrderLineId) {
    const so = sim.db.salesOrders.find((s) => s.id === order.salesOrderId);
    const line = so?.lines.find((l) => l.id === order.salesOrderLineId);
    if (line) return line.confirmedDate;
  }
  return order.plannedEnd;
}

interface Candidate {
  order: ProductionOrder;
  product: Product;
  due: ISODate;
}

/**
 * 1日の現場作業を再現する。
 * 優先度と納期の順に、各工程の担当部署の作業者が空いた時間で作業し、作業実績を登録する。
 * 工程はロット単位で進め、前の工程が終わってから次の工程に入る。
 */
export function runShopFloor(sim: SimContext, date: ISODate, plans: Map<ID, DayPlan>): Map<ID, number> {
  const { db, rng } = sim;
  const lastWorkEnd = new Map<ID, number>();
  const processDept = new Map(db.processes.map((p) => [p.id, p.departmentId]));

  const candidates: Candidate[] = db.productionOrders
    .filter((o) => o.status === "released" || o.status === "in_progress")
    .map((order) => ({ order, product: db.products.find((p) => p.id === order.productId)!, due: dueDateOf(sim, order) }))
    .filter((c) => c.product.bom.length === 0 || materialIssuedOf(db, c.order.id))
    .sort(
      (a, b) =>
        PRIORITY_RANK[a.order.priority] - PRIORITY_RANK[b.order.priority] ||
        a.due.localeCompare(b.due) ||
        a.order.number.localeCompare(b.order.number),
    );
  if (candidates.length === 0) return lastWorkEnd;

  const slots: WorkerSlot[] = [];
  const productionDepts = new Set(processDept.values());
  for (const plan of plans.values()) {
    if (!productionDepts.has(plan.employee.departmentId)) continue;
    if (plan.clockIn === null || plan.availableTo <= plan.availableFrom) continue;
    slots.push({ employeeId: plan.employee.id, departmentId: plan.employee.departmentId, free: plan.availableFrom, end: plan.availableTo });
  }

  /** 工程ごとの実績（1日の中で登録のたびに更新する） */
  const actualsIndex = buildStepActualsIndex(db.workRecords);
  const actualsOf = (stepId: ID): StepActuals => actualsIndex.get(stepId) ?? { goodQty: 0, defectQty: 0, workMinutes: 0, records: 0 };
  /** 生産指示ごとの、今の工程に入れる時刻 */
  const readyAt = new Map<ID, number>();
  /** 工程ごとの作業中の時間帯（同じ工程に同時に入れるのは2人まで） */
  const busy = new Map<ID, [number, number][]>();

  const activeStep = (order: ProductionOrder) => {
    const index = order.steps.findIndex((s) => s.status !== "completed");
    if (index < 0) return null;
    const step = order.steps[index]!;
    if (step.status === "on_hold") return null;
    const input = index === 0 ? order.quantity : actualsOf(order.steps[index - 1]!.id).goodQty;
    const actuals = actualsOf(step.id);
    return { index, step, input, actuals, remaining: input - actuals.goodQty - actuals.defectQty };
  };

  for (let guard = 0; guard < 400; guard++) {
    const open = slots.filter((s) => s.end - s.free >= 20);
    if (open.length === 0) break;
    const worker = open.reduce((a, b) => (b.free < a.free ? b : a));
    const t = normalizeStart(worker.free);

    let chosen: { c: Candidate; info: NonNullable<ReturnType<typeof activeStep>> } | null = null;
    let nextReady = Infinity;
    for (const c of candidates) {
      if (c.order.status !== "released" && c.order.status !== "in_progress") continue;
      const info = activeStep(c.order);
      if (!info || info.remaining <= 0) continue;
      if (processDept.get(info.step.processId) !== worker.departmentId) continue;
      const ready = readyAt.get(c.order.id) ?? 0;
      if (ready > t) {
        nextReady = Math.min(nextReady, ready);
        continue;
      }
      const concurrent = (busy.get(info.step.id) ?? []).filter(([s, e]) => s <= t && t < e).length;
      const routing = c.product.routing[info.index];
      const remainingMinutes = (routing?.minutesPerUnit ?? 1) * info.remaining;
      if (concurrent >= (remainingMinutes > 360 ? 2 : 1)) continue;
      chosen = { c, info };
      break;
    }

    if (!chosen) {
      worker.free = nextReady < worker.end ? nextReady : worker.end;
      continue;
    }

    const { c, info } = chosen;
    const routing = c.product.routing[info.index]!;
    const available = workMinutesBetween(t, worker.end);
    const efficiency = 0.92 + rng.next() * 0.28;
    const setup = info.actuals.records === 0 && !(busy.get(info.step.id)?.length) ? Math.round(routing.setupMinutes * efficiency) : 0;
    const perUnit = routing.minutesPerUnit * efficiency;
    const maxUnits = Math.floor((available - setup) / perUnit);
    if (maxUnits <= 0 && (setup === 0 || available < setup)) {
      worker.free = worker.end;
      continue;
    }
    const units = Math.max(0, Math.min(info.remaining, maxUnits));
    const minutes = Math.max(10, setup + Math.ceil(units * perUnit));
    const end = Math.min(addWorkMinutes(t, minutes), worker.end);

    let defect = 0;
    const defectMemos = DEFECT_MEMOS[info.step.processId];
    if (defectMemos && units >= 5) {
      const rate = info.step.processId === PRC.inspection ? 0.04 : 0.02;
      if (rng.chance(rate)) defect = Math.min(units, rng.int(1, units >= 100 ? 3 : 2));
    }
    let memo = "";
    if (defect > 0) memo = rng.pick(defectMemos!);
    else if (units === 0) memo = "段取り";
    else if (rng.chance(0.05)) memo = rng.pick(WORK_MEMOS);

    sim.run(
      registerWorkRecord,
      {
        date,
        employeeId: worker.employeeId,
        productionOrderId: c.order.id,
        stepId: info.step.id,
        startTime: minutesToTime(t),
        endTime: minutesToTime(end),
        breakMinutes: lunchOverlap(t, end),
        goodQty: units - defect,
        defectQty: defect,
        memo,
      },
      date,
      "17:40",
      worker.employeeId,
    );
    const prev = actualsOf(info.step.id);
    actualsIndex.set(info.step.id, {
      goodQty: prev.goodQty + units - defect,
      defectQty: prev.defectQty + defect,
      workMinutes: prev.workMinutes + (end - t - lunchOverlap(t, end)),
      records: prev.records + 1,
    });
    lastWorkEnd.set(worker.employeeId, Math.max(lastWorkEnd.get(worker.employeeId) ?? 0, end));
    busy.set(info.step.id, [...(busy.get(info.step.id) ?? []), [t, end]]);
    worker.free = end + (rng.chance(0.5) ? 0 : 5);

    // 前の工程から受け取った数をすべて加工したら工程を終える（不良で計画数に届かない場合は手動で完了）
    const after = actualsOf(info.step.id);
    if (after.goodQty + after.defectQty >= info.input) {
      if (info.step.status !== "completed") {
        sim.run(setStepCompleted, { productionOrderId: c.order.id, stepId: info.step.id, completed: true }, date, "17:40", worker.employeeId);
      }
      const stepEnd = Math.max(...(busy.get(info.step.id) ?? []).map(([, e]) => e));
      readyAt.set(c.order.id, stepEnd);
    }
  }
  return lastWorkEnd;
}

/**
 * 完成品入庫。最終工程の良品のうち未入庫の数を入庫する。
 * 不良で計画数に届かないまま全工程が終わった指示は、生産完了で締める（不足分は翌日以降に追加手配）。
 */
export function receiveCompletedGoods(sim: SimContext, date: ISODate): void {
  const { db } = sim;
  for (const order of db.productionOrders) {
    if (order.status !== "released" && order.status !== "in_progress") continue;
    const completed = completedQtyOf(db, order.id);
    const receivable = receivableQtyOf(order, (id) => stepActualsOf(db, id), completed);
    const product = db.products.find((p) => p.id === order.productId)!;
    if (receivable > 0) {
      sim.run(
        receiveFinishedGoods,
        { productionOrderId: order.id, quantity: receivable, date, locationId: product.locationId },
        date,
        "17:50",
        STAFF.finishingLeader,
      );
    }
    // 入庫で完了になっていなければ（不良で数量不足）締める。status は receiveFinishedGoods の中で変わる
    const status = order.status as ProductionOrder["status"];
    if (status !== "completed" && order.steps.every((s) => s.status === "completed")) {
      const defects = order.steps.reduce((sum, s) => sum + stepActualsOf(db, s.id).defectQty, 0);
      const line = order.salesOrderLineId ? db.salesOrders.find((o) => o.id === order.salesOrderId)?.lines.find((l) => l.id === order.salesOrderLineId) : undefined;
      const covered = !line || lineFulfillment(db, line).unarrangedQty <= 0;
      const reason = !line
        ? `工程内不良 ${defects} 個のため計画数に届かず完了`
        : covered
          ? `工程内不良 ${defects} 個（予備で対応し、受注数は確保済み）`
          : `工程内不良 ${defects} 個のため数量不足。不足分は追加で手配`;
      sim.run(closeProductionOrder, { id: order.id, reason }, date, "17:55", order.managerId ?? STAFF.planners[0]);
    }
  }
}
