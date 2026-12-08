import { hmToMinutes, isValidTime, overlaps, workMinutes } from "@/lib/calculations/time";
import { toISODate, toLocalDateTime } from "@/lib/dates";
import { formatNumber } from "@/lib/formatting";
import { nextNumber } from "@/lib/numbering";
import { materialIssuedOf } from "@/selectors/production";
import { finishWorkSchema, startWorkSchema, workRecordSchema, type WorkRecordInput } from "@/lib/validation/production";
import type { ID, ISODate } from "@/types/common";
import type { Database } from "@/types/database";
import type { ProductionOrder, WorkRecord } from "@/types/transactions";
import {
  DomainError,
  ensure,
  ensureRef,
  getOrThrow,
  newAudited,
  parseInput,
  todayOf,
  touch,
  writeAudit,
  type Service,
} from "./core";
import { refreshStepStates } from "./production";

export type { WorkRecordInput };

/**
 * 工程の数量のつながりを確かめる。
 * 各工程の（良品＋不良）は、前の工程の良品数（最初の工程は生産数量）を超えられない。
 */
function validateStepChain(db: Database, order: ProductionOrder, records: readonly WorkRecord[]): void {
  const own = records.filter((r) => r.productionOrderId === order.id);
  let available = order.quantity;
  let previousName = "生産数量";
  for (const step of order.steps) {
    const rs = own.filter((r) => r.stepId === step.id);
    const good = rs.reduce((s, r) => s + r.goodQty, 0);
    const used = good + rs.reduce((s, r) => s + r.defectQty, 0);
    const name = db.processes.find((p) => p.id === step.processId)?.name ?? `工程${step.seq}`;
    if (used > available) {
      throw new DomainError(
        `${name} の実績数（良品＋不良 ${formatNumber(used)}）が、${previousName}（${formatNumber(available)}）を超えています`,
      );
    }
    available = good;
    previousName = `前工程「${name}」の良品数`;
  }
}

function validateRecordInput(db: Database, input: WorkRecordInput, today: ISODate, current?: WorkRecord): ProductionOrder {
  const excludeId = current?.id;
  ensureRef(db.employees, input.employeeId, "作業者", "employeeId", current?.employeeId, (name) => `${name} さんは在籍していないため登録できません`);
  const employee = db.employees.find((e) => e.id === input.employeeId)!;
  ensure(input.date <= today, "未来の日付の作業実績は登録できません", "date");
  ensure(isValidTime(input.startTime) && isValidTime(input.endTime), "開始・終了時刻を HH:mm の形で入力してください", "startTime");
  ensure(hmToMinutes(input.endTime) > hmToMinutes(input.startTime), "終了時刻は開始時刻より後にしてください", "endTime");
  ensure(workMinutes(input.startTime, input.endTime, input.breakMinutes) > 0, "休憩時間が作業時間より長くなっています", "breakMinutes");

  const order = getOrThrow(db.productionOrders, input.productionOrderId, "生産指示");
  ensure(order.status !== "planned", "指示発行前の生産指示には実績を登録できません。先に製造指示を発行してください");
  ensure(order.status !== "on_hold", "中断中の生産指示には実績を登録できません");
  ensure(order.status !== "cancelled", "取り消した生産指示には実績を登録できません");
  ensure(order.status !== "completed", "完了した生産指示には実績を登録できません");
  const step = getOrThrow(order.steps, input.stepId, "工程");
  ensure(step.status !== "on_hold", "保留中の工程には実績を登録できません", "stepId");
  const index = order.steps.indexOf(step);
  const product = db.products.find((p) => p.id === order.productId);
  if (index === 0 && (product?.bom.length ?? 0) > 0) {
    ensure(materialIssuedOf(db, order.id), "材料が出庫されていません。生産指示の画面で材料出庫をしてから登録してください", "productionOrderId");
  }

  const clash = db.workRecords.find(
    (r) =>
      r.id !== excludeId &&
      r.employeeId === input.employeeId &&
      r.date === input.date &&
      overlaps(r.startTime, r.endTime, input.startTime, input.endTime),
  );
  if (clash) {
    throw new DomainError(`${employee.name} さんの同じ時間帯の作業実績（${clash.number} ${clash.startTime}〜${clash.endTime}）があります`, { field: "startTime" });
  }
  return order;
}

export const registerWorkRecord: Service<WorkRecordInput, ID> = (db, raw, ctx) => {
  const input = parseInput(workRecordSchema, raw);
  const order = validateRecordInput(db, input, todayOf(ctx));
  const step = order.steps.find((s) => s.id === input.stepId)!;
  ensure(step.status !== "completed", "完了した工程です。追加で登録するときは工程を再開してください", "stepId");
  const id = ctx.newId();
  const record: WorkRecord = {
    ...newAudited(ctx, id),
    number: nextNumber(db.counters, "workRecord", new Date(`${input.date}T00:00:00`)),
    date: input.date,
    employeeId: input.employeeId,
    productionOrderId: order.id,
    stepId: step.id,
    processId: step.processId,
    startTime: input.startTime,
    endTime: input.endTime,
    breakMinutes: input.breakMinutes,
    workMinutes: workMinutes(input.startTime, input.endTime, input.breakMinutes),
    goodQty: input.goodQty,
    defectQty: input.defectQty,
    memo: input.memo,
  };
  validateStepChain(db, order, [...db.workRecords.filter((r) => r.productionOrderId === order.id), record]);
  db.workRecords.push(record);
  refreshStepStates(db, order);
  touch(order, ctx);
  const processName = db.processes.find((p) => p.id === step.processId)?.name ?? "";
  writeAudit(db, ctx, {
    entityType: "workRecord",
    entityId: id,
    entityLabel: record.number,
    action: "登録",
    summary: `${order.number} ${processName}：良品 ${record.goodQty}・不良 ${record.defectQty}（${record.workMinutes}分）`,
  });
  return id;
};

export const updateWorkRecord: Service<WorkRecordInput & { id: ID }, void> = (db, raw, ctx) => {
  const record = getOrThrow(db.workRecords, raw.id, "作業実績");
  const input = parseInput(workRecordSchema, raw);
  ensure(record.productionOrderId === input.productionOrderId && record.stepId === input.stepId, "生産指示・工程は変更できません。削除して登録し直してください", "stepId");
  const order = validateRecordInput(db, input, todayOf(ctx), record);
  ensure(order.status !== "completed", "完了した生産指示の作業実績は変更できません");
  const updated: WorkRecord = {
    ...record,
    date: input.date,
    employeeId: input.employeeId,
    startTime: input.startTime,
    endTime: input.endTime,
    breakMinutes: input.breakMinutes,
    workMinutes: workMinutes(input.startTime, input.endTime, input.breakMinutes),
    goodQty: input.goodQty,
    defectQty: input.defectQty,
    memo: input.memo,
  };
  validateStepChain(db, order, db.workRecords.map((r) => (r.id === record.id ? updated : r)));
  ensureCompletionCovered(db, order, db.workRecords.map((r) => (r.id === record.id ? updated : r)));
  const before = record.goodQty !== updated.goodQty || record.defectQty !== updated.defectQty ? `（良品 ${record.goodQty}→${updated.goodQty}・不良 ${record.defectQty}→${updated.defectQty}）` : "";
  Object.assign(record, updated);
  touch(record, ctx);
  refreshStepStates(db, order);
  touch(order, ctx);
  writeAudit(db, ctx, { entityType: "workRecord", entityId: record.id, entityLabel: record.number, action: "更新", summary: `作業実績を更新${before}` });
};

/** 完成入庫済みの数が、最終工程の良品数を超えないようにする */
function ensureCompletionCovered(db: Database, order: ProductionOrder, records: readonly WorkRecord[]): void {
  const last = order.steps[order.steps.length - 1];
  if (!last) return;
  let good = 0;
  for (const r of records) if (r.stepId === last.id) good += r.goodQty;
  const completed = db.inventoryTransactions
    .filter((t) => t.type === "completion" && t.refId === order.id)
    .reduce((s, t) => s + t.quantity, 0);
  ensure(good >= completed, `最終工程の良品数が完成入庫済みの数（${formatNumber(completed)}）を下回るため変更できません`);
}

export const deleteWorkRecord: Service<{ id: ID }, void> = (db, input, ctx) => {
  const record = getOrThrow(db.workRecords, input.id, "作業実績");
  const order = getOrThrow(db.productionOrders, record.productionOrderId, "生産指示");
  ensure(order.status !== "completed" && order.status !== "cancelled", "完了・取消の生産指示の作業実績は削除できません");
  const remaining = db.workRecords.filter((r) => r.id !== record.id);
  validateStepChain(db, order, remaining);
  ensureCompletionCovered(db, order, remaining);
  db.workRecords.splice(db.workRecords.indexOf(record), 1);
  refreshStepStates(db, order);
  touch(order, ctx);
  writeAudit(db, ctx, { entityType: "workRecord", entityId: record.id, entityLabel: record.number, action: "削除", summary: "作業実績を削除" });
};

/* ───────── 現場の作業開始・終了 ───────── */

export const startWork: Service<{ employeeId: ID; productionOrderId: ID; stepId: ID }, ID> = (db, raw, ctx) => {
  const input = parseInput(startWorkSchema, raw);
  ensureRef(db.employees, input.employeeId, "作業者", "employeeId", null, (name) => `${name} さんは在籍していないため作業を開始できません`);
  const employee = getOrThrow(db.employees, input.employeeId, "作業者");
  const active = db.workSessions.find((s) => s.employeeId === input.employeeId);
  if (active) {
    const order = db.productionOrders.find((o) => o.id === active.productionOrderId);
    throw new DomainError(`${employee.name} さんは作業中です（${order?.number ?? ""}）。先に作業を終了してください`);
  }
  const order = getOrThrow(db.productionOrders, input.productionOrderId, "生産指示");
  ensure(order.status === "released" || order.status === "in_progress", "指示済み・生産中の生産指示だけ作業を開始できます", "productionOrderId");
  const step = getOrThrow(order.steps, input.stepId, "工程");
  ensure(step.status !== "completed", "完了した工程です", "stepId");
  ensure(step.status !== "on_hold", "保留中の工程です", "stepId");
  const index = order.steps.indexOf(step);
  const product = db.products.find((p) => p.id === order.productId);
  if (index === 0 && (product?.bom.length ?? 0) > 0) ensure(materialIssuedOf(db, order.id), "材料が出庫されていません。生産指示の画面で材料出庫をしてから開始してください", "productionOrderId");
  const id = ctx.newId();
  db.workSessions.push({ id, employeeId: employee.id, productionOrderId: order.id, stepId: step.id, startedAt: toLocalDateTime(ctx.now) });
  return id;
};

export const finishWork: Service<{ sessionId: ID; breakMinutes: number; goodQty: number; defectQty: number; memo: string }, ID> = (db, raw, ctx) => {
  const input = parseInput(finishWorkSchema, raw);
  const session = getOrThrow(db.workSessions, input.sessionId, "作業中のデータ");
  const date = session.startedAt.slice(0, 10);
  ensure(date === toISODate(ctx.now), "日をまたいだ作業は終了できません。作業を取り消して、作業実績を手入力してください");
  const startTime = session.startedAt.slice(11, 16);
  let endTime = toLocalDateTime(ctx.now).slice(11, 16);
  // 1分未満で終了した場合も記録できるように、終了時刻を1分後にする
  if (hmToMinutes(endTime) <= hmToMinutes(startTime)) {
    const m = hmToMinutes(startTime) + 1;
    endTime = `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  }
  const id = registerWorkRecord(
    db,
    {
      date,
      employeeId: session.employeeId,
      productionOrderId: session.productionOrderId,
      stepId: session.stepId,
      startTime,
      endTime,
      breakMinutes: input.breakMinutes,
      goodQty: input.goodQty,
      defectQty: input.defectQty,
      memo: input.memo,
    },
    ctx,
  );
  db.workSessions.splice(db.workSessions.indexOf(session), 1);
  return id;
};

export const cancelWorkSession: Service<{ sessionId: ID }, void> = (db, input) => {
  const session = getOrThrow(db.workSessions, input.sessionId, "作業中のデータ");
  db.workSessions.splice(db.workSessions.indexOf(session), 1);
};
