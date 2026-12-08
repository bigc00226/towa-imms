import { beforeEach, describe, expect, it } from "vitest";
import { createMasterData } from "@/data/initial-data";
import { createContext, DomainError, runService, type Service } from "@/services/core";
import { registerManualMovement } from "@/services/inventory";
import {
  cancelPurchaseOrder,
  cancelReceipt,
  createPurchaseOrder,
  deletePurchaseOrder,
  issuePurchaseOrder,
  receiveMaterial,
  updatePurchaseOrder,
  type PurchaseOrderInput,
} from "@/services/purchasing";
import {
  allocateStock,
  cancelSalesOrder,
  changeQuotationStatus,
  convertQuotationToOrder,
  createQuotation,
  createSalesOrder,
  deleteSalesOrder,
  duplicateQuotation,
  releaseAllocation,
  updateQuotation,
  updateSalesOrder,
  type QuotationInput,
  type SalesOrderInput,
} from "@/services/sales";
import { freeStockOf, stockOf } from "@/selectors/inventory";
import { openPurchaseQtyOf, purchaseOrderStatus } from "@/selectors/purchasing";
import type { ID, ISODate } from "@/types/common";
import type { Database } from "@/types/database";
import type { Customer, Material, Product } from "@/types/masters";

/**
 * Phase 4（見積・受注・発注・入荷）の業務ルール。
 * 画面から呼ぶのと同じ業務処理を直接実行し、止めるべき操作が止まり（データは変わらない）、
 * エラーの原因の項目（field）が画面の入力欄と結び付くことを確かめる。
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

/** マスタを直接書き換える（無効化などの準備用） */
function patch<K extends "customers" | "products" | "materials" | "suppliers">(key: K, id: ID, values: Partial<Database[K][number]>) {
  db = { ...db, [key]: (db[key] as { id: ID }[]).map((x) => (x.id === id ? { ...x, ...values } : x)) } as Database;
}

let customer: Customer;
let product: Product;
let material: Material;

beforeEach(() => {
  db = createMasterData(new Date(2026, 11, 1, 9, 0));
  customer = db.customers.find((c) => c.active && c.creditLimit > 0)!;
  // 個数で数える（小数を使わない単位の）製品
  product = db.products.find((p) => p.active && !db.units.find((u) => u.id === p.unitId)!.allowDecimal)!;
  material = db.materials.find((m) => m.active)!;
});

function quotationInput(over: Partial<QuotationInput> = {}): QuotationInput {
  return {
    customerId: customer.id,
    subject: "精密部品 見積",
    salesRepId: USER,
    issueDate: TODAY,
    validUntil: "2026-12-31",
    deliveryTerms: "受注後15営業日",
    deliveryPlace: "",
    paymentTerms: "",
    lines: [{ productId: product.id, itemName: product.name, quantity: 10, unitPrice: 1_000, unitCost: 600, note: "" }],
    note: "",
    ...over,
  };
}

function orderInput(over: Partial<SalesOrderInput> = {}): SalesOrderInput {
  return {
    customerId: customer.id,
    customerPoNumber: "PO-1",
    orderDate: TODAY,
    salesRepId: USER,
    productionManagerId: null,
    deliveryPlace: "",
    lines: [{ productId: product.id, itemName: product.name, quantity: 10, unitPrice: 1_000, unitCost: 600, requestedDate: "2026-12-20", confirmedDate: "2026-12-20", note: "" }],
    note: "",
    ...over,
  };
}

function poInput(over: Partial<PurchaseOrderInput> = {}): PurchaseOrderInput {
  return {
    supplierId: material.supplierId,
    orderDate: TODAY,
    deliveryLocationId: material.locationId,
    buyerId: USER,
    productionOrderId: null,
    lines: [{ materialId: material.id, quantity: 100, unitPrice: 50, dueDate: "2026-12-15", note: "" }],
    note: "",
    ...over,
  };
}

/** 製品の在庫を入れる */
function stockProduct(qty: number) {
  exec(registerManualMovement, { kind: "inbound", itemType: "product", itemId: product.id, locationId: product.locationId, quantity: qty, date: TODAY, reason: "テスト用の入庫" });
}

describe("見積", () => {
  it("有効期限が見積日より前なら、有効期限の欄にエラーを出す", () => {
    const e = rejects(createQuotation, quotationInput({ validUntil: "2026-12-01" }));
    expect(e.field).toBe("validUntil");
  });

  it("取引停止の顧客・廃番の製品では新しく作れない", () => {
    patch("customers", customer.id, { active: false });
    expect(rejects(createQuotation, quotationInput()).message).toContain("取引停止中");
    patch("customers", customer.id, { active: true });
    patch("products", product.id, { active: false });
    const e = rejects(createQuotation, quotationInput());
    expect(e.message).toContain("1行目の製品");
    expect(e.field).toBe("lines.0.productId");
  });

  it("小数を使わない単位の製品に小数の数量は入れられない", () => {
    const e = rejects(createQuotation, quotationInput({ lines: [{ productId: product.id, itemName: product.name, quantity: 1.5, unitPrice: 1_000, unitCost: 600, note: "" }] }));
    expect(e.field).toBe("lines.0.quantity");
  });

  it("あとから無効にした顧客・製品のままでも、既存の見積は更新できる", () => {
    const id = exec(createQuotation, quotationInput());
    patch("customers", customer.id, { active: false });
    patch("products", product.id, { active: false });
    const q = db.quotations.find((x) => x.id === id)!;
    exec(updateQuotation, { ...quotationInput({ subject: "件名を変更" }), id, lines: q.lines.map((l) => ({ ...l, quantity: 20 })) });
    const updated = db.quotations.find((x) => x.id === id)!;
    expect(updated.subject).toBe("件名を変更");
    // 明細の ID は引き継ぎ、変更前後を変更履歴に残す
    expect(updated.lines[0]!.id).toBe(q.lines[0]!.id);
    const log = db.auditLogs.at(-1)!;
    expect(log.action).toBe("更新");
    expect(log.changes?.some((c) => c.label === "件名")).toBe(true);
    expect(log.changes?.some((c) => c.label.includes("合計"))).toBe(true);
  });

  it("他の見積の明細 ID を渡しても、その ID は使わない", () => {
    const a = exec(createQuotation, quotationInput());
    const b = exec(createQuotation, quotationInput());
    const foreign = db.quotations.find((x) => x.id === a)!.lines[0]!.id;
    exec(updateQuotation, { ...quotationInput(), id: b, lines: [{ id: foreign, productId: product.id, itemName: product.name, quantity: 5, unitPrice: 900, unitCost: 600, note: "" }] });
    expect(db.quotations.find((x) => x.id === b)!.lines[0]!.id).not.toBe(foreign);
  });

  it("有効期限を過ぎた見積は提出済みにできない。複製すると作成中の新しい見積になる", () => {
    const id = exec(createQuotation, quotationInput({ issueDate: "2026-11-01", validUntil: "2026-11-30" }), "2026-11-01");
    expect(rejects(changeQuotationStatus, { id, status: "submitted" }).message).toContain("有効期限");
    const copy = exec(duplicateQuotation, { id });
    const q = db.quotations.find((x) => x.id === copy)!;
    expect(q.status).toBe("draft");
    expect(q.copiedFromId).toBe(id);
    expect(q.issueDate).toBe(TODAY);
    expect(q.validUntil > TODAY).toBe(true);
  });

  it("失注には理由が要る（理由の欄にエラーを出す）", () => {
    const id = exec(createQuotation, { ...quotationInput(), status: "submitted" });
    expect(rejects(changeQuotationStatus, { id, status: "lost", lostReason: " " }).field).toBe("lostReason");
    exec(changeQuotationStatus, { id, status: "lost", lostReason: "価格" });
    expect(db.quotations.find((x) => x.id === id)!.status).toBe("lost");
  });
});

describe("受注", () => {
  it("見積から変換すると見積は受注済みになり、受注を削除すると商談中に戻る", () => {
    const qid = exec(createQuotation, { ...quotationInput(), status: "submitted" });
    const q = db.quotations.find((x) => x.id === qid)!;
    const input = {
      quotationId: qid,
      orderDate: TODAY,
      customerPoNumber: "PO-9",
      productionManagerId: null,
      deliveryPlace: "",
      lines: q.lines.map((l) => ({ quotationLineId: l.id, requestedDate: "2026-12-20", confirmedDate: "2026-12-22" })),
      note: "",
    };
    // 納期は受注日以降
    expect(rejects(convertQuotationToOrder, { ...input, lines: [{ ...input.lines[0]!, confirmedDate: "2026-12-01" }] }).field).toBe("lines.0.confirmedDate");
    const orderId = exec(convertQuotationToOrder, input);
    expect(db.quotations.find((x) => x.id === qid)).toMatchObject({ status: "won", orderId });
    expect(rejects(convertQuotationToOrder, input).message).toContain("すでに受注に変換");

    exec(deleteSalesOrder, { id: orderId });
    expect(db.salesOrders.some((o) => o.id === orderId)).toBe(false);
    expect(db.quotations.find((x) => x.id === qid)).toMatchObject({ status: "negotiating", orderId: null });
  });

  it("与信限度額を超えて登録すると、超えた額を操作ログに残す", () => {
    const id = exec(createSalesOrder, { ...orderInput(), creditOver: 123_456 });
    const log = db.auditLogs.filter((l) => l.entityId === id).at(-1)!;
    expect(log.summary).toContain("与信限度額を ¥123,456 超えて登録");
  });

  it("引当は出荷可能な在庫まで。引き当てた受注は削除できず、数量は引当数より減らせない", () => {
    const id = exec(createSalesOrder, orderInput());
    const line = () => db.salesOrders.find((o) => o.id === id)!.lines[0]!;
    // 在庫がないと引き当てられない
    expect(rejects(allocateStock, { orderId: id, lineId: line().id, quantity: 1 }).field).toBe("quantity");
    stockProduct(6);
    exec(allocateStock, { orderId: id, lineId: line().id, quantity: 6 });
    expect(line().allocatedQty).toBe(6);
    expect(freeStockOf(db, product.id)).toBe(0);
    // 出荷残（未引当）を超える数・小数は入れられない
    stockProduct(10);
    expect(rejects(allocateStock, { orderId: id, lineId: line().id, quantity: 5 }).message).toContain("出荷残");
    expect(rejects(allocateStock, { orderId: id, lineId: line().id, quantity: 0.5 }).field).toBe("quantity");

    expect(rejects(deleteSalesOrder, { id }).message).toContain("引き当てている");
    const e = rejects(updateSalesOrder, { ...orderInput(), id, lines: [{ ...orderInput().lines[0]!, id: line().id, quantity: 5 }] });
    expect(e.field).toBe("lines.0.quantity");

    // 解除は引当数まで
    expect(rejects(releaseAllocation, { orderId: id, lineId: line().id, quantity: 7 }).field).toBe("quantity");
    exec(releaseAllocation, { orderId: id, lineId: line().id, quantity: 2 });
    expect(line().allocatedQty).toBe(4);
  });

  it("受注を取り消すと引当が外れ、取り消した受注は変更・削除できない", () => {
    const id = exec(createSalesOrder, orderInput());
    stockProduct(10);
    exec(allocateStock, { orderId: id, lineId: db.salesOrders.find((o) => o.id === id)!.lines[0]!.id, quantity: 10 });
    exec(cancelSalesOrder, { id, reason: "先方の計画変更" });
    const order = db.salesOrders.find((o) => o.id === id)!;
    expect(order.cancelled).toBe(true);
    expect(order.lines[0]!.allocatedQty).toBe(0);
    expect(freeStockOf(db, product.id)).toBe(10);
    rejects(updateSalesOrder, { ...orderInput(), id });
    expect(rejects(deleteSalesOrder, { id }).message).toContain("記録として残す");
  });

  it("取引停止の顧客には新しく受注できない", () => {
    patch("customers", customer.id, { active: false });
    const e = rejects(createSalesOrder, orderInput());
    expect(e.field).toBe("customerId");
    expect(e.message).toContain("取引停止中");
  });
});

describe("発注・入荷", () => {
  it("作成中 → 発注 → 分納 → 完納。発注残と在庫が連動する", () => {
    const id = exec(createPurchaseOrder, { ...poInput(), issue: false });
    const po = () => db.purchaseOrders.find((p) => p.id === id)!;
    const lineId = po().lines[0]!.id;
    expect(purchaseOrderStatus(db, po())).toBe("draft");
    // 作成中のうちは発注残に入らず、入荷も登録できない
    expect(openPurchaseQtyOf(db, material.id)).toBe(0);
    expect(rejects(receiveMaterial, { purchaseOrderId: id, lineId, date: TODAY, quantity: 10, locationId: material.locationId, note: "" }).message).toContain("作成中");

    exec(issuePurchaseOrder, { id });
    expect(openPurchaseQtyOf(db, material.id)).toBe(100);

    exec(receiveMaterial, { purchaseOrderId: id, lineId, date: TODAY, quantity: 40, locationId: material.locationId, note: "" });
    expect(purchaseOrderStatus(db, po())).toBe("partially_received");
    expect(openPurchaseQtyOf(db, material.id)).toBe(60);
    expect(stockOf(db, "material", material.id)).toBe(40);
    expect(db.auditLogs.at(-1)!.summary).toContain("分納");

    // 発注残を超える数は入れられない
    expect(rejects(receiveMaterial, { purchaseOrderId: id, lineId, date: TODAY, quantity: 61, locationId: material.locationId, note: "" }).field).toBe("quantity");
    exec(receiveMaterial, { purchaseOrderId: id, lineId, date: TODAY, quantity: 60, locationId: material.locationId, note: "" });
    expect(purchaseOrderStatus(db, po())).toBe("received");
    expect(openPurchaseQtyOf(db, material.id)).toBe(0);
    expect(stockOf(db, "material", material.id)).toBe(100);
    expect(db.auditLogs.at(-1)!.summary).toContain("完納");
  });

  it("入荷日は発注日から今日まで。入荷場所は材料の保管場所に限る", () => {
    const id = exec(createPurchaseOrder, { ...poInput(), issue: true });
    const lineId = db.purchaseOrders.find((p) => p.id === id)!.lines[0]!.id;
    const base = { purchaseOrderId: id, lineId, date: TODAY, quantity: 10, locationId: material.locationId, note: "" };
    expect(rejects(receiveMaterial, { ...base, date: "2026-12-07" }).field).toBe("date");
    expect(rejects(receiveMaterial, { ...base, date: "2026-12-09" }).field).toBe("date");
    const productShelf = db.locations.find((l) => l.kind === "product" && l.active)!;
    expect(rejects(receiveMaterial, { ...base, locationId: productShelf.id }).field).toBe("locationId");
    expect(rejects(createPurchaseOrder, { ...poInput({ deliveryLocationId: productShelf.id }), issue: true }).field).toBe("deliveryLocationId");
  });

  it("入荷済みの明細は、単価・材料を変えられず、数量は入荷済数より減らせない。全数入荷後は変更できない", () => {
    const id = exec(createPurchaseOrder, { ...poInput(), issue: true });
    const line = db.purchaseOrders.find((p) => p.id === id)!.lines[0]!;
    exec(receiveMaterial, { purchaseOrderId: id, lineId: line.id, date: TODAY, quantity: 30, locationId: material.locationId, note: "" });
    const edit = (l: Partial<typeof line>) => ({ ...poInput(), id, lines: [{ ...line, ...l }] });
    expect(rejects(updatePurchaseOrder, edit({ unitPrice: 55 })).field).toBe("lines.0.unitPrice");
    expect(rejects(updatePurchaseOrder, edit({ quantity: 20 })).field).toBe("lines.0.quantity");
    const other = db.materials.find((m) => m.active && m.id !== material.id)!;
    expect(rejects(updatePurchaseOrder, edit({ materialId: other.id })).field).toBe("lines.0.materialId");
    // 入荷済数以上への変更と、納期の変更はできる（変更前後を履歴に残す）
    exec(updatePurchaseOrder, edit({ quantity: 30, dueDate: "2026-12-18" }));
    expect(db.auditLogs.at(-1)!.changes?.map((c) => c.label)).toEqual(expect.arrayContaining([expect.stringContaining("数量"), expect.stringContaining("納入予定日")]));
    // 30 に減らしたので全数入荷済み。以後は変更できない
    expect(purchaseOrderStatus(db, db.purchaseOrders.find((p) => p.id === id)!)).toBe("received");
    expect(rejects(updatePurchaseOrder, edit({ quantity: 30, note: "追記" })).message).toContain("全数入荷済み");
  });

  it("入荷のある発注は取り消せない。入荷を取り消せば取り消せ、理由が残る", () => {
    const id = exec(createPurchaseOrder, { ...poInput(), issue: true });
    const lineId = db.purchaseOrders.find((p) => p.id === id)!.lines[0]!.id;
    const receiptId = exec(receiveMaterial, { purchaseOrderId: id, lineId, date: TODAY, quantity: 10, locationId: material.locationId, note: "" });
    expect(rejects(cancelPurchaseOrder, { id, reason: "誤発注" }).message).toContain("入荷済み");
    expect(rejects(cancelReceipt, { id: receiptId, reason: "" }).field).toBe("reason");
    exec(cancelReceipt, { id: receiptId, reason: "数量の入力誤り" });
    expect(stockOf(db, "material", material.id)).toBe(0);
    exec(cancelPurchaseOrder, { id, reason: "誤発注" });
    expect(db.purchaseOrders.find((p) => p.id === id)).toMatchObject({ state: "cancelled", cancelReason: "誤発注" });
    expect(openPurchaseQtyOf(db, material.id)).toBe(0);
  });

  it("削除できるのは作成中の発注だけ。取引停止の仕入先には発注できない", () => {
    const draft = exec(createPurchaseOrder, { ...poInput(), issue: false });
    const ordered = exec(createPurchaseOrder, { ...poInput(), issue: true });
    expect(rejects(deletePurchaseOrder, { id: ordered }).message).toContain("作成中");
    exec(deletePurchaseOrder, { id: draft });
    expect(db.purchaseOrders.some((p) => p.id === draft)).toBe(false);

    patch("suppliers", material.supplierId, { active: false });
    const e = rejects(createPurchaseOrder, { ...poInput(), issue: true });
    expect(e.field).toBe("supplierId");
    expect(e.message).toContain("取引停止中");
  });
});
