import { beforeEach, describe, expect, it } from "vitest";
import { createMasterData } from "@/data/initial-data";
import { createContext, DomainError, runService, type Service } from "@/services/core";
import { cancelInvoice, closeBilling, createInvoice, deletePayment, registerPayment, updatePayment, updatePaymentAllocations, type InvoiceInput, type PaymentInput } from "@/services/billing";
import { clockIn, clockOut, deleteAttendance, saveAttendance, type AttendanceInput } from "@/services/attendance";
import { registerManualMovement } from "@/services/inventory";
import { allocateStock, createSalesOrder } from "@/services/sales";
import { confirmSale, createShipment, shipShipment } from "@/services/shipping";
import { dailyAttendanceRows, monthlyAttendanceRows } from "@/selectors/attendance-views";
import { invoiceRows, openInvoicesOf, receivableSummary, unbilledSalesOf } from "@/selectors/billing-views";
import type { ID, ISODate } from "@/types/common";
import type { Database } from "@/types/database";
import type { Customer, Employee, Product } from "@/types/masters";

/**
 * Phase 7（請求・入金・勤怠）の業務ルール。
 * 画面から呼ぶのと同じ業務処理を直接実行し、止めるべき操作が止まり（データは変わらない）、
 * エラーの原因の項目（field）が画面の入力欄と結び付くこと、一部入金のあとの請求残高が合うことを確かめる。
 */

const USER = "emp-004";
const TODAY: ISODate = "2026-12-08";
let db: Database;

function exec<I, R>(service: Service<I, R>, input: I, date: ISODate = TODAY): R {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const { db: next, result } = runService(db, service, input, createContext(USER, new Date(y, m - 1, d, 10, 0)));
  db = next;
  return result;
}

/** 業務ルールで止まること（データは変わらない）を確かめ、エラーを返す */
function rejects<I, R>(service: Service<I, R>, input: I, date: ISODate = TODAY): DomainError {
  const before = db;
  try {
    exec(service, input, date);
  } catch (e) {
    expect(e).toBeInstanceOf(DomainError);
    expect(db).toBe(before);
    return e as DomainError;
  }
  throw new Error(`${service.name} が止まらずに実行された`);
}

/** 末日締め翌月末払いの顧客（2社）と、20日締めの顧客 */
let eomCustomer: Customer;
let eomCustomer2: Customer;
let day20Customer: Customer;
let product: Product;
let employee: Employee;

beforeEach(() => {
  db = createMasterData(new Date(2026, 11, 1, 9, 0));
  eomCustomer = db.customers.find((c) => c.id === "cus-001")!;
  eomCustomer2 = db.customers.find((c) => c.id === "cus-004")!;
  day20Customer = db.customers.find((c) => c.id === "cus-002")!;
  product = db.products.find((p) => p.active && !db.units.find((u) => u.id === p.unitId)!.allowDecimal)!;
  employee = db.employees.find((e) => e.id === USER)!;
});

/** 受注→引当→出荷→売上確定までを行い、売上を返す（税抜 = 数量 × 単価） */
function makeSale(customerId: ID, date: ISODate, quantity = 10, unitPrice = 1_000): ID {
  exec(registerManualMovement, { kind: "inbound", itemType: "product", itemId: product.id, locationId: product.locationId, quantity, date, reason: "テスト" });
  const orderId = exec(createSalesOrder, {
    customerId,
    customerPoNumber: "PO-1",
    orderDate: date,
    salesRepId: USER,
    productionManagerId: null,
    deliveryPlace: "本社工場",
    lines: [{ productId: product.id, itemName: product.name, quantity, unitPrice, unitCost: 600, requestedDate: date, confirmedDate: date, note: "" }],
    note: "",
  });
  const lineId = db.salesOrders.find((o) => o.id === orderId)!.lines[0]!.id;
  exec(allocateStock, { orderId, lineId, quantity });
  const shipmentId = exec(createShipment, { salesOrderId: orderId, plannedDate: date, deliveryPlace: "本社工場", carrier: "自社便", locationId: product.locationId, lines: [{ salesOrderLineId: lineId, quantity }], note: "" });
  exec(shipShipment, { id: shipmentId, shipDate: date, deliveryDate: date });
  return exec(confirmSale, { shipmentId, salesDate: date });
}

function invoiceInput(over: Partial<InvoiceInput> = {}): InvoiceInput {
  return { customerId: eomCustomer.id, closingDate: "2026-11-30", issueDate: "2026-12-02", saleIds: [], note: "", ...over };
}

const invoiceOf = (id: ID) => db.invoices.find((i) => i.id === id)!;
const rowOf = (id: ID) => invoiceRows(db, TODAY).find((r) => r.invoice.id === id)!;

/** 請求を1件作る（税抜 10,000円＋消費税 1,000円 = 11,000円） */
function makeInvoice(customerId: ID = eomCustomer.id, saleDate: ISODate = "2026-11-20"): ID {
  const saleId = makeSale(customerId, saleDate);
  return exec(createInvoice, invoiceInput({ customerId, saleIds: [saleId] }));
}

function paymentInput(over: Partial<PaymentInput> = {}): PaymentInput {
  return { customerId: eomCustomer.id, date: TODAY, amount: 1_000, fee: 0, method: "銀行振込", bankAccount: "", note: "", ...over };
}

describe("請求書の発行", () => {
  it("入力の誤りは原因の項目にエラーを出す", () => {
    const saleId = makeSale(eomCustomer.id, "2026-11-20");
    expect(rejects(createInvoice, invoiceInput({ customerId: "", saleIds: [saleId] })).field).toBe("customerId");
    expect(rejects(createInvoice, invoiceInput({ saleIds: [] })).field).toBe("saleIds");
    // 締日に未来の日付・請求日が締日より前
    expect(rejects(createInvoice, invoiceInput({ closingDate: "2026-12-31", issueDate: "2026-12-31", saleIds: [saleId] })).field).toBe("closingDate");
    expect(rejects(createInvoice, invoiceInput({ issueDate: "2026-11-29", saleIds: [saleId] })).field).toBe("issueDate");
    // 同じ売上を2回・別の顧客の売上・締日より後の売上
    expect(rejects(createInvoice, invoiceInput({ saleIds: [saleId, saleId] })).field).toBe("saleIds");
    const other = makeSale(eomCustomer2.id, "2026-11-20");
    const e = rejects(createInvoice, invoiceInput({ saleIds: [saleId, other] }));
    expect(e.field).toBe("saleIds");
    expect(e.message).toContain("別の顧客の売上");
    const late = makeSale(eomCustomer.id, "2026-12-03");
    expect(rejects(createInvoice, invoiceInput({ saleIds: [late] })).message).toContain("締日より後");
  });

  it("請求額は請求書ごとに消費税を1回計算し、支払期限は支払条件から決まる", () => {
    const a = makeSale(eomCustomer.id, "2026-11-10", 3, 333);
    const b = makeSale(eomCustomer.id, "2026-11-20", 7, 333);
    const id = exec(createInvoice, invoiceInput({ saleIds: [b, a] }));
    const inv = invoiceOf(id);
    expect(inv.subtotal).toBe(3_330);
    // 明細ごとに切り捨てると 99 + 233 = 332 になるが、請求書の合計で計算して 333
    expect(inv.tax).toBe(333);
    expect(inv.total).toBe(3_663);
    // 末日締め翌月末払い
    expect(inv.dueDate).toBe("2026-12-31");
    expect(db.sales.filter((s) => inv.saleIds.includes(s.id)).every((s) => s.invoiceId === id)).toBe(true);
    // 請求書に含めた売上は、もう一度は請求できない
    expect(rejects(createInvoice, invoiceInput({ saleIds: [a] })).message).toContain("すでに請求書に含まれています");
    expect(unbilledSalesOf(db, eomCustomer.id, "2026-11-30")).toHaveLength(0);
    expect(db.auditLogs.some((l) => l.entityId === id && l.action === "発行")).toBe(true);
  });

  it("締日でまとめて作成すると、締日が合う顧客の締日までの売上だけを請求する", () => {
    makeSale(eomCustomer.id, "2026-11-10");
    makeSale(eomCustomer.id, "2026-11-28");
    makeSale(eomCustomer.id, "2026-12-02"); // 締日より後 → 次の請求
    makeSale(eomCustomer2.id, "2026-11-15");
    makeSale(day20Customer.id, "2026-11-15"); // 20日締め → 対象外
    const ids = exec(closeBilling, { closingDate: "2026-11-30", issueDate: "2026-12-01" });
    expect(ids).toHaveLength(2);
    const invoices = ids.map(invoiceOf);
    expect(invoices.map((i) => i.customerId).sort()).toEqual([eomCustomer.id, eomCustomer2.id].sort());
    expect(invoices.find((i) => i.customerId === eomCustomer.id)!.saleIds).toHaveLength(2);
    expect(unbilledSalesOf(db, day20Customer.id, TODAY)).toHaveLength(1);
    // もう請求する売上がなければ何も作らない
    expect(exec(closeBilling, { closingDate: "2026-11-30", issueDate: "2026-12-01" })).toEqual([]);
    // 締日に未来の日付は使えない
    expect(rejects(closeBilling, { closingDate: "2026-12-31", issueDate: "2026-12-31" }).field).toBe("closingDate");
  });

  it("入金を消し込んだ請求は取り消せず、消込を外せば取り消せて売上は未請求に戻る", () => {
    const id = makeInvoice();
    const paymentId = exec(registerPayment, paymentInput({ amount: 5_000 }));
    const e = rejects(cancelInvoice, { id, reason: "金額の誤り" });
    expect(e.message).toContain(db.payments.find((p) => p.id === paymentId)!.number);
    expect(rejects(cancelInvoice, { id, reason: "" }).field).toBe("reason");
    exec(deletePayment, { id: paymentId });
    exec(cancelInvoice, { id, reason: "金額の誤り" });
    expect(invoiceOf(id).state).toBe("cancelled");
    expect(rowOf(id).status).toBe("cancelled");
    expect(unbilledSalesOf(db, eomCustomer.id, "2026-11-30")).toHaveLength(1);
    expect(rejects(cancelInvoice, { id, reason: "再度" }).message).toContain("すでに取り消されています");
  });
});

describe("入金と消込", () => {
  it("入力の誤りは原因の項目にエラーを出す", () => {
    const id = makeInvoice();
    const other = makeInvoice(eomCustomer2.id);
    expect(rejects(registerPayment, paymentInput({ amount: 0 })).field).toBe("amount");
    expect(rejects(registerPayment, paymentInput({ amount: 1.5 })).field).toBe("amount");
    expect(rejects(registerPayment, paymentInput({ amount: 500, fee: 600 })).field).toBe("fee");
    expect(rejects(registerPayment, paymentInput({ date: "2026-12-09" })).field).toBe("date");
    expect(rejects(registerPayment, paymentInput({ customerId: "" })).field).toBe("customerId");
    // 消込は、どの行の誤りかが分かるように行の位置で示す
    expect(rejects(registerPayment, paymentInput({ amount: 20_000, allocations: [{ invoiceId: id, amount: 11_001 }] })).field).toBe("allocations.0.amount");
    expect(rejects(registerPayment, paymentInput({ amount: 20_000, allocations: [{ invoiceId: id, amount: 0 }, { invoiceId: other, amount: 100 }] })).field).toBe("allocations.1.amount");
    expect(rejects(registerPayment, paymentInput({ amount: 20_000, allocations: [{ invoiceId: id, amount: 100 }, { invoiceId: id, amount: 100 }] })).field).toBe("allocations.1.amount");
    // 消込の合計が入金額＋手数料を超える
    const e = rejects(registerPayment, paymentInput({ amount: 5_000, fee: 440, allocations: [{ invoiceId: id, amount: 5_441 }] }));
    expect(e.field).toBe("allocations");
    expect(e.message).toContain("5,440");
  });

  it("一部入金のあとの請求残高が合う（振込手数料は消込に含める）", () => {
    const id = makeInvoice();
    expect(invoiceOf(id).total).toBe(11_000);
    expect(rowOf(id)).toMatchObject({ paid: 0, balance: 11_000, status: "issued" });

    // 1回目：4,560円の振込（手数料 440円は当社負担）→ 5,000円を消し込む
    const first = exec(registerPayment, paymentInput({ amount: 4_560, fee: 440, allocations: [{ invoiceId: id, amount: 5_000 }] }));
    expect(rowOf(id)).toMatchObject({ paid: 5_000, balance: 6_000, status: "partially_paid" });
    expect(openInvoicesOf(db, eomCustomer.id, TODAY).find((o) => o.invoice.id === id)!.balance).toBe(6_000);
    expect(receivableSummary(db, TODAY).balance).toBe(6_000);

    // 残高より多くは消し込めない
    expect(rejects(registerPayment, paymentInput({ amount: 7_000, allocations: [{ invoiceId: id, amount: 6_001 }] })).field).toBe("allocations.0.amount");

    // 2回目：消込を指定しないときは、支払期限の古い順に自動で消し込み、余りは未消込で残す
    const second = exec(registerPayment, paymentInput({ amount: 7_000 }));
    const p2 = db.payments.find((p) => p.id === second)!;
    expect(p2.allocations).toEqual([{ invoiceId: id, amount: 6_000 }]);
    expect(rowOf(id)).toMatchObject({ paid: 11_000, balance: 0, status: "paid" });
    expect(receivableSummary(db, TODAY)).toMatchObject({ balance: 0, unallocated: 1_000, unallocatedCount: 1 });
    // 入金した請求の一覧の明細
    expect(rowOf(id).payments.map((p) => p.amount)).toEqual([5_000, 6_000]);
    expect(rowOf(id).payments.map((p) => p.paymentId).sort()).toEqual([first, second].sort());
  });

  it("入金を変えても消込は残高の範囲に収まり、削除すると請求の残高が戻る", () => {
    const id = makeInvoice();
    const next = makeInvoice(eomCustomer.id, "2026-11-25");
    const paymentId = exec(registerPayment, paymentInput({ amount: 8_000, allocations: [{ invoiceId: id, amount: 8_000 }] }));
    // 入金額を消込額より小さくはできない
    expect(rejects(updatePayment, { ...paymentInput({ amount: 7_000, allocations: [{ invoiceId: id, amount: 8_000 }] }), id: paymentId }).field).toBe("allocations");
    // 顧客を変えるときは消込を外す
    expect(rejects(updatePayment, { ...paymentInput({ customerId: eomCustomer2.id, amount: 8_000, allocations: [{ invoiceId: id, amount: 8_000 }] }), id: paymentId }).field).toBe("customerId");
    exec(updatePayment, { ...paymentInput({ amount: 12_000, allocations: [{ invoiceId: id, amount: 11_000 }, { invoiceId: next, amount: 1_000 }] }), id: paymentId });
    expect(rowOf(id).balance).toBe(0);
    expect(rowOf(next).balance).toBe(10_000);
    expect(db.auditLogs.find((l) => l.entityId === paymentId && l.action === "変更")!.summary).toContain("入金額 ¥8,000→¥12,000");

    // 消込だけを変える：変更中の入金の消込は残高に戻して計算する
    exec(updatePaymentAllocations, { paymentId, allocations: [{ invoiceId: id, amount: 2_000 }, { invoiceId: next, amount: 10_000 }] });
    expect(rowOf(id).balance).toBe(9_000);
    expect(rowOf(next).balance).toBe(1_000);
    expect(rejects(updatePaymentAllocations, { paymentId, allocations: [{ invoiceId: id, amount: 11_000 }, { invoiceId: next, amount: 1_001 }] }).field).toBe("allocations");

    exec(deletePayment, { id: paymentId });
    expect(rowOf(id).balance).toBe(11_000);
    expect(rowOf(next).balance).toBe(11_000);
    // 消込を外した請求にも記録が残る
    expect(db.auditLogs.filter((l) => l.action === "消込解除").map((l) => l.entityId).sort()).toEqual([id, next].sort());
  });

  it("取り消した請求には消し込めない", () => {
    const id = makeInvoice();
    exec(cancelInvoice, { id, reason: "二重発行" });
    expect(rejects(registerPayment, paymentInput({ amount: 1_000, allocations: [{ invoiceId: id, amount: 1_000 }] })).message).toContain("取り消されています");
    // 自動の消込では、取り消した請求は使わず未消込として残る
    const paymentId = exec(registerPayment, paymentInput({ amount: 1_000 }));
    expect(db.payments.find((p) => p.id === paymentId)!.allocations).toEqual([]);
  });
});

describe("勤怠", () => {
  function attendance(over: Partial<AttendanceInput> = {}): AttendanceInput {
    return { employeeId: employee.id, date: "2026-12-07", kind: "work", clockIn: "08:30", clockOut: "17:30", breakMinutes: 60, note: "", ...over };
  }

  it("勤怠の入力の誤りは原因の項目にエラーを出す", () => {
    expect(rejects(saveAttendance, attendance({ clockIn: null })).field).toBe("clockIn");
    expect(rejects(saveAttendance, attendance({ clockOut: "08:00" })).field).toBe("clockOut");
    expect(rejects(saveAttendance, attendance({ clockIn: "09:00", clockOut: "10:00", breakMinutes: 60 })).field).toBe("breakMinutes");
    expect(rejects(saveAttendance, attendance({ breakMinutes: -1 })).field).toBe("breakMinutes");
    expect(rejects(saveAttendance, attendance({ date: "2026-12-09" })).field).toBe("date");
    expect(rejects(saveAttendance, attendance({ employeeId: "" })).field).toBe("employeeId");
    // 休暇は予定として先の日付も登録できる（時刻は持たない）
    const leave = exec(saveAttendance, attendance({ kind: "paid_leave", date: "2026-12-21", clockIn: "08:30" }));
    expect(db.attendance.find((a) => a.id === leave)).toMatchObject({ kind: "paid_leave", clockIn: null, clockOut: null, breakMinutes: 0 });
    // 同じ日は2件登録できない
    exec(saveAttendance, attendance());
    expect(rejects(saveAttendance, attendance({ kind: "absence" })).field).toBe("date");
  });

  it("修正は変更前と変更後を記録し、削除もできる", () => {
    const id = exec(saveAttendance, attendance({ clockOut: null }));
    exec(saveAttendance, { ...attendance({ clockOut: "19:00", note: "打刻忘れ（本人申告）" }), id });
    const log = db.auditLogs.find((l) => l.entityId === id && l.action === "修正")!;
    expect(log.summary).toContain("08:30〜—");
    expect(log.summary).toContain("08:30〜19:00");
    const row = monthlyAttendanceRows(db, "2026-12", TODAY).find((r) => r.employee.id === employee.id)!;
    // 8:30〜19:00、休憩60分 → 実働 9:30、法定（8時間）超えの残業 1:30
    expect(row).toMatchObject({ workDays: 1, workMinutes: 570, overtimeMinutes: 90, missing: 0 });
    exec(deleteAttendance, { id });
    expect(db.attendance.find((a) => a.id === id)).toBeUndefined();
  });

  it("出勤・退勤の打刻は二重に登録できず、退勤は出勤より後", () => {
    expect(rejects(clockIn, { employeeId: employee.id, date: "2026-12-09", time: "08:20" }).field).toBe("date");
    exec(clockIn, { employeeId: employee.id, date: TODAY, time: "08:20" });
    expect(rejects(clockIn, { employeeId: employee.id, date: TODAY, time: "08:25" }).field).toBe("employeeId");
    expect(dailyAttendanceRows(db, TODAY, TODAY).find((r) => r.employee.id === employee.id)!.state).toBe("勤務中");
    expect(rejects(clockOut, { employeeId: employee.id, date: TODAY, time: "08:00" }).field).toBe("time");
    exec(clockOut, { employeeId: employee.id, date: TODAY, time: "17:40" });
    expect(rejects(clockOut, { employeeId: employee.id, date: TODAY, time: "18:00" }).field).toBe("employeeId");
    expect(dailyAttendanceRows(db, TODAY, TODAY).find((r) => r.employee.id === employee.id)!.state).toBe("出勤");
    // 出勤していない日は退勤できない
    expect(rejects(clockOut, { employeeId: employee.id, date: "2026-12-07", time: "17:30" }).field).toBe("employeeId");
  });

  it("休暇の日は打刻できず、退職した社員は出勤登録できない", () => {
    exec(saveAttendance, attendance({ kind: "paid_leave", date: TODAY }));
    expect(rejects(clockIn, { employeeId: employee.id, date: TODAY, time: "08:30" }).message).toContain("有給休暇");
    const retired = db.employees.find((e) => e.active && e.id !== employee.id && e.employmentType !== "役員")!;
    db = { ...db, employees: db.employees.map((e) => (e.id === retired.id ? { ...e, active: false } : e)) };
    expect(rejects(clockIn, { employeeId: retired.id, date: TODAY, time: "08:30" }).message).toContain("退職");
  });

  it("半日の勤務は、所定の休憩を勤務時間に収まる長さにする", () => {
    exec(clockIn, { employeeId: employee.id, date: TODAY, time: "08:30" });
    exec(clockOut, { employeeId: employee.id, date: TODAY, time: "09:00" });
    const record = db.attendance.find((a) => a.employeeId === employee.id && a.date === TODAY)!;
    expect(record.breakMinutes).toBe(0);
  });

  it("月の集計：打刻漏れ・記録のない営業日を数え、役員は勤怠管理の対象外にする", () => {
    // 12/1〜12/8 の営業日は 6日（12/5・12/6 は土日）
    exec(saveAttendance, attendance({ date: "2026-12-01" }));
    exec(saveAttendance, attendance({ date: "2026-12-02", clockOut: null }));
    exec(saveAttendance, attendance({ date: "2026-12-03", kind: "paid_leave", clockIn: null, clockOut: null }));
    exec(saveAttendance, attendance({ date: "2026-12-05", kind: "holiday_work", clockIn: "09:00", clockOut: "12:00", breakMinutes: 0 }));
    const rows = monthlyAttendanceRows(db, "2026-12", TODAY);
    const row = rows.find((r) => r.employee.id === employee.id)!;
    expect(row).toMatchObject({ workDays: 2, holidayWorkDays: 1, paidLeave: 1, missing: 1, unrecorded: 3 });
    // 休日出勤はすべて残業として数える
    expect(row.overtimeMinutes).toBe(180);
    expect(rows.some((r) => r.employee.employmentType === "役員")).toBe(false);
    expect(dailyAttendanceRows(db, TODAY, TODAY).some((r) => r.employee.employmentType === "役員")).toBe(false);
    // 打刻漏れの日は、日別でも分かる
    expect(dailyAttendanceRows(db, "2026-12-02", TODAY).find((r) => r.employee.id === employee.id)!.state).toBe("打刻漏れ");
  });
});
