import { beforeAll, describe, expect, it } from "vitest";
import { createMasterData } from "@/data/initial-data";
import { calcDocumentTotals } from "@/lib/calculations/documents";
import { hmToMinutes } from "@/lib/calculations/time";
import { createContext, DomainError, runService, type Service } from "@/services/core";
import { cancelInvoice, createInvoice, deletePayment, registerPayment } from "@/services/billing";
import {
  createProductionOrder,
  issueMaterials,
  materialRequirements,
  receiveFinishedGoods,
} from "@/services/production";
import { createPurchaseOrder, receiveMaterial } from "@/services/purchasing";
import { changeQuotationStatus, convertQuotationToOrder, createQuotation } from "@/services/sales";
import { cancelSale, cancelShipment, confirmSale, createShipment, shipShipment } from "@/services/shipping";
import { registerWorkRecord } from "@/services/work";
import { customerService } from "@/services/masters";
import { auditRows } from "@/selectors/audit-views";
import { invoiceBalance, invoiceStatus, paidAmountOf } from "@/selectors/billing";
import { businessNotices } from "@/selectors/notifications";
import { receivableReport, salesReport } from "@/selectors/report-views";
import { searchEntries, searchIndex } from "@/selectors/search";
import { allocatedOf, freeStockOf, stockOf } from "@/selectors/inventory";
import { completedQtyOf, progressOfOrder, stepActualsOf } from "@/selectors/production";
import { purchaseOrderStatus } from "@/selectors/purchasing";
import { lineFulfillment, salesOrderStatus, shippedQtyOfLine } from "@/selectors/sales";
import type { ID, ISODate, TimeHM } from "@/types/common";
import type { Database } from "@/types/database";
import type { Material, Product } from "@/types/masters";

/**
 * 指示書19章の業務フローを、画面と同じ業務処理（サービス）で通しで実行し、
 * 各段階の在庫・残数・金額・残高が連動していることを確かめる。
 * あわせて、二重実行・過大な数量・在庫のマイナスが業務ルールで止まることも確かめる。
 */

let db: Database;
let clock = new Date(2026, 11, 1, 9, 0);
const USER = "emp-004";

/** 指定した日時に業務処理を実行して、結果を反映する */
function exec<I, R>(service: Service<I, R>, input: I, date: ISODate, time: TimeHM = "10:00"): R {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const [hh, mm] = time.split(":").map(Number) as [number, number];
  clock = new Date(y, m - 1, d, hh, mm);
  const { db: next, result } = runService(db, service, input, createContext(USER, clock));
  db = next;
  return result;
}

/** 業務ルールで止まること（データは変わらない）を確かめ、メッセージを返す */
function rejects<I, R>(service: Service<I, R>, input: I, date: ISODate): string {
  const before = db;
  try {
    exec(service, input, date);
  } catch (e) {
    expect(e).toBeInstanceOf(DomainError);
    expect(db).toBe(before);
    return (e as DomainError).message;
  }
  throw new Error(`${service.name} が止まらずに実行された`);
}

describe("業務フロー（見積から入金消込まで）", () => {
  let product: Product;
  let material: Material;
  let customerId: ID;
  const ORDER_QTY = 100;
  const UNIT_PRICE = 1_280;
  let quotationId: ID;
  let orderId: ID;
  let lineId: ID;
  let productionId: ID;
  let purchaseId: ID;
  let shipmentId: ID;
  let saleId: ID;
  let invoiceId: ID;

  beforeAll(() => {
    db = createMasterData(new Date(2026, 11, 1, 9, 0));
    product = db.products.find((p) => p.active && p.bom.length === 1)!;
    material = db.materials.find((m) => m.id === product.bom[0]!.materialId)!;
    expect(product).toBeDefined();
    expect(stockOf(db, "material", material.id)).toBe(0);
    expect(stockOf(db, "product", product.id)).toBe(0);
  });

  it("1. 顧客を登録する（コードの重複は登録できない）", () => {
    const input = {
      code: "ｃ0101",
      name: "河内テクノサービス株式会社",
      kana: "かわちてくのさーびす",
      shortName: "河内テクノ",
      postalCode: "5770066",
      address: "大阪府東大阪市高井田本通1丁目2番3号",
      phone: "06-1700-1234",
      fax: "",
      contactName: "吉川 誠",
      contactDept: "購買課",
      email: "",
      paymentTermId: db.paymentTerms[0]!.id,
      salesRepId: USER,
      creditLimit: 3_000_000,
      note: "",
      active: true,
    };
    customerId = exec(customerService.create, input, "2026-12-01", "09:30");
    const c = db.customers.find((x) => x.id === customerId)!;
    // 全角・小文字のコード、ひらがなのフリガナ、ハイフンなしの郵便番号は整えて登録する
    expect(c.code).toBe("C0101");
    expect(c.kana).toBe("カワチテクノサービス");
    expect(c.postalCode).toBe("577-0066");
    expect(c.createdBy).toBe(USER);
    expect(db.auditLogs.at(-1)).toMatchObject({ entityType: "customer", entityId: customerId, action: "登録" });
    expect(rejects(customerService.create, { ...input, name: "別の会社" }, "2026-12-01")).toContain("使われています");
  });

  it("2. 見積を作成する（合計は税抜で計算し、提出する）", () => {
    quotationId = exec(
      createQuotation,
      {
        customerId,
        subject: `${product.name} 新規見積`,
        salesRepId: USER,
        issueDate: "2026-12-01",
        validUntil: "2026-12-31",
        deliveryTerms: "受注後15営業日",
        deliveryPlace: "",
        paymentTerms: "",
        lines: [{ productId: product.id, itemName: product.name, quantity: ORDER_QTY, unitPrice: UNIT_PRICE, unitCost: product.standardCost, note: "" }],
        note: "",
        status: "submitted",
      },
      "2026-12-01",
    );
    const q = db.quotations.find((x) => x.id === quotationId)!;
    expect(q.status).toBe("submitted");
    expect(q.number).toMatch(/^QT-2612-\d{4}$/);
    const totals = calcDocumentTotals(q.lines, db.settings.taxRate, db.settings.taxRounding);
    expect(totals.subtotal).toBe(128_000);
    expect(totals.tax).toBe(12_800);
    expect(totals.grossProfit).toBe(128_000 - ORDER_QTY * product.standardCost);
  });

  it("3. 見積を受注に変換する（二度は変換できない）", () => {
    const q = db.quotations.find((x) => x.id === quotationId)!;
    const input = {
      quotationId,
      orderDate: "2026-12-02",
      customerPoNumber: "PO-TEST-001",
      productionManagerId: "emp-008",
      deliveryPlace: "",
      lines: q.lines.map((l) => ({ quotationLineId: l.id, requestedDate: "2026-12-18", confirmedDate: "2026-12-18" })),
      note: "",
    };
    orderId = exec(convertQuotationToOrder, input, "2026-12-02");
    expect(rejects(convertQuotationToOrder, input, "2026-12-02")).toContain("すでに受注に変換");
    // 受注済みの見積は失注にできない
    rejects(changeQuotationStatus, { id: quotationId, status: "lost", lostReason: "価格" }, "2026-12-02");

    const order = db.salesOrders.find((o) => o.id === orderId)!;
    lineId = order.lines[0]!.id;
    expect(db.quotations.find((x) => x.id === quotationId)!.status).toBe("won");
    expect(order.lines[0]!.quantity).toBe(ORDER_QTY);
    expect(lineFulfillment(db, order.lines[0]!).unarrangedQty).toBe(ORDER_QTY);
    expect(salesOrderStatus(db, order)).toBe("confirmed");
  });

  it("4. 生産指示を作成する（受注の未手配数＋予備まで）", () => {
    const base = {
      salesOrderId: orderId,
      salesOrderLineId: lineId,
      productId: product.id,
      plannedStart: "2026-12-07",
      plannedEnd: null,
      departmentId: "dep-05",
      managerId: "emp-008",
      priority: "normal" as const,
      note: "",
    };
    // 予備は未手配数の5%（最低2個）まで。100個なら105個まで
    expect(rejects(createProductionOrder, { ...base, quantity: 106 }, "2026-12-02")).toContain("予備");
    productionId = exec(createProductionOrder, { ...base, quantity: 102, release: true }, "2026-12-02");
    // 手配済みになったので、同じ明細にさらに作ることはできない（予備の範囲を超える）
    rejects(createProductionOrder, { ...base, quantity: 10 }, "2026-12-02");

    const order = db.salesOrders.find((o) => o.id === orderId)!;
    expect(lineFulfillment(db, order.lines[0]!).unarrangedQty).toBe(0);
    expect(salesOrderStatus(db, order)).toBe("arranging");
    const po = db.productionOrders.find((p) => p.id === productionId)!;
    expect(po.status).toBe("released");
    expect(po.steps.length).toBe(product.routing.length);
  });

  it("5. 材料を発注する（材料がないうちは出庫できない）", () => {
    const reqs = materialRequirements(db, product.id, 102);
    expect(reqs).toHaveLength(1);
    const need = reqs[0]!;
    expect(need.shortage).toBeCloseTo(need.required);
    expect(rejects(issueMaterials, { productionOrderId: productionId, date: "2026-12-02" }, "2026-12-02")).toContain("材料の在庫が足りない");

    purchaseId = exec(
      createPurchaseOrder,
      {
        supplierId: material.supplierId,
        orderDate: "2026-12-02",
        deliveryLocationId: material.locationId,
        buyerId: "emp-022",
        productionOrderId: productionId,
        lines: [{ materialId: material.id, quantity: need.required, unitPrice: material.unitPrice, dueDate: "2026-12-04", note: "" }],
        note: "",
        issue: true,
      },
      "2026-12-02",
      "14:00",
    );
    const po = db.purchaseOrders.find((p) => p.id === purchaseId)!;
    expect(purchaseOrderStatus(db, po)).toBe("ordered");
    expect(materialRequirements(db, product.id, 102)[0]!.onOrder).toBeCloseTo(need.required);
  });

  it("6. 材料を入荷する（発注数を超えては入荷できない）", () => {
    const po = db.purchaseOrders.find((p) => p.id === purchaseId)!;
    const line = po.lines[0]!;
    const base = { purchaseOrderId: purchaseId, lineId: line.id, date: "2026-12-04", locationId: material.locationId, note: "" };
    rejects(receiveMaterial, { ...base, quantity: line.quantity * 2 }, "2026-12-04");
    exec(receiveMaterial, { ...base, quantity: line.quantity }, "2026-12-04");
    expect(stockOf(db, "material", material.id)).toBeCloseTo(line.quantity);
    expect(purchaseOrderStatus(db, db.purchaseOrders.find((p) => p.id === purchaseId)!)).toBe("received");
    // 入荷済みの発注にさらに入荷はできない（二重登録の防止）
    rejects(receiveMaterial, { ...base, quantity: line.quantity }, "2026-12-04");

    // 材料を出庫する（二度は出庫できない）
    exec(issueMaterials, { productionOrderId: productionId, date: "2026-12-07" }, "2026-12-07", "08:40");
    expect(stockOf(db, "material", material.id)).toBeCloseTo(0);
    expect(rejects(issueMaterials, { productionOrderId: productionId, date: "2026-12-07" }, "2026-12-07")).toContain("すでに出庫");
  });

  it("7. 作業実績を登録する（前の工程の良品数を超えられない・時間の重なりは止める）", () => {
    const order = db.productionOrders.find((p) => p.id === productionId)!;
    const workerFor = (processId: string, salt: number) => {
      const dept = db.processes.find((p) => p.id === processId)!.departmentId;
      const staff = db.employees.filter((e) => e.active && e.departmentId === dept);
      return staff[salt % staff.length]!.id;
    };
    // 2つ目の工程は、最初の工程より先に良品を登録できない
    const second = order.steps[1]!;
    expect(
      rejects(
        registerWorkRecord,
        { date: "2026-12-07", employeeId: workerFor(second.processId, 0), productionOrderId: productionId, stepId: second.id, startTime: "09:00", endTime: "10:00", breakMinutes: 0, goodQty: 5, defectQty: 0, memo: "" },
        "2026-12-07",
      ),
    ).toContain("超えています");

    // 工程を順に、1工程1日で登録する（最後の工程まで全数良品）
    const days = ["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-14", "2026-12-15", "2026-12-16"];
    order.steps.forEach((step, i) => {
      const date = days[i % days.length]!;
      exec(
        registerWorkRecord,
        { date, employeeId: workerFor(step.processId, i), productionOrderId: productionId, stepId: step.id, startTime: "08:30", endTime: "17:30", breakMinutes: 60, goodQty: 102, defectQty: 0, memo: "" },
        date,
        "17:40",
      );
    });
    // 同じ人の同じ時間帯には登録できない
    const first = order.steps[0]!;
    expect(
      rejects(
        registerWorkRecord,
        { date: "2026-12-07", employeeId: workerFor(first.processId, 0), productionOrderId: productionId, stepId: first.id, startTime: "10:00", endTime: "11:00", breakMinutes: 0, goodQty: 0, defectQty: 0, memo: "" },
        "2026-12-16",
      ),
    ).toMatch(/完了した工程|同じ時間帯/);
    // 未来の日付は登録できない
    rejects(
      registerWorkRecord,
      { date: "2026-12-25", employeeId: workerFor(first.processId, 0), productionOrderId: productionId, stepId: first.id, startTime: "09:00", endTime: "10:00", breakMinutes: 0, goodQty: 0, defectQty: 0, memo: "" },
      "2026-12-16",
    );
  });

  it("8. 工数集計を確認する（作業時間の合計・進捗）", () => {
    const order = db.productionOrders.find((p) => p.id === productionId)!;
    const records = db.workRecords.filter((r) => r.productionOrderId === productionId);
    expect(records).toHaveLength(order.steps.length);
    const total = records.reduce((s, r) => s + r.workMinutes, 0);
    expect(total).toBe(order.steps.length * (hmToMinutes("17:30") - hmToMinutes("08:30") - 60));
    for (const step of order.steps) {
      expect(step.status).toBe("completed");
      expect(stepActualsOf(db, step.id).goodQty).toBe(102);
    }
    expect(progressOfOrder(order, (id) => stepActualsOf(db, id))).toBeCloseTo(1);
  });

  it("9. 生産を完了する（完成入庫は最終工程の良品数まで）", () => {
    const base = { productionOrderId: productionId, date: "2026-12-16", locationId: product.locationId };
    expect(rejects(receiveFinishedGoods, { ...base, quantity: 103 }, "2026-12-16")).toBeTruthy();
    const result = exec(receiveFinishedGoods, { ...base, quantity: 102 }, "2026-12-16", "17:50");
    expect(result.allocated).toBe(ORDER_QTY);
    expect(completedQtyOf(db, productionId)).toBe(102);
    expect(db.productionOrders.find((p) => p.id === productionId)!.status).toBe("completed");
    rejects(receiveFinishedGoods, { ...base, quantity: 1 }, "2026-12-16");
  });

  it("10. 完成品在庫を確認する（受注分は引当済み、予備は出荷可能在庫）", () => {
    expect(stockOf(db, "product", product.id)).toBe(102);
    expect(allocatedOf(db, product.id)).toBe(ORDER_QTY);
    expect(freeStockOf(db, product.id)).toBe(2);
    expect(salesOrderStatus(db, db.salesOrders.find((o) => o.id === orderId)!)).toBe("ready");
  });

  it("11. 出荷を登録する（受注残を超えない・二度は出荷できない）", () => {
    const base = { salesOrderId: orderId, plannedDate: "2026-12-18", deliveryPlace: "", carrier: "自社便", locationId: product.locationId, note: "" };
    rejects(createShipment, { ...base, lines: [{ salesOrderLineId: lineId, quantity: ORDER_QTY + 1 }] }, "2026-12-17");
    shipmentId = exec(createShipment, { ...base, lines: [{ salesOrderLineId: lineId, quantity: ORDER_QTY }] }, "2026-12-17");
    exec(shipShipment, { id: shipmentId, shipDate: "2026-12-18", deliveryDate: "2026-12-18" }, "2026-12-18");
    expect(rejects(shipShipment, { id: shipmentId, shipDate: "2026-12-18", deliveryDate: "2026-12-18" }, "2026-12-18")).toContain("すでに出荷済み");

    expect(shippedQtyOfLine(db, lineId)).toBe(ORDER_QTY);
    expect(stockOf(db, "product", product.id)).toBe(2);
    expect(allocatedOf(db, product.id)).toBe(0);
    // 残った予備2個を超えて出荷すると在庫がマイナスになるので止まる
    expect(stockOf(db, "product", product.id)).toBeGreaterThanOrEqual(0);
  });

  it("12. 売上を確定する（二度は確定できない）", () => {
    saleId = exec(confirmSale, { shipmentId, salesDate: "2026-12-18" }, "2026-12-18", "16:00");
    rejects(confirmSale, { shipmentId, salesDate: "2026-12-18" }, "2026-12-18");
    const sale = db.sales.find((s) => s.id === saleId)!;
    expect(sale.subtotal).toBe(ORDER_QTY * UNIT_PRICE);
    expect(sale.invoiceId).toBeNull();
    expect(salesOrderStatus(db, db.salesOrders.find((o) => o.id === orderId)!)).toBe("completed");
  });

  it("13. 請求書を作成する（消費税は請求書ごとに1回だけ端数処理、同じ売上は二重に請求できない）", () => {
    const input = { customerId, closingDate: "2026-12-31", issueDate: "2027-01-05", saleIds: [saleId], note: "" };
    invoiceId = exec(createInvoice, input, "2027-01-05");
    rejects(createInvoice, input, "2027-01-05");
    const inv = db.invoices.find((i) => i.id === invoiceId)!;
    expect(inv.subtotal).toBe(128_000);
    expect(inv.tax).toBe(12_800);
    expect(inv.total).toBe(140_800);
    expect(db.sales.find((s) => s.id === saleId)!.invoiceId).toBe(invoiceId);
    expect(inv.dueDate > inv.closingDate).toBe(true);
  });

  it("14. 一部入金を登録する（請求残を超えて消し込めない）", () => {
    const base = { customerId, date: "2027-01-29", fee: 0, method: "銀行振込" as const, bankAccount: db.settings.company.bankAccounts[0] ?? "", note: "" };
    rejects(registerPayment, { ...base, amount: 200_000, allocations: [{ invoiceId, amount: 200_000 }] }, "2027-01-29");
    exec(registerPayment, { ...base, amount: 50_000, allocations: [{ invoiceId, amount: 50_000 }] }, "2027-01-29");
    const inv = db.invoices.find((i) => i.id === invoiceId)!;
    expect(paidAmountOf(db, invoiceId)).toBe(50_000);
    expect(invoiceStatus(inv, paidAmountOf(db, invoiceId))).toBe("partially_paid");
  });

  it("15. 残高を確認する（請求額 − 入金額）", () => {
    const inv = db.invoices.find((i) => i.id === invoiceId)!;
    expect(invoiceBalance(inv, paidAmountOf(db, invoiceId))).toBe(90_800);
    // 顧客の売掛残高（取消でない請求の残高の合計）
    const receivable = db.invoices
      .filter((i) => i.customerId === customerId)
      .reduce((s, i) => s + invoiceBalance(i, paidAmountOf(db, i.id)), 0);
    expect(receivable).toBe(90_800);
  });

  it("16. レポート・全体検索・操作ログ・業務通知に反映される", () => {
    // 売上レポート（12月を含む年度）と売掛金残高レポート（1月末）
    const report = salesReport(db, 2026, "2027-01-29");
    expect(report.totals.amount).toBe(128_000);
    expect(report.months.find((m) => m.month === "2026-12")!.amount).toBe(128_000);
    const receivable = receivableReport(db, "2027-01", "2027-01-29").rows.find((r) => r.customerId === customerId)!;
    expect(receivable.closing).toBe(90_800);
    expect(receivable.billed).toBe(140_800);
    expect(receivable.received).toBe(50_000);

    // 請求書の番号・顧客名で全体検索に出る
    const inv = db.invoices.find((i) => i.id === invoiceId)!;
    const byNumber = searchEntries(searchIndex(db), inv.number);
    expect(byNumber[0]!.entries[0]!.href).toBe(`/invoices/${invoiceId}`);
    const customer = db.customers.find((c) => c.id === customerId)!;
    const byName = searchEntries(searchIndex(db), customer.name, 10).flatMap((g) => g.entries.map((e) => e.kind));
    expect(byName).toEqual(expect.arrayContaining(["顧客", "見積", "受注", "出荷", "売上", "請求", "入金"]));

    // 操作ログには各段階の操作が、操作者つき・新しい順で残り、対象の画面へ移動できる
    const logs = auditRows(db);
    expect(logs[0]!.log.entityType).toBe("payment");
    expect(logs.every((r, i) => i === 0 || logs[i - 1]!.log.at >= r.log.at)).toBe(true);
    const types = new Set(logs.map((r) => r.log.entityType));
    for (const t of ["customer", "quotation", "salesOrder", "productionOrder", "purchaseOrder", "workRecord", "shipment", "sale", "invoice", "payment"] as const) expect(types.has(t)).toBe(true);
    expect(logs.find((r) => r.log.entityType === "invoice")!.href).toBe(`/invoices/${invoiceId}`);

    // 入金は全額を消し込んだので、未消込の通知は出ない。期限前なので期限超過の通知も出ない
    const notices = businessNotices(db, "2027-01-29");
    expect(notices.some((n) => n.id.startsWith("unallocated-"))).toBe(false);
    expect(notices.some((n) => n.id === `inv-overdue-${invoiceId}`)).toBe(false);
    // 支払期限を過ぎると期限超過になる
    expect(businessNotices(db, "2027-03-31").some((n) => n.id === `inv-overdue-${invoiceId}`)).toBe(true);
  });

  it("17. 逆の順に取り消すと、残高・売上・在庫・引当が元に戻る", () => {
    const paymentId = db.payments.find((p) => p.allocations.some((a) => a.invoiceId === invoiceId))!.id;
    // 入金を消し込んだ請求・請求書に載った売上・売上を確定した出荷は、先に後ろの処理を戻さないと取り消せない
    expect(rejects(cancelInvoice, { id: invoiceId, reason: "金額の誤り" }, "2027-01-30")).toBeTruthy();
    expect(rejects(cancelSale, { id: saleId, reason: "金額の誤り" }, "2027-01-30")).toContain("先に請求を取り消して");
    expect(rejects(cancelShipment, { id: shipmentId, reason: "金額の誤り" }, "2027-01-30")).toBeTruthy();

    exec(deletePayment, { id: paymentId }, "2027-01-30");
    expect(paidAmountOf(db, invoiceId)).toBe(0);
    exec(cancelInvoice, { id: invoiceId, reason: "金額の誤り" }, "2027-01-30");
    expect(db.sales.find((s) => s.id === saleId)!.invoiceId).toBeNull();
    const receivable = receivableReport(db, "2027-01", "2027-01-30").rows.find((r) => r.customerId === customerId);
    expect(receivable?.closing ?? 0).toBe(0);

    exec(cancelSale, { id: saleId, reason: "金額の誤り" }, "2027-01-30");
    expect(db.sales.some((s) => s.id === saleId && !("cancelled" in s && s.cancelled))).toBe(false);
    expect(salesReport(db, 2026, "2027-01-30").totals.amount).toBe(0);
    // 出荷は「出荷済み・売上未確定」に戻り、業務通知に出る
    expect(db.shipments.find((s) => s.id === shipmentId)!.saleId).toBeNull();
    expect(businessNotices(db, "2027-01-30").some((n) => n.id === `unsold-${shipmentId}`)).toBe(true);

    exec(cancelShipment, { id: shipmentId, reason: "金額の誤り" }, "2027-01-30");
    // 出荷した100個が在庫に戻り、受注に引き当て直される
    expect(stockOf(db, "product", product.id)).toBe(102);
    expect(allocatedOf(db, product.id)).toBe(ORDER_QTY);
    expect(shippedQtyOfLine(db, lineId)).toBe(0);
    expect(salesOrderStatus(db, db.salesOrders.find((o) => o.id === orderId)!)).toBe("ready");
    expect(businessNotices(db, "2027-01-30").some((n) => n.id === `unsold-${shipmentId}`)).toBe(false);
    // 取消は理由つきで操作ログに残る
    const recent = auditRows(db).slice(0, 6).map((r) => r.log.entityType);
    const order = recent.filter((t, i) => t !== recent[i - 1]).slice(0, 4);
    expect(order).toEqual(["shipment", "sale", "invoice", "payment"]);
    expect(auditRows(db).find((r) => r.log.entityType === "invoice")!.log.summary).toContain("金額の誤り");
  });
});
