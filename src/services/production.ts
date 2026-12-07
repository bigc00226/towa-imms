import { roundQty } from "@/lib/calculations/money";
import { standardMinutes } from "@/lib/calculations/progress";
import { hmToMinutes, minutesToHM } from "@/lib/calculations/time";
import { addBusinessDays, combineDateTime, isBusinessDay, parseDate, toISODate } from "@/lib/dates";
import { formatNumber, formatQty } from "@/lib/formatting";
import { nextNumber } from "@/lib/numbering";
import { stockOf } from "@/selectors/inventory";
import { completedQtyOf, materialIssuedOf, receivableQtyOf, stepActualsOf } from "@/selectors/production";
import { openPurchaseQtyOf } from "@/selectors/purchasing";
import { lineFulfillment } from "@/selectors/sales";
import type { ID, ISODate, ISODateTime } from "@/types/common";
import type { Database } from "@/types/database";
import type { Priority, ProcessStep, ProductionOrder, ProductionStatus } from "@/types/transactions";
import {
  DomainError,
  ensure,
  ensureInteger,
  ensurePositive,
  getOrThrow,
  newAudited,
  nowISO,
  touch,
  writeAudit,
  type Service,
  type ServiceContext,
} from "./core";
import { postInventory } from "./inventory";
import { allocateToLine } from "./sales";

export const PRODUCTION_STATUS_LABEL: Record<ProductionStatus, string> = {
  planned: "計画",
  released: "指示済み",
  in_progress: "生産中",
  completed: "完了",
  on_hold: "中断",
  cancelled: "取消",
};

export const PRIORITY_LABEL: Record<Priority, string> = { urgent: "特急", high: "高", normal: "通常", low: "低" };

/* ───────── 工程の日程計算 ───────── */

/** 就業時間帯（分）：8:30〜12:00、13:00〜17:30 */
const WORK_WINDOWS: [number, number][] = [
  [8 * 60 + 30, 12 * 60],
  [13 * 60, 17 * 60 + 30],
];
const MIN_STEP_MINUTES = 30;

interface Cursor {
  date: Date;
  minute: number;
}

function normalizeCursor(c: Cursor, holidays: ReadonlySet<string>): Cursor {
  let { date, minute } = c;
  for (;;) {
    if (!isBusinessDay(date, holidays)) {
      date = addBusinessDays(date, 0, holidays);
      minute = WORK_WINDOWS[0]![0];
      continue;
    }
    const window = WORK_WINDOWS.find(([, end]) => minute < end);
    if (!window) {
      date = addBusinessDays(date, 1, holidays);
      minute = WORK_WINDOWS[0]![0];
      continue;
    }
    if (minute < window[0]) minute = window[0];
    return { date, minute };
  }
}

function advance(c: Cursor, minutes: number, holidays: ReadonlySet<string>): Cursor {
  let cur = normalizeCursor(c, holidays);
  let remaining = minutes;
  while (remaining > 0) {
    const window = WORK_WINDOWS.find(([start, end]) => cur.minute >= start && cur.minute < end)!;
    const available = window[1] - cur.minute;
    if (remaining <= available) return { date: cur.date, minute: cur.minute + remaining };
    remaining -= available;
    cur = normalizeCursor({ date: cur.date, minute: window[1] }, holidays);
  }
  return cur;
}

function cursorToDateTime(c: Cursor): ISODateTime {
  return combineDateTime(toISODate(c.date), minutesToHM(c.minute));
}

/** 工程を開始日から順に就業時間へ割り付け、各工程の予定開始・完了日時を決める */
export function scheduleSteps(
  steps: { standardMinutes: number }[],
  startDate: ISODate,
  holidays: ReadonlySet<string>,
  startTime = "08:30",
): { plannedStart: ISODateTime; plannedEnd: ISODateTime }[] {
  let cursor: Cursor = normalizeCursor({ date: parseDate(startDate), minute: hmToMinutes(startTime) }, holidays);
  return steps.map((s) => {
    const start = normalizeCursor(cursor, holidays);
    const end = advance(start, Math.max(MIN_STEP_MINUTES, s.standardMinutes), holidays);
    cursor = end;
    return { plannedStart: cursorToDateTime(start), plannedEnd: cursorToDateTime(end) };
  });
}

/* ───────── 材料所要量 ───────── */

export interface MaterialRequirement {
  materialId: ID;
  required: number;
  stock: number;
  /** 発注残（入荷待ち） */
  onOrder: number;
  shortage: number;
}

export function materialRequirements(db: Database, productId: ID, quantity: number): MaterialRequirement[] {
  const product = db.products.find((p) => p.id === productId);
  if (!product) return [];
  return product.bom.map((b) => {
    const material = db.materials.find((m) => m.id === b.materialId);
    const required = roundQty(b.quantityPerUnit * quantity);
    const stock = material ? stockOf(db, "material", material.id, material.locationId) : 0;
    return {
      materialId: b.materialId,
      required,
      stock,
      onOrder: openPurchaseQtyOf(db, b.materialId),
      shortage: Math.max(0, roundQty(required - stock)),
    };
  });
}

/* ───────── 生産指示 ───────── */

export interface ProductionStepInput {
  id?: ID;
  processId: ID;
  assigneeId: ID | null;
  setupMinutes: number;
  minutesPerUnit: number;
  plannedStart?: ISODateTime;
  plannedEnd?: ISODateTime;
  note?: string;
}

export interface ProductionOrderInput {
  salesOrderId: ID | null;
  salesOrderLineId: ID | null;
  productId: ID;
  quantity: number;
  plannedStart: ISODate;
  plannedEnd: ISODate | null;
  departmentId: ID;
  managerId: ID | null;
  priority: Priority;
  note: string;
  /** 省略時は製品の標準工程から作る */
  steps?: ProductionStepInput[];
}

function holidaySet(db: Database): Set<string> {
  return new Set(db.settings.companyHolidays);
}

/** 工程の担当者の初期値（工程の担当部門の在籍者から、工程ごとに順番に割り当てる） */
export function defaultAssignee(db: Database, processId: ID, salt = 0): ID | null {
  const process = db.processes.find((p) => p.id === processId);
  if (!process) return null;
  const members = db.employees.filter((e) => e.active && e.departmentId === process.departmentId);
  if (members.length === 0) return null;
  return members[salt % members.length]!.id;
}

export function stepsFromRouting(db: Database, productId: ID): ProductionStepInput[] {
  const product = db.products.find((p) => p.id === productId);
  if (!product) return [];
  return product.routing.map((r, i) => ({
    processId: r.processId,
    assigneeId: defaultAssignee(db, r.processId, i),
    setupMinutes: r.setupMinutes,
    minutesPerUnit: r.minutesPerUnit,
  }));
}

function buildSteps(db: Database, ctx: ServiceContext, input: ProductionOrderInput): ProcessStep[] {
  const stepInputs = input.steps ?? stepsFromRouting(db, input.productId);
  ensure(stepInputs.length > 0, "工程を1つ以上設定してください（製品マスタに標準工程がありません）");
  const withMinutes = stepInputs.map((s) => {
    getOrThrow(db.processes, s.processId, "工程");
    return { ...s, standardMinutes: standardMinutes(s.setupMinutes, s.minutesPerUnit, input.quantity) };
  });
  const schedule = scheduleSteps(withMinutes, input.plannedStart, holidaySet(db));
  return withMinutes.map((s, i) => ({
    id: s.id ?? ctx.newId(),
    seq: (i + 1) * 10,
    processId: s.processId,
    assigneeId: s.assigneeId,
    plannedStart: s.plannedStart ?? schedule[i]!.plannedStart,
    plannedEnd: s.plannedEnd ?? schedule[i]!.plannedEnd,
    actualStart: null,
    actualEnd: null,
    plannedQty: input.quantity,
    standardMinutes: s.standardMinutes,
    status: "pending",
    manuallyCompleted: false,
    note: s.note ?? "",
  }));
}

/**
 * 受注に紐付く生産指示で、未手配数に上乗せできる予備の数（不良に備える分）。
 * 未手配数の5%（最低2個）まで。余った完成品は在庫になる。
 */
export function productionSpareAllowance(unarrangedQty: number): number {
  if (unarrangedQty <= 0) return 0;
  return Math.max(2, Math.ceil(unarrangedQty * 0.05));
}

function validateProductionInput(db: Database, input: ProductionOrderInput, excludeOrderId?: ID): void {
  const product = getOrThrow(db.products, input.productId, "製品");
  ensure(product.active, `${product.name} は使用停止中の製品です`);
  ensurePositive(input.quantity, "生産数量");
  ensureInteger(input.quantity, "生産数量");
  getOrThrow(db.departments, input.departmentId, "担当部署");
  if (input.plannedEnd) ensure(input.plannedEnd >= input.plannedStart, "完了予定日は開始予定日以降にしてください");
  if (input.salesOrderLineId) {
    const order = getOrThrow(db.salesOrders, input.salesOrderId, "受注");
    ensure(!order.cancelled, "取り消した受注からは生産指示を作成できません");
    const line = getOrThrow(order.lines, input.salesOrderLineId, "受注明細");
    ensure(line.productId === input.productId, "受注明細の製品と生産する製品が違います");
    const f = lineFulfillment(db, line);
    const own = excludeOrderId ? db.productionOrders.find((p) => p.id === excludeOrderId) : undefined;
    const ownOpen = own && own.status !== "completed" && own.status !== "cancelled" ? Math.max(0, own.quantity - completedQtyOf(db, own.id)) : 0;
    const base = roundQty(f.unarrangedQty + ownOpen);
    const spare = productionSpareAllowance(base);
    ensure(
      input.quantity <= base + spare + 1e-9,
      `生産数量が受注の未手配数（${formatNumber(base, 3)}）と予備（${formatNumber(spare)}）の合計を超えています。超える分は受注と紐付けない生産指示（見込生産）で作成してください`,
    );
  }
}

export const createProductionOrder: Service<ProductionOrderInput & { release?: boolean }, ID> = (db, input, ctx) => {
  validateProductionInput(db, input);
  const steps = buildSteps(db, ctx, input);
  const id = ctx.newId();
  const plannedEnd = input.plannedEnd ?? steps[steps.length - 1]!.plannedEnd.slice(0, 10);
  const order: ProductionOrder = {
    ...newAudited(ctx, id),
    number: nextNumber(db.counters, "productionOrder", ctx.now),
    salesOrderId: input.salesOrderLineId ? input.salesOrderId : null,
    salesOrderLineId: input.salesOrderLineId,
    productId: input.productId,
    quantity: input.quantity,
    plannedStart: input.plannedStart,
    plannedEnd,
    departmentId: input.departmentId,
    managerId: input.managerId,
    priority: input.priority,
    status: input.release ? "released" : "planned",
    steps,
    releasedAt: input.release ? nowISO(ctx) : null,
    completedAt: null,
    note: input.note.trim(),
  };
  db.productionOrders.push(order);
  const so = input.salesOrderId ? db.salesOrders.find((s) => s.id === input.salesOrderId) : undefined;
  writeAudit(db, ctx, {
    entityType: "productionOrder",
    entityId: id,
    entityLabel: order.number,
    action: "登録",
    summary: `生産指示を登録${so ? `（受注 ${so.number}）` : "（見込生産）"}${input.release ? "し、指示を発行" : ""}`,
  });
  return id;
};

export const updateProductionOrder: Service<ProductionOrderInput & { id: ID }, void> = (db, input, ctx) => {
  const order = getOrThrow(db.productionOrders, input.id, "生産指示");
  ensure(order.status !== "completed" && order.status !== "cancelled", "完了・取消の生産指示は編集できません");
  ensure(input.productId === order.productId, "製品は変更できません。取り消して作り直してください");
  ensure(input.salesOrderLineId === order.salesOrderLineId, "紐付ける受注は変更できません");
  validateProductionInput(db, input, order.id);

  const firstStep = order.steps[0];
  if (firstStep) {
    const a = stepActualsOf(db, firstStep.id);
    ensure(input.quantity >= a.goodQty + a.defectQty, `生産数量は最初の工程の実績数（${a.goodQty + a.defectQty}）以上にしてください`);
  }
  ensure(input.quantity >= completedQtyOf(db, order.id), "生産数量は完成入庫済みの数以上にしてください");

  const stepInputs = input.steps ?? order.steps.map((s) => ({ id: s.id, processId: s.processId, assigneeId: s.assigneeId, setupMinutes: 0, minutesPerUnit: 0, plannedStart: s.plannedStart, plannedEnd: s.plannedEnd, note: s.note }));
  for (const old of order.steps) {
    const kept = stepInputs.find((s) => s.id === old.id);
    const hasRecords = db.workRecords.some((r) => r.stepId === old.id);
    if (hasRecords) {
      ensure(kept, `作業実績がある工程（${db.processes.find((p) => p.id === old.processId)?.name ?? ""}）は削除できません`);
      ensure(kept.processId === old.processId, "作業実績がある工程は工程の種類を変更できません");
    }
  }
  const quantityChanged = input.quantity !== order.quantity;
  const startChanged = input.plannedStart !== order.plannedStart;
  // 工程を指定しない更新で数量が変わったら、標準工程の時間から工程ごとの標準時間を計算し直す
  const product = db.products.find((p) => p.id === order.productId);
  const minutesOf = (s: ProductionStepInput, old: ProcessStep | undefined, i: number): number => {
    if (input.steps) return standardMinutes(s.setupMinutes, s.minutesPerUnit, input.quantity);
    const routing = product?.routing[i];
    if (quantityChanged && routing && routing.processId === s.processId) return standardMinutes(routing.setupMinutes, routing.minutesPerUnit, input.quantity);
    return old?.standardMinutes ?? 0;
  };
  // 開始予定日か数量が変わり、まだ着手していなければ、工程の予定日時を割り付け直す
  const started = order.steps.some((s) => db.workRecords.some((r) => r.stepId === s.id));
  const reschedule = !input.steps && (startChanged || quantityChanged) && !started;
  const minutesList = stepInputs.map((s, i) => minutesOf(s, s.id ? order.steps.find((o) => o.id === s.id) : undefined, i));
  const schedule = reschedule ? scheduleSteps(minutesList.map((m) => ({ standardMinutes: m })), input.plannedStart, holidaySet(db)) : null;
  order.steps = stepInputs.map((s, i) => {
    const old = s.id ? order.steps.find((o) => o.id === s.id) : undefined;
    const minutes = minutesList[i]!;
    return {
      id: old?.id ?? ctx.newId(),
      seq: (i + 1) * 10,
      processId: s.processId,
      assigneeId: s.assigneeId,
      plannedStart: schedule?.[i]!.plannedStart ?? s.plannedStart ?? old?.plannedStart ?? `${input.plannedStart}T08:30`,
      plannedEnd: schedule?.[i]!.plannedEnd ?? s.plannedEnd ?? old?.plannedEnd ?? `${input.plannedStart}T17:30`,
      actualStart: old?.actualStart ?? null,
      actualEnd: old?.actualEnd ?? null,
      plannedQty: input.quantity,
      standardMinutes: minutes,
      status: old?.status ?? "pending",
      manuallyCompleted: old?.manuallyCompleted ?? false,
      note: s.note ?? old?.note ?? "",
    };
  });
  Object.assign(order, {
    quantity: input.quantity,
    plannedStart: input.plannedStart,
    plannedEnd: input.plannedEnd ?? (schedule ? order.steps[order.steps.length - 1]!.plannedEnd.slice(0, 10) : order.plannedEnd),
    departmentId: input.departmentId,
    managerId: input.managerId,
    priority: input.priority,
    note: input.note.trim(),
  });
  refreshStepStates(db, order);
  touch(order, ctx);
  writeAudit(db, ctx, {
    entityType: "productionOrder",
    entityId: order.id,
    entityLabel: order.number,
    action: "更新",
    summary: quantityChanged ? `生産指示を更新（数量 ${formatNumber(input.quantity)}）` : "生産指示を更新",
  });
};

export const releaseProductionOrder: Service<{ id: ID }, void> = (db, input, ctx) => {
  const order = getOrThrow(db.productionOrders, input.id, "生産指示");
  ensure(order.status === "planned", "計画中の生産指示だけを指示発行できます");
  order.status = "released";
  order.releasedAt = nowISO(ctx);
  touch(order, ctx);
  writeAudit(db, ctx, { entityType: "productionOrder", entityId: order.id, entityLabel: order.number, action: "指示発行", summary: "製造指示を発行しました" });
};

/** 材料出庫（製品1個あたりの使用量 × 生産数量を、材料の保管場所から払い出す） */
export const issueMaterials: Service<{ productionOrderId: ID; date: ISODate }, void> = (db, input, ctx) => {
  const order = getOrThrow(db.productionOrders, input.productionOrderId, "生産指示");
  ensure(order.status !== "completed" && order.status !== "cancelled", "完了・取消の生産指示には材料を出庫できません");
  ensure(order.status !== "on_hold", "中断中の生産指示には材料を出庫できません");
  ensure(!materialIssuedOf(db, order.id), "この生産指示の材料はすでに出庫しています");
  const reqs = materialRequirements(db, order.productId, order.quantity);
  ensure(reqs.length > 0, "製品マスタに使用材料が登録されていません");
  const short = reqs.filter((r) => r.shortage > 0);
  if (short.length > 0) {
    const names = short.map((r) => {
      const m = db.materials.find((x) => x.id === r.materialId);
      const unit = db.units.find((u) => u.id === m?.unitId)?.name ?? "";
      return `${m?.name ?? ""}（不足 ${formatQty(r.shortage, unit)}）`;
    });
    throw new DomainError(`材料の在庫が足りないため出庫できません：${names.join("、")}`);
  }
  for (const r of reqs) {
    const material = getOrThrow(db.materials, r.materialId, "材料");
    postInventory(db, ctx, {
      type: "consumption",
      itemType: "material",
      itemId: material.id,
      locationId: material.locationId,
      quantity: -r.required,
      refType: "production",
      refId: order.id,
      reason: `${order.number} 材料出庫`,
      date: input.date,
    });
  }
  if (order.status === "planned") {
    order.status = "released";
    order.releasedAt = nowISO(ctx);
  }
  touch(order, ctx);
  writeAudit(db, ctx, { entityType: "productionOrder", entityId: order.id, entityLabel: order.number, action: "材料出庫", summary: `材料 ${reqs.length} 品目を出庫しました` });
};

/** 作業実績から工程の状態と実績日時、生産指示のステータスを更新する */
export function refreshStepStates(db: Database, order: ProductionOrder): void {
  const own = db.workRecords.filter((r) => r.productionOrderId === order.id);
  for (const step of order.steps) {
    const records = own.filter((r) => r.stepId === step.id);
    const good = records.reduce((s, r) => s + r.goodQty, 0);
    const sorted = [...records].sort((a, b) => (a.date + a.startTime).localeCompare(b.date + b.startTime));
    const first = sorted[0];
    const lastEnd = [...records].sort((a, b) => (b.date + b.endTime).localeCompare(a.date + a.endTime))[0];
    step.actualStart = first ? combineDateTime(first.date, first.startTime) : null;
    if (step.status === "on_hold") continue;
    if (step.manuallyCompleted || (step.plannedQty > 0 && good >= step.plannedQty)) {
      step.status = "completed";
      step.actualEnd = lastEnd ? combineDateTime(lastEnd.date, lastEnd.endTime) : (step.actualEnd ?? null);
    } else {
      step.status = records.length > 0 ? "in_progress" : "pending";
      step.actualEnd = null;
    }
  }
  if (order.status === "released" && order.steps.some((s) => s.status !== "pending")) order.status = "in_progress";
}

export const setStepCompleted: Service<{ productionOrderId: ID; stepId: ID; completed: boolean }, void> = (db, input, ctx) => {
  const order = getOrThrow(db.productionOrders, input.productionOrderId, "生産指示");
  ensure(order.status !== "completed" && order.status !== "cancelled", "完了・取消の生産指示は変更できません");
  const step = getOrThrow(order.steps, input.stepId, "工程");
  const name = db.processes.find((p) => p.id === step.processId)?.name ?? "";
  if (input.completed) {
    ensure(step.status !== "completed", "この工程はすでに完了しています");
    ensure(stepActualsOf(db, step.id).records > 0, "作業実績がない工程は完了にできません。作業実績を登録してください");
    step.manuallyCompleted = true;
    if (step.status === "on_hold") step.status = "in_progress";
  } else {
    ensure(step.status === "completed", "完了していない工程です");
    const index = order.steps.indexOf(step);
    const next = order.steps[index + 1];
    ensure(!next || stepActualsOf(db, next.id).records === 0, "後の工程に実績があるため再開できません");
    step.manuallyCompleted = false;
    step.status = "in_progress";
  }
  refreshStepStates(db, order);
  touch(order, ctx);
  writeAudit(db, ctx, {
    entityType: "productionOrder",
    entityId: order.id,
    entityLabel: order.number,
    action: input.completed ? "工程完了" : "工程再開",
    summary: `工程 ${step.seq} ${name} を${input.completed ? "完了" : "再開"}にしました`,
  });
};

export const updateStepAssignment: Service<
  { productionOrderId: ID; stepId: ID; assigneeId: ID | null; plannedStart: ISODateTime; plannedEnd: ISODateTime; note: string },
  void
> = (db, input, ctx) => {
  const order = getOrThrow(db.productionOrders, input.productionOrderId, "生産指示");
  ensure(order.status !== "completed" && order.status !== "cancelled", "完了・取消の生産指示は変更できません");
  const step = getOrThrow(order.steps, input.stepId, "工程");
  ensure(input.plannedEnd >= input.plannedStart, "完了予定日時は開始予定日時以降にしてください");
  if (input.assigneeId) getOrThrow(db.employees, input.assigneeId, "担当者");
  step.assigneeId = input.assigneeId;
  step.plannedStart = input.plannedStart;
  step.plannedEnd = input.plannedEnd;
  step.note = input.note.trim();
  touch(order, ctx);
  writeAudit(db, ctx, { entityType: "productionOrder", entityId: order.id, entityLabel: order.number, action: "工程変更", summary: `工程 ${step.seq} の担当・日程を変更` });
};

export const setProductionHold: Service<{ id: ID; hold: boolean; reason: string }, void> = (db, input, ctx) => {
  const order = getOrThrow(db.productionOrders, input.id, "生産指示");
  if (input.hold) {
    ensure(["planned", "released", "in_progress"].includes(order.status), "この生産指示は中断できません");
    ensure(input.reason.trim().length > 0, "中断理由を入力してください");
    order.note = [order.note, `【中断】${input.reason.trim()}`].filter(Boolean).join("\n");
    order.status = "on_hold";
  } else {
    ensure(order.status === "on_hold", "中断中の生産指示ではありません");
    order.status = order.releasedAt ? "released" : "planned";
    refreshStepStates(db, order);
  }
  touch(order, ctx);
  writeAudit(db, ctx, {
    entityType: "productionOrder",
    entityId: order.id,
    entityLabel: order.number,
    action: input.hold ? "中断" : "再開",
    summary: input.hold ? `生産を中断（${input.reason.trim()}）` : "生産を再開",
  });
};

export const cancelProductionOrder: Service<{ id: ID; reason: string }, void> = (db, input, ctx) => {
  const order = getOrThrow(db.productionOrders, input.id, "生産指示");
  ensure(order.status !== "completed" && order.status !== "cancelled", "完了・取消の生産指示は取り消せません");
  ensure(input.reason.trim().length > 0, "取消理由を入力してください");
  ensure(completedQtyOf(db, order.id) === 0, "完成入庫済みの生産指示は取り消せません。「生産完了」で締めてください");
  order.status = "cancelled";
  order.note = [order.note, `【取消】${input.reason.trim()}`].filter(Boolean).join("\n");
  touch(order, ctx);
  writeAudit(db, ctx, { entityType: "productionOrder", entityId: order.id, entityLabel: order.number, action: "取消", summary: `生産指示を取消（${input.reason.trim()}）` });
};

/** 完成品入庫。受注と紐付く生産指示なら、その受注明細へ自動で引き当てる */
export const receiveFinishedGoods: Service<{ productionOrderId: ID; quantity: number; date: ISODate; locationId: ID }, { allocated: number }> = (
  db,
  input,
  ctx,
) => {
  const order = getOrThrow(db.productionOrders, input.productionOrderId, "生産指示");
  ensure(order.status === "in_progress" || order.status === "released", "生産中の指示だけ完成入庫できます");
  ensurePositive(input.quantity, "入庫数");
  ensureInteger(input.quantity, "入庫数");
  const completed = completedQtyOf(db, order.id);
  const receivable = receivableQtyOf(order, (id) => stepActualsOf(db, id), completed);
  ensure(receivable > 0, "最終工程の良品がまだありません。作業実績を登録してください");
  ensure(input.quantity <= receivable, `入庫数は最終工程の良品のうち未入庫の数（${formatNumber(receivable)}）以下にしてください`);
  const product = getOrThrow(db.products, order.productId, "製品");
  postInventory(db, ctx, {
    type: "completion",
    itemType: "product",
    itemId: product.id,
    locationId: input.locationId,
    quantity: input.quantity,
    unitPrice: product.standardCost,
    refType: "production",
    refId: order.id,
    reason: `${order.number} 完成入庫`,
    date: input.date,
  });
  let allocated = 0;
  if (order.salesOrderId && order.salesOrderLineId) {
    const so = db.salesOrders.find((s) => s.id === order.salesOrderId);
    const line = so?.lines.find((l) => l.id === order.salesOrderLineId);
    if (so && line && !so.cancelled) allocated = allocateToLine(db, line, input.quantity);
  }
  if (completed + input.quantity >= order.quantity) {
    order.status = "completed";
    order.completedAt = nowISO(ctx);
  }
  touch(order, ctx);
  writeAudit(db, ctx, {
    entityType: "productionOrder",
    entityId: order.id,
    entityLabel: order.number,
    action: "完成入庫",
    summary: `${product.name} を ${formatNumber(input.quantity)} 個入庫${allocated > 0 ? `（受注へ ${formatNumber(allocated)} 個引当）` : ""}${order.status === "completed" ? "・生産完了" : ""}`,
  });
  return { allocated };
};

/** 計画数に届かないまま生産を締める（不良などで不足した場合） */
export const closeProductionOrder: Service<{ id: ID; reason: string }, void> = (db, input, ctx) => {
  const order = getOrThrow(db.productionOrders, input.id, "生産指示");
  ensure(order.status === "in_progress" || order.status === "released", "生産中の指示だけを締められます");
  ensure(input.reason.trim().length > 0, "締める理由を入力してください");
  const completed = completedQtyOf(db, order.id);
  const receivable = receivableQtyOf(order, (id) => stepActualsOf(db, id), completed);
  ensure(receivable === 0, `完成入庫していない良品が ${formatNumber(receivable)} 個あります。先に完成入庫してください`);
  order.status = "completed";
  order.completedAt = nowISO(ctx);
  order.note = [order.note, `【生産完了（数量 ${formatNumber(completed)}/${formatNumber(order.quantity)}）】${input.reason.trim()}`].filter(Boolean).join("\n");
  touch(order, ctx);
  writeAudit(db, ctx, { entityType: "productionOrder", entityId: order.id, entityLabel: order.number, action: "生産完了", summary: `完成 ${formatNumber(completed)}/${formatNumber(order.quantity)} で生産を締めました（${input.reason.trim()}）` });
};
