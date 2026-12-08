import { beforeEach, describe, expect, it } from "vitest";
import { createMasterData } from "@/data/initial-data";
import { createContext, DomainError, runService, type Service } from "@/services/core";
import { registerManualMovement } from "@/services/inventory";
import {
  createProductionOrder,
  deleteProductionOrder,
  issueMaterials,
  receiveFinishedGoods,
  releaseProductionOrder,
  updateProductionOrder,
  updateStepAssignment,
  type ProductionOrderInput,
} from "@/services/production";
import { deleteWorkRecord, finishWork, registerWorkRecord, startWork, updateWorkRecord, type WorkRecordInput } from "@/services/work";
import { stockOf } from "@/selectors/inventory";
import { progressOfOrder, stepActualsOf, stepTimeOf } from "@/selectors/production";
import { productionOrderRows, workRecordRows, workSummary } from "@/selectors/production-views";
import type { ID, ISODate } from "@/types/common";
import type { Database } from "@/types/database";
import type { Product } from "@/types/masters";
import type { ProductionOrder } from "@/types/transactions";

/**
 * Phase 5（生産指示・作業実績）の業務ルール。
 * 画面から呼ぶのと同じ業務処理を直接実行し、止めるべき操作が止まり（データは変わらない）、
 * エラーの原因の項目（field）が画面の入力欄と結び付くこと、作業実績が工程と指示の進捗に反映されることを確かめる。
 */

const USER = "emp-004";
const TODAY: ISODate = "2026-12-08";
let db: Database;
let product: Product;
let workers: ID[];
let department: ID;

function exec<I, R>(service: Service<I, R>, input: I, date: ISODate = TODAY, time = "10:00"): R {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const [hh, mm] = time.split(":").map(Number) as [number, number];
  const { db: next, result } = runService(db, service, input, createContext(USER, new Date(y, m - 1, d, hh, mm)));
  db = next;
  return result;
}

function rejects<I, R>(service: Service<I, R>, input: I, date: ISODate = TODAY, time = "10:00"): DomainError {
  const before = db;
  try {
    exec(service, input, date, time);
  } catch (e) {
    expect(e).toBeInstanceOf(DomainError);
    expect(db).toBe(before);
    return e as DomainError;
  }
  throw new Error(`${service.name} が止まらずに実行された`);
}

beforeEach(() => {
  db = createMasterData(new Date(2026, 11, 1, 9, 0));
  product = db.products.find((p) => p.active && p.bom.length === 1 && p.routing.length >= 4)!;
  department = db.departments.find((d) => d.active && d.kind === "production")!.id;
  workers = db.employees.filter((e) => e.active).map((e) => e.id);
  // 材料を十分に入れておく
  const material = db.materials.find((m) => m.id === product.bom[0]!.materialId)!;
  exec(registerManualMovement, { kind: "inbound", itemType: "material", itemId: material.id, locationId: material.locationId, quantity: 1000, date: TODAY, reason: "テスト用の入庫" });
});

function orderInput(over: Partial<ProductionOrderInput> = {}): ProductionOrderInput {
  return {
    salesOrderId: null,
    salesOrderLineId: null,
    productId: product.id,
    quantity: 10,
    plannedStart: TODAY,
    plannedEnd: null,
    departmentId: department,
    managerId: USER,
    priority: "normal",
    note: "",
    ...over,
  };
}

function orderOf(id: ID): ProductionOrder {
  return db.productionOrders.find((o) => o.id === id)!;
}

function recordInput(orderId: ID, stepIndex: number, over: Partial<WorkRecordInput> = {}): WorkRecordInput {
  return {
    date: TODAY,
    employeeId: workers[0]!,
    productionOrderId: orderId,
    stepId: orderOf(orderId).steps[stepIndex]!.id,
    startTime: "09:00",
    endTime: "10:00",
    breakMinutes: 0,
    goodQty: 10,
    defectQty: 0,
    memo: "",
    ...over,
  };
}

/** 指示を発行して材料を出庫した生産指示を作る */
function startedOrder(qty = 10): ID {
  const id = exec(createProductionOrder, { ...orderInput({ quantity: qty }), release: true });
  exec(issueMaterials, { productionOrderId: id, date: TODAY });
  return id;
}

describe("生産指示の登録", () => {
  it("入力の誤りは、その欄にエラーを出す", () => {
    expect(rejects(createProductionOrder, orderInput({ quantity: null as unknown as number })).field).toBe("quantity");
    expect(rejects(createProductionOrder, orderInput({ quantity: 1.5 })).field).toBe("quantity");
    expect(rejects(createProductionOrder, orderInput({ plannedEnd: "2026-12-01" })).field).toBe("plannedEnd");
    expect(rejects(createProductionOrder, orderInput({ steps: [] })).field).toBe("steps");
  });

  it("使用停止の製品・無効な工程・在籍していない担当者は選べない", () => {
    db = { ...db, products: db.products.map((p) => (p.id === product.id ? { ...p, active: false } : p)) };
    const e1 = rejects(createProductionOrder, orderInput());
    expect(e1.field).toBe("productId");
    expect(e1.message).toContain("使用停止中");
    db = { ...db, products: db.products.map((p) => (p.id === product.id ? { ...p, active: true } : p)) };

    const process = db.processes[0]!;
    db = { ...db, processes: db.processes.map((p) => (p.id === process.id ? { ...p, active: false } : p)) };
    const steps = [{ processId: process.id, assigneeId: null, setupMinutes: 10, minutesPerUnit: 1 }];
    expect(rejects(createProductionOrder, orderInput({ steps })).field).toBe("steps.0.processId");
  });

  it("工程の計画工数は 段取時間 + 1個あたり × 数量 で、就業時間に順に割り付ける", () => {
    const [a, b] = db.processes.filter((p) => p.active);
    const id = exec(createProductionOrder, {
      ...orderInput({ quantity: 20 }),
      steps: [
        { processId: a!.id, assigneeId: null, setupMinutes: 30, minutesPerUnit: 6 },
        { processId: b!.id, assigneeId: workers[1]!, setupMinutes: 0, minutesPerUnit: 3 },
      ],
    });
    const order = orderOf(id);
    expect(order.steps.map((s) => s.standardMinutes)).toEqual([150, 60]);
    expect(order.steps[0]!.setupMinutes).toBe(30);
    expect(order.steps[0]!.plannedStart).toBe(`${TODAY}T08:30`);
    // 8:30 から150分 → 昼休み（12:00〜13:00）にかからず 11:00
    expect(order.steps[0]!.plannedEnd).toBe(`${TODAY}T11:00`);
    expect(order.steps[1]!.plannedStart).toBe(`${TODAY}T11:00`);
    // 11:00 から60分で、昼休みの前の 12:00 に終わる
    expect(order.steps[1]!.plannedEnd).toBe(`${TODAY}T12:00`);
    expect(order.plannedEnd).toBe(TODAY);
    expect(order.status).toBe("planned");
  });

  it("計画中なら削除でき、指示を発行した後は削除できない", () => {
    const planned = exec(createProductionOrder, orderInput());
    exec(deleteProductionOrder, { id: planned });
    expect(db.productionOrders.some((o) => o.id === planned)).toBe(false);

    const released = exec(createProductionOrder, { ...orderInput(), release: true });
    expect(rejects(deleteProductionOrder, { id: released }).message).toContain("取消");
  });
});

describe("生産指示の変更", () => {
  it("着手前に開始予定日を変えると、工程の予定を割り付け直す", () => {
    const id = exec(createProductionOrder, orderInput());
    exec(updateProductionOrder, { ...orderInput({ plannedStart: "2026-12-10" }), id });
    expect(orderOf(id).steps[0]!.plannedStart).toBe("2026-12-10T08:30");
    expect(orderOf(id).plannedStart).toBe("2026-12-10");
  });

  it("工程の時間を変えると計画工数を計算し直し、変更内容を履歴に残す", () => {
    const id = exec(createProductionOrder, orderInput());
    const order = orderOf(id);
    const steps = order.steps.map((s, i) => ({ id: s.id, processId: s.processId, assigneeId: s.assigneeId, ...stepTimeOf(db, order, s, i) }));
    steps[0] = { ...steps[0]!, setupMinutes: 100, minutesPerUnit: 0 };
    exec(updateProductionOrder, { ...orderInput({ quantity: 12 }), id, steps });
    expect(orderOf(id).steps[0]!.standardMinutes).toBe(100);
    const log = db.auditLogs.find((l) => l.entityId === id && l.action === "更新");
    expect(log?.summary).toContain("数量 10→12");
  });

  it("実績のある工程は、削除・種類の変更・順番の入れ替えができず、その前に工程を差し込めない", () => {
    const id = startedOrder();
    exec(registerWorkRecord, recordInput(id, 0));
    exec(registerWorkRecord, recordInput(id, 1, { startTime: "10:00", endTime: "11:00" }));
    const order = orderOf(id);
    const base = order.steps.map((s, i) => ({ id: s.id, processId: s.processId, assigneeId: s.assigneeId, ...stepTimeOf(db, order, s, i), plannedStart: s.plannedStart, plannedEnd: s.plannedEnd }));

    expect(rejects(updateProductionOrder, { ...orderInput(), id, steps: base.slice(1) }).message).toContain("削除できません");
    const other = db.processes.find((p) => p.active && p.id !== base[0]!.processId)!;
    expect(rejects(updateProductionOrder, { ...orderInput(), id, steps: [{ ...base[0]!, processId: other.id }, ...base.slice(1)] }).field).toBe("steps.0.processId");
    expect(rejects(updateProductionOrder, { ...orderInput(), id, steps: [base[1]!, base[0]!, ...base.slice(2)] }).message).toContain("順番");
    const inserted = { processId: other.id, assigneeId: null, setupMinutes: 0, minutesPerUnit: 1 };
    expect(rejects(updateProductionOrder, { ...orderInput(), id, steps: [base[0]!, inserted, ...base.slice(1)] }).field).toBe("steps.1.processId");
    // 実績のない工程の後ろに足すのはよい
    exec(updateProductionOrder, { ...orderInput(), id, steps: [...base, inserted] });
    expect(orderOf(id).steps).toHaveLength(base.length + 1);
  });

  it("生産数量は最初の工程の実績数より少なくできない", () => {
    const id = startedOrder();
    exec(registerWorkRecord, recordInput(id, 0, { goodQty: 8, defectQty: 1 }));
    expect(rejects(updateProductionOrder, { ...orderInput({ quantity: 8 }), id }).field).toBe("quantity");
  });

  it("工程の担当・日程は、完了予定が開始より前ならその欄にエラーを出す", () => {
    const id = exec(createProductionOrder, orderInput());
    const step = orderOf(id).steps[0]!;
    const e = rejects(updateStepAssignment, { productionOrderId: id, stepId: step.id, assigneeId: null, plannedStart: "2026-12-09T10:00", plannedEnd: "2026-12-09T09:00", note: "" });
    expect(e.field).toBe("plannedEnd");
    exec(updateStepAssignment, { productionOrderId: id, stepId: step.id, assigneeId: workers[2]!, plannedStart: "2026-12-09T10:00", plannedEnd: "2026-12-09T15:00", note: "治具 J-12" });
    expect(orderOf(id).steps[0]!.assigneeId).toBe(workers[2]);
    expect(db.auditLogs.some((l) => l.entityId === id && l.action === "工程変更" && l.summary.includes("担当"))).toBe(true);
  });
});

describe("作業実績と進捗", () => {
  it("作業実績を登録すると、工程の状態と生産指示の進捗・状態が変わる", () => {
    const id = startedOrder();
    expect(orderOf(id).status).toBe("released");
    exec(registerWorkRecord, recordInput(id, 0, { goodQty: 4 }));
    let order = orderOf(id);
    expect(order.status).toBe("in_progress");
    expect(order.steps[0]!.status).toBe("in_progress");
    expect(order.steps[0]!.actualStart).toBe(`${TODAY}T09:00`);
    const half = progressOfOrder(order, (s) => stepActualsOf(db, s));
    expect(half).toBeGreaterThan(0);

    exec(registerWorkRecord, recordInput(id, 0, { startTime: "10:00", endTime: "11:00", goodQty: 6 }));
    order = orderOf(id);
    expect(order.steps[0]!.status).toBe("completed");
    expect(order.steps[0]!.actualEnd).toBe(`${TODAY}T11:00`);
    expect(progressOfOrder(order, (s) => stepActualsOf(db, s))).toBeGreaterThan(half);

    // 一覧の行にも反映される（今の工程が次の工程になる）
    const row = productionOrderRows(db, TODAY).find((r) => r.order.id === id)!;
    expect(row.currentStep?.id).toBe(order.steps[1]!.id);
  });

  it("実績を削除すると、工程の状態が戻る", () => {
    const id = startedOrder();
    const recId = exec(registerWorkRecord, recordInput(id, 0));
    expect(orderOf(id).steps[0]!.status).toBe("completed");
    exec(deleteWorkRecord, { id: recId });
    expect(orderOf(id).steps[0]!.status).toBe("pending");
  });

  it("前の工程の良品数を超える実績・同じ人の重なる時間帯・未来の日付は登録できない", () => {
    const id = startedOrder();
    exec(registerWorkRecord, recordInput(id, 0, { goodQty: 7, defectQty: 1 }));
    expect(rejects(registerWorkRecord, recordInput(id, 1, { startTime: "10:00", endTime: "11:00", goodQty: 8 })).message).toContain("良品数（7）を超えています");
    const clash = rejects(registerWorkRecord, recordInput(id, 1, { startTime: "09:30", endTime: "10:30", goodQty: 1 }));
    expect(clash.field).toBe("startTime");
    expect(rejects(registerWorkRecord, recordInput(id, 1, { date: "2026-12-09", goodQty: 1 })).field).toBe("date");
    expect(rejects(registerWorkRecord, recordInput(id, 1, { startTime: "11:00", endTime: "10:00", goodQty: 1 })).field).toBe("endTime");
  });

  it("材料を出庫していなければ、最初の工程の実績は登録できない", () => {
    const id = exec(createProductionOrder, { ...orderInput(), release: true });
    expect(rejects(registerWorkRecord, recordInput(id, 0)).message).toContain("材料が出庫されていません");
  });

  it("実績を変更すると、変更前後の数量を履歴に残す", () => {
    const id = startedOrder();
    const recId = exec(registerWorkRecord, recordInput(id, 0, { goodQty: 5 }));
    exec(updateWorkRecord, { ...recordInput(id, 0, { goodQty: 6 }), id: recId });
    expect(db.auditLogs.find((l) => l.entityId === recId && l.action === "更新")?.summary).toContain("良品 5→6");
  });

  it("現場の作業開始・終了で実績ができ、同じ人は2つの作業を同時に始められない", () => {
    const id = startedOrder();
    const step = orderOf(id).steps[0]!;
    const session = exec(startWork, { employeeId: workers[0]!, productionOrderId: id, stepId: step.id }, TODAY, "09:00");
    expect(rejects(startWork, { employeeId: workers[0]!, productionOrderId: id, stepId: step.id }, TODAY, "09:05").message).toContain("作業中");
    const recId = exec(finishWork, { sessionId: session, breakMinutes: 0, goodQty: 10, defectQty: 0, memo: "" }, TODAY, "10:30");
    const rec = db.workRecords.find((r) => r.id === recId)!;
    expect([rec.startTime, rec.endTime, rec.workMinutes]).toEqual(["09:00", "10:30", 90]);
    expect(db.workSessions).toHaveLength(0);
    expect(orderOf(id).steps[0]!.status).toBe("completed");
  });
});

describe("完成入庫", () => {
  function finishAllSteps(id: ID, qty = 10) {
    orderOf(id).steps.forEach((_, i) => {
      const h = String(8 + i).padStart(2, "0");
      exec(registerWorkRecord, recordInput(id, i, { startTime: `${h}:00`, endTime: `${h}:30`, goodQty: qty }));
    });
  }

  it("入庫場所は製品の保管場所、数量は最終工程の良品の未入庫分まで", () => {
    const id = startedOrder();
    finishAllSteps(id);
    const material = db.locations.find((l) => l.kind === "material" && l.active)!;
    expect(rejects(receiveFinishedGoods, { productionOrderId: id, quantity: 10, date: TODAY, locationId: material.id }).field).toBe("locationId");
    expect(rejects(receiveFinishedGoods, { productionOrderId: id, quantity: 11, date: TODAY, locationId: product.locationId }).field).toBe("quantity");
    expect(rejects(receiveFinishedGoods, { productionOrderId: id, quantity: 10, date: "2026-12-09", locationId: product.locationId }).field).toBe("date");
  });

  it("全数を入庫すると生産完了になり、製品の在庫が増える", () => {
    const id = startedOrder();
    finishAllSteps(id);
    const before = stockOf(db, "product", product.id);
    exec(receiveFinishedGoods, { productionOrderId: id, quantity: 4, date: TODAY, locationId: product.locationId });
    expect(orderOf(id).status).toBe("in_progress");
    exec(receiveFinishedGoods, { productionOrderId: id, quantity: 6, date: TODAY, locationId: product.locationId });
    expect(orderOf(id).status).toBe("completed");
    expect(stockOf(db, "product", product.id)).toBe(before + 10);
    expect(progressOfOrder(orderOf(id), (s) => stepActualsOf(db, s))).toBe(1);
  });

  it("指示発行前・入庫済みの指示は、それぞれのルールで止まる", () => {
    const planned = exec(createProductionOrder, orderInput());
    expect(rejects(receiveFinishedGoods, { productionOrderId: planned, quantity: 1, date: TODAY, locationId: product.locationId }).message).toContain("生産中");
    exec(releaseProductionOrder, { id: planned });
    expect(rejects(releaseProductionOrder, { id: planned }).message).toContain("計画中");
  });
});

describe("工数の集計", () => {
  it("標準時間（出来高）は 良品数 × 1個あたり、段取時間は工程の最初の実績にだけ足す", () => {
    const [a] = db.processes.filter((p) => p.active);
    const id = exec(createProductionOrder, { ...orderInput({ quantity: 10 }), release: true, steps: [{ processId: a!.id, assigneeId: null, setupMinutes: 20, minutesPerUnit: 3 }] });
    exec(issueMaterials, { productionOrderId: id, date: TODAY });
    exec(registerWorkRecord, recordInput(id, 0, { goodQty: 4 }));
    exec(registerWorkRecord, recordInput(id, 0, { startTime: "10:00", endTime: "10:30", goodQty: 6 }));
    const rows = workRecordRows(db).filter((r) => r.record.productionOrderId === id);
    expect(rows.map((r) => r.earnedMinutes).sort((x, y) => x - y)).toEqual([18, 32]);
    const summary = workSummary(db, TODAY, TODAY, "order").find((r) => r.key === id)!;
    expect(summary).toMatchObject({ records: 2, minutes: 90, earnedMinutes: 50, goodQty: 10 });
  });
});
