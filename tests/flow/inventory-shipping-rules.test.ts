import { beforeEach, describe, expect, it } from "vitest";
import { createInitialData, createMasterData } from "@/data/initial-data";
import { createContext, DomainError, runService, type Service } from "@/services/core";
import {
  cancelStocktake,
  confirmStocktake,
  createStocktake,
  registerManualMovement,
  reverseMovement,
  saveStocktakeCounts,
  transferInventory,
  type ManualMovementInput,
} from "@/services/inventory";
import { allocateStock, createSalesOrder, type SalesOrderInput } from "@/services/sales";
import { cancelSale, cancelShipment, confirmSale, confirmSales, createShipment, shipmentBlockers, shipShipment, updateShipment, type ShipmentInput } from "@/services/shipping";
import { allocatedOf, freeStockOf, stockOf } from "@/selectors/inventory";
import { itemLedgerSummary, transactionRows } from "@/selectors/inventory-views";
import { shippedQtyOfLine } from "@/selectors/sales";
import { salesAnalysis, shippableLines } from "@/selectors/shipping-views";
import type { ID, ISODate } from "@/types/common";
import type { Database } from "@/types/database";
import type { Customer, Location, Material, Product } from "@/types/masters";

/**
 * Phase 6（在庫・棚卸・出荷・売上）の業務ルール。
 * 画面から呼ぶのと同じ業務処理を直接実行し、止めるべき操作が止まり（データは変わらない）、
 * エラーの原因の項目（field）が画面の入力欄と結び付くこと、出荷と製品在庫・受注の引当が食い違わないことを確かめる。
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

let customer: Customer;
let product: Product;
let material: Material;
let otherProductLocation: Location;

beforeEach(() => {
  db = createMasterData(new Date(2026, 11, 1, 9, 0));
  customer = db.customers.find((c) => c.active && c.creditLimit > 0)!;
  // 個数で数える（小数を使わない単位の）製品
  product = db.products.find((p) => p.active && !db.units.find((u) => u.id === p.unitId)!.allowDecimal)!;
  material = db.materials.find((m) => m.active)!;
  otherProductLocation = db.locations.find((l) => l.active && l.kind === "product" && l.id !== product.locationId)!;
});

function movement(over: Partial<ManualMovementInput> = {}): ManualMovementInput {
  return { kind: "inbound", itemType: "product", itemId: product.id, locationId: product.locationId, quantity: 10, date: TODAY, reason: "テスト", ...over };
}

function stockProduct(qty: number, locationId: ID = product.locationId) {
  exec(registerManualMovement, movement({ quantity: qty, locationId }));
}

function orderInput(over: Partial<SalesOrderInput> = {}, quantity = 10, confirmedDate: ISODate = "2026-12-20"): SalesOrderInput {
  return {
    customerId: customer.id,
    customerPoNumber: "PO-1",
    orderDate: TODAY,
    salesRepId: USER,
    productionManagerId: null,
    deliveryPlace: "本社工場",
    lines: [{ productId: product.id, itemName: product.name, quantity, unitPrice: 1_000, unitCost: 600, requestedDate: confirmedDate, confirmedDate, note: "" }],
    note: "",
    ...over,
  };
}

const orderOf = (id: ID) => db.salesOrders.find((o) => o.id === id)!;
const lineOf = (id: ID) => orderOf(id).lines[0]!;
const shipmentOf = (id: ID) => db.shipments.find((s) => s.id === id)!;

/** 受注を作り、必要なら引き当てる */
function makeOrder(allocate = 0, quantity = 10, confirmedDate: ISODate = "2026-12-20"): ID {
  const id = exec(createSalesOrder, orderInput({}, quantity, confirmedDate));
  if (allocate > 0) exec(allocateStock, { orderId: id, lineId: lineOf(id).id, quantity: allocate });
  return id;
}

function shipmentInput(orderId: ID, quantity: number, over: Partial<ShipmentInput> = {}): ShipmentInput {
  return {
    salesOrderId: orderId,
    plannedDate: TODAY,
    deliveryPlace: "本社工場",
    carrier: "自社便",
    locationId: product.locationId,
    lines: [{ salesOrderLineId: lineOf(orderId).id, quantity }],
    note: "",
    ...over,
  };
}

/** 出荷・製品在庫・受注の引当が食い違っていないこと */
function expectConsistent() {
  for (const p of db.products) {
    const stock = stockOf(db, "product", p.id);
    for (const loc of db.locations) expect(stockOf(db, "product", p.id, loc.id), `${p.name} の ${loc.name} の在庫`).toBeGreaterThanOrEqual(-1e-9);
    expect(allocatedOf(db, p.id), `${p.name} の引当`).toBeLessThanOrEqual(stock + 1e-9);
  }
  for (const o of db.salesOrders) {
    for (const l of o.lines) {
      expect(l.allocatedQty).toBeGreaterThanOrEqual(0);
      expect(l.allocatedQty + shippedQtyOfLine(db, l.id), `${o.number} の引当＋出荷済`).toBeLessThanOrEqual(l.quantity + 1e-9);
      if (o.cancelled) expect(l.allocatedQty).toBe(0);
    }
  }
  for (const s of db.shipments) {
    // 出荷の入出庫の合計 = 出荷した数量（取り消した出荷は戻しているので 0）
    const posted = db.inventoryTransactions.filter((t) => t.refType === "shipment" && t.refId === s.id).reduce((sum, t) => sum + t.quantity, 0);
    const expected = s.state === "shipped" ? -s.lines.reduce((sum, l) => sum + l.quantity, 0) : 0;
    expect(posted, `${s.number} の出庫`).toBeCloseTo(expected, 6);
    // 売上は出荷済みの出荷1件に1件だけ
    const sales = db.sales.filter((x) => x.shipmentId === s.id);
    expect(sales.length).toBeLessThanOrEqual(1);
    if (sales.length === 1) {
      expect(s.state).toBe("shipped");
      expect(s.saleId).toBe(sales[0]!.id);
    } else {
      expect(s.saleId).toBeNull();
    }
  }
}

describe("在庫処理（入庫・出庫・調整）", () => {
  it("入力の誤りは原因の項目にエラーを出す", () => {
    expect(rejects(registerManualMovement, movement({ kind: "adjustment", quantity: 0 })).field).toBe("quantity");
    expect(rejects(registerManualMovement, movement({ quantity: -5 })).field).toBe("quantity");
    expect(rejects(registerManualMovement, movement({ quantity: 1.5 })).field).toBe("quantity");
    expect(rejects(registerManualMovement, movement({ reason: "" })).field).toBe("reason");
    expect(rejects(registerManualMovement, movement({ date: "2026-12-09" })).field).toBe("date");
    // 材料を製品倉庫へは入れられない
    const e = rejects(registerManualMovement, movement({ itemType: "material", itemId: material.id, locationId: product.locationId }));
    expect(e.field).toBe("locationId");
    expect(e.message).toContain("材料の保管場所ではありません");
  });

  it("在庫より多くは出庫できず、受注に引き当てた在庫は残す", () => {
    stockProduct(10);
    expect(rejects(registerManualMovement, movement({ kind: "issue", quantity: 11 })).field).toBe("quantity");
    makeOrder(6);
    const e = rejects(registerManualMovement, movement({ kind: "issue", quantity: 5 }));
    expect(e.field).toBe("quantity");
    expect(e.message).toContain("出庫できるのは 4");
    exec(registerManualMovement, movement({ kind: "issue", quantity: 4 }));
    expect(stockOf(db, "product", product.id)).toBe(6);
    // 減らす調整はマイナスで入力する
    exec(registerManualMovement, movement({ kind: "adjustment", quantity: 2 }));
    expect(stockOf(db, "product", product.id)).toBe(8);
    expectConsistent();
  });

  it("取引をやめた品目は入庫できないが、残っている在庫は出庫できる", () => {
    stockProduct(5);
    db = { ...db, products: db.products.map((p) => (p.id === product.id ? { ...p, active: false } : p)) };
    expect(rejects(registerManualMovement, movement({ quantity: 1 })).field).toBe("itemId");
    exec(registerManualMovement, movement({ kind: "issue", quantity: 5, reason: "廃棄" }));
    expect(stockOf(db, "product", product.id)).toBe(0);
  });

  it("受払の集計は、期間の前の残高＋入−出が期間末の残高になる", () => {
    exec(registerManualMovement, movement({ quantity: 10, date: "2026-12-01" }));
    exec(registerManualMovement, movement({ kind: "issue", quantity: 3, date: "2026-12-05" }));
    exec(registerManualMovement, movement({ kind: "adjustment", quantity: 1, date: TODAY }));
    const s = itemLedgerSummary(db, "product", product.id, "2026-12-02", TODAY);
    expect(s).toEqual({ opening: 10, inQty: 1, outQty: 3, closing: 8 });
  });
});

describe("在庫移動と取消", () => {
  it("移動元と移動先が同じ・移動元の在庫が足りないときは止める", () => {
    stockProduct(5);
    const base = { itemType: "product" as const, itemId: product.id, fromLocationId: product.locationId, toLocationId: otherProductLocation.id, quantity: 3, date: TODAY, reason: "" };
    expect(rejects(transferInventory, { ...base, toLocationId: product.locationId }).field).toBe("toLocationId");
    expect(rejects(transferInventory, { ...base, quantity: 6 }).field).toBe("quantity");
    const wip = db.locations.find((l) => l.kind === "wip")!;
    expect(rejects(transferInventory, { ...base, toLocationId: wip.id }).field).toBe("toLocationId");
    exec(transferInventory, base);
    expect(stockOf(db, "product", product.id, product.locationId)).toBe(2);
    expect(stockOf(db, "product", product.id, otherProductLocation.id)).toBe(3);
    expect(stockOf(db, "product", product.id)).toBe(5);
  });

  it("引き当てた製品も保管場所の間で移動できる（引当は場所に依存しない）", () => {
    stockProduct(5);
    makeOrder(5);
    exec(transferInventory, { itemType: "product", itemId: product.id, fromLocationId: product.locationId, toLocationId: otherProductLocation.id, quantity: 5, date: TODAY, reason: "" });
    expect(freeStockOf(db, product.id)).toBe(0);
    expectConsistent();
  });

  it("手入力の入出庫は逆の記録で取り消し、二重には取り消せない", () => {
    const tx = exec(registerManualMovement, movement({ quantity: 10 }));
    const [reversal] = exec(reverseMovement, { id: tx.id, reason: "数量の誤り" });
    expect(reversal!.type).toBe("reversal");
    expect(reversal!.quantity).toBe(-10);
    expect(reversal!.refId).toBe(tx.id);
    expect(stockOf(db, "product", product.id)).toBe(0);
    // 元の記録は残る
    expect(db.inventoryTransactions.some((t) => t.id === tx.id)).toBe(true);
    expect(transactionRows(db).find((r) => r.tx.id === tx.id)!.reversed).toBe(true);
    expect(rejects(reverseMovement, { id: tx.id, reason: "再度" }).message).toContain("すでに取り消しています");
    expect(rejects(reverseMovement, { id: reversal!.id, reason: "再度" }).message).toContain("取消の記録は取り消せません");
    expect(rejects(reverseMovement, { id: tx.id, reason: "" }).field).toBe("reason");
  });

  it("出庫済みで在庫が残っていない入庫は取り消せない", () => {
    const tx = exec(registerManualMovement, movement({ quantity: 10 }));
    exec(registerManualMovement, movement({ kind: "issue", quantity: 8 }));
    expect(rejects(reverseMovement, { id: tx.id, reason: "誤り" }).message).toContain("在庫が足りません");
  });

  it("在庫移動の取消は、移動元と移動先の両方を戻す", () => {
    stockProduct(5);
    const { out, in: inTx } = exec(transferInventory, { itemType: "product", itemId: product.id, fromLocationId: product.locationId, toLocationId: otherProductLocation.id, quantity: 3, date: TODAY, reason: "" });
    const created = exec(reverseMovement, { id: out.id, reason: "場所の誤り" });
    expect(created).toHaveLength(2);
    expect(stockOf(db, "product", product.id, product.locationId)).toBe(5);
    expect(stockOf(db, "product", product.id, otherProductLocation.id)).toBe(0);
    // 入のほうからも、もう取り消せない
    expect(rejects(reverseMovement, { id: inTx.id, reason: "再度" }).message).toContain("すでに取り消しています");
  });

  it("出荷から作られた入出庫は、在庫処理の画面からは取り消せない", () => {
    stockProduct(10);
    const orderId = makeOrder(4);
    const shipmentId = exec(createShipment, shipmentInput(orderId, 4));
    exec(shipShipment, { id: shipmentId, shipDate: TODAY, deliveryDate: TODAY });
    const tx = db.inventoryTransactions.find((t) => t.refType === "shipment" && t.refId === shipmentId)!;
    expect(rejects(reverseMovement, { id: tx.id, reason: "誤り" }).message).toContain("元の伝票で取り消してください");
  });
});

describe("棚卸", () => {
  const stocktake = (over: Partial<{ date: ISODate; locationId: ID | null; itemType: "all" | "material" | "product"; note: string }> = {}) => ({
    date: TODAY,
    locationId: product.locationId as ID | null,
    itemType: "product" as const,
    note: "",
    ...over,
  });

  it("棚卸表を作るときの誤りは原因の項目にエラーを出す", () => {
    stockProduct(3);
    expect(rejects(createStocktake, stocktake({ date: "2026-12-09" })).field).toBe("date");
    const wip = db.locations.find((l) => l.kind === "wip")!;
    expect(rejects(createStocktake, stocktake({ locationId: wip.id })).field).toBe("locationId");
    expect(rejects(createStocktake, stocktake({ itemType: "material" })).field).toBe("itemType");
  });

  it("実施中の棚卸と保管場所が重なる棚卸は作れない", () => {
    stockProduct(3);
    const id = exec(createStocktake, stocktake());
    const number = db.stocktakes.find((s) => s.id === id)!.number;
    const e = rejects(createStocktake, stocktake({ locationId: null, itemType: "all" }));
    expect(e.field).toBe("locationId");
    expect(e.message).toContain(number);
    // 別の保管場所なら作れる
    exec(createStocktake, stocktake({ locationId: material.locationId, itemType: "material" }));
    exec(cancelStocktake, { id, reason: "数え直し" });
    expect(db.stocktakes.find((s) => s.id === id)!.status).toBe("cancelled");
    expect(db.stocktakes.find((s) => s.id === id)!.note).toContain("【取消】数え直し");
    exec(createStocktake, stocktake());
  });

  it("実棚数の小数・マイナスは、その行の入力欄にエラーを出す", () => {
    stockProduct(3);
    const id = exec(createStocktake, stocktake());
    const st = db.stocktakes.find((s) => s.id === id)!;
    const index = st.lines.findIndex((l) => l.itemId === product.id);
    const counts = st.lines.map((l) => ({ lineId: l.id, countedQty: l.systemQty as number | null }));
    counts[index] = { lineId: st.lines[index]!.id, countedQty: 2.5 };
    expect(rejects(saveStocktakeCounts, { id, counts }).field).toBe(`counts.${index}.countedQty`);
    counts[index] = { lineId: st.lines[index]!.id, countedQty: -1 };
    expect(rejects(saveStocktakeCounts, { id, counts }).field).toBe(`counts.${index}.countedQty`);
  });

  it("確定すると差異を在庫に反映し、足りなくなった引当は納期の遅い受注から外す", () => {
    stockProduct(10);
    const early = makeOrder(5, 5, "2026-12-15");
    const late = makeOrder(5, 5, "2026-12-25");
    const id = exec(createStocktake, stocktake());
    const st = () => db.stocktakes.find((s) => s.id === id)!;
    // 未入力の品目があると確定できない
    expect(rejects(confirmStocktake, { id }).message).toContain("未入力");
    const counts = st().lines.map((l) => ({ lineId: l.id, countedQty: l.itemId === product.id ? 7 : l.systemQty }));
    expect(exec(saveStocktakeCounts, { id, counts }).saved).toBe(counts.length);
    const result = exec(confirmStocktake, { id });
    expect(result.adjusted).toBe(1);
    expect(result.amount).toBeLessThan(0);
    expect(result.released).toEqual([orderOf(late).number]);
    expect(stockOf(db, "product", product.id)).toBe(7);
    expect(lineOf(early).allocatedQty).toBe(5);
    expect(lineOf(late).allocatedQty).toBe(2);
    const diff = db.inventoryTransactions.find((t) => t.refType === "stocktake" && t.refId === id)!;
    expect(diff.quantity).toBe(-3);
    expect(st().status).toBe("confirmed");
    // 確定した棚卸は変更・取消できない
    rejects(saveStocktakeCounts, { id, counts });
    rejects(cancelStocktake, { id });
    expectConsistent();
  });

  it("棚卸の開始後に入出庫があっても、確定時点の帳簿数との差を調整する", () => {
    stockProduct(10);
    const id = exec(createStocktake, stocktake());
    exec(registerManualMovement, movement({ kind: "issue", quantity: 2 }));
    const counts = db.stocktakes.find((s) => s.id === id)!.lines.map((l) => ({ lineId: l.id, countedQty: l.itemId === product.id ? 8 : l.systemQty }));
    exec(saveStocktakeCounts, { id, counts });
    expect(exec(confirmStocktake, { id }).adjusted).toBe(0);
    expect(stockOf(db, "product", product.id)).toBe(8);
  });
});

describe("出荷", () => {
  it("出荷予定の入力の誤りは原因の項目にエラーを出す", () => {
    const orderId = makeOrder();
    expect(rejects(createShipment, shipmentInput(orderId, 5, { plannedDate: "2026-12-07" })).field).toBe("plannedDate");
    expect(rejects(createShipment, shipmentInput(orderId, 5, { locationId: material.locationId })).field).toBe("locationId");
    expect(rejects(createShipment, shipmentInput(orderId, 11)).field).toBe("lines.0.quantity");
    expect(rejects(createShipment, shipmentInput(orderId, 1.5)).field).toBe("lines.0.quantity");
    expect(rejects(createShipment, shipmentInput(orderId, 0)).field).toBe("lines.0.quantity");
  });

  it("ほかの出荷予定に入れた数は、出荷できる残りから除く", () => {
    const orderId = makeOrder();
    const first = exec(createShipment, shipmentInput(orderId, 6));
    const e = rejects(createShipment, shipmentInput(orderId, 5));
    expect(e.field).toBe("lines.0.quantity");
    expect(e.message).toContain("ほかの出荷予定");
    expect(shippableLines(db, orderOf(orderId))[0]!.remaining).toBe(4);
    // 変更するときは自分の出荷予定を除いて数える
    exec(updateShipment, { ...shipmentInput(orderId, 10), id: first });
    expect(shipmentOf(first).lines[0]!.quantity).toBe(10);
  });

  it("出荷すると引当を消し込んで出庫し、足りない引当は出荷可能な在庫から補う", () => {
    stockProduct(10);
    const orderId = makeOrder(6);
    const id = exec(createShipment, shipmentInput(orderId, 8));
    expect(rejects(shipShipment, { id, shipDate: "2026-12-09", deliveryDate: "2026-12-09" }).field).toBe("shipDate");
    expect(rejects(shipShipment, { id, shipDate: "2026-12-07", deliveryDate: TODAY }).field).toBe("shipDate");
    expect(rejects(shipShipment, { id, shipDate: TODAY, deliveryDate: "2026-12-07" }).field).toBe("deliveryDate");
    exec(shipShipment, { id, shipDate: TODAY, deliveryDate: "2026-12-10" });
    expect(shipmentOf(id).state).toBe("shipped");
    expect(lineOf(orderId).allocatedQty).toBe(0);
    expect(stockOf(db, "product", product.id)).toBe(2);
    expect(freeStockOf(db, product.id)).toBe(2);
    expect(shippedQtyOfLine(db, lineOf(orderId).id)).toBe(8);
    expect(shippableLines(db, orderOf(orderId))[0]!.remaining).toBe(2);
    expect(rejects(shipShipment, { id, shipDate: TODAY, deliveryDate: TODAY }).message).toContain("出荷済み");
    expect(db.auditLogs.some((l) => l.entityType === "shipment" && l.entityId === id && l.action === "出荷")).toBe(true);
    expectConsistent();
  });

  it("在庫が足りない・出荷元に在庫がないときは出荷できない", () => {
    stockProduct(3);
    const orderId = makeOrder();
    const id = exec(createShipment, shipmentInput(orderId, 5));
    expect(shipmentBlockers(db, shipmentOf(id))[0]).toContain("在庫が足りません");
    expect(rejects(shipShipment, { id, shipDate: TODAY, deliveryDate: TODAY }).message).toContain("在庫が足りません");

    // 出荷元を在庫のない保管場所にした場合は、在庫移動で解消できる
    stockProduct(2);
    exec(updateShipment, { ...shipmentInput(orderId, 5, { locationId: otherProductLocation.id }), id });
    expect(shipmentBlockers(db, shipmentOf(id))[0]).toContain("在庫移動");
    expect(rejects(shipShipment, { id, shipDate: TODAY, deliveryDate: TODAY }).message).toContain("在庫移動");
    exec(transferInventory, { itemType: "product", itemId: product.id, fromLocationId: product.locationId, toLocationId: otherProductLocation.id, quantity: 5, date: TODAY, reason: "" });
    expect(shipmentBlockers(db, shipmentOf(id))).toEqual([]);
    exec(shipShipment, { id, shipDate: TODAY, deliveryDate: TODAY });
    expect(stockOf(db, "product", product.id)).toBe(0);
    expectConsistent();
  });

  it("出荷を取り消すと在庫を戻し、元の受注に引き当て直す", () => {
    stockProduct(10);
    const orderId = makeOrder(6);
    const id = exec(createShipment, shipmentInput(orderId, 8));
    exec(shipShipment, { id, shipDate: TODAY, deliveryDate: TODAY });
    expect(rejects(cancelShipment, { id, reason: "" }).field).toBe("reason");
    exec(cancelShipment, { id, reason: "数量の誤り" });
    expect(shipmentOf(id).state).toBe("cancelled");
    expect(stockOf(db, "product", product.id)).toBe(10);
    expect(lineOf(orderId).allocatedQty).toBe(8);
    expect(shippedQtyOfLine(db, lineOf(orderId).id)).toBe(0);
    expect(rejects(cancelShipment, { id, reason: "再度" }).message).toContain("すでに取り消され");
    expectConsistent();
  });
});

describe("売上", () => {
  function shipped(quantity: number, deliveryDate: ISODate = TODAY, orderId?: ID): ID {
    const order = orderId ?? makeOrder();
    const id = exec(createShipment, shipmentInput(order, quantity));
    exec(shipShipment, { id, shipDate: TODAY, deliveryDate });
    return id;
  }

  beforeEach(() => stockProduct(20));

  it("売上日は出荷日以降・今日以前で、出荷1件につき1回だけ確定できる", () => {
    const id = shipped(8);
    expect(rejects(confirmSale, { shipmentId: id, salesDate: "2026-12-07" }).field).toBe("salesDate");
    expect(rejects(confirmSale, { shipmentId: id, salesDate: "2026-12-09" }).field).toBe("salesDate");
    const saleId = exec(confirmSale, { shipmentId: id, salesDate: TODAY });
    const sale = db.sales.find((s) => s.id === saleId)!;
    expect(sale.subtotal).toBe(8_000);
    expect(sale.lines[0]!.unitCost).toBe(600);
    expect(shipmentOf(id).saleId).toBe(saleId);
    expect(db.auditLogs.some((l) => l.entityType === "sale" && l.entityId === saleId && l.action === "売上確定")).toBe(true);
    expect(db.auditLogs.some((l) => l.entityType === "shipment" && l.entityId === id && l.action === "売上確定")).toBe(true);
    expect(rejects(confirmSale, { shipmentId: id, salesDate: TODAY }).message).toContain("すでに売上を確定");
    // 売上を確定した出荷は取り消せない
    expect(rejects(cancelShipment, { id, reason: "誤り" }).message).toContain("先に売上を取り消して");
    expectConsistent();
  });

  it("出荷していない出荷予定は売上を確定できない", () => {
    const orderId = makeOrder();
    const id = exec(createShipment, shipmentInput(orderId, 5));
    expect(rejects(confirmSale, { shipmentId: id, salesDate: TODAY }).message).toContain("まだ出荷していない");
  });

  it("売上を取り消すと出荷は売上未確定に戻り、請求書に載った売上は取り消せない", () => {
    const id = shipped(5);
    const saleId = exec(confirmSale, { shipmentId: id, salesDate: TODAY });
    expect(rejects(cancelSale, { id: saleId, reason: "" }).field).toBe("reason");
    const invoiced = { ...db, sales: db.sales.map((s) => (s.id === saleId ? { ...s, invoiceId: "inv-x" } : s)) };
    const keep = db;
    db = invoiced;
    expect(rejects(cancelSale, { id: saleId, reason: "誤り" }).message).toContain("請求");
    db = keep;
    exec(cancelSale, { id: saleId, reason: "売上日の誤り" });
    expect(db.sales.some((s) => s.id === saleId)).toBe(false);
    expect(shipmentOf(id).saleId).toBeNull();
    expect(db.auditLogs.some((l) => l.entityType === "shipment" && l.entityId === id && l.action === "売上取消")).toBe(true);
    // 確定し直せる・出荷も取り消せる
    exec(confirmSale, { shipmentId: id, salesDate: TODAY });
    exec(cancelSale, { id: shipmentOf(id).saleId!, reason: "出荷の誤り" });
    exec(cancelShipment, { id, reason: "出荷の誤り" });
    expectConsistent();
  });

  it("まとめて確定は、納品基準なら納品日が今日以前の出荷だけを確定する", () => {
    const orderId = makeOrder();
    const later = shipped(4, "2026-12-10", orderId);
    const today = shipped(6, TODAY, orderId);
    const result = exec(confirmSales, { shipmentIds: [later, today], basis: "delivery" });
    expect(result.confirmed).toHaveLength(1);
    expect(result.skipped).toBe(1);
    expect(result.subtotal).toBe(6_000);
    expect(shipmentOf(today).saleId).not.toBeNull();
    expect(rejects(confirmSales, { shipmentIds: [later], basis: "delivery" }).message).toContain("納品日が今日以前");
    // 出荷基準なら出荷日で確定できる
    const shipBasis = exec(confirmSales, { shipmentIds: [later], basis: "ship" });
    expect(db.sales.find((s) => s.id === shipBasis.confirmed[0])!.salesDate).toBe(TODAY);
    expectConsistent();
  });

  it("売上分析の合計は、期間の売上の合計と一致する", () => {
    exec(confirmSale, { shipmentId: shipped(5), salesDate: TODAY });
    exec(confirmSale, { shipmentId: shipped(3), salesDate: TODAY });
    const rows = salesAnalysis(db, "2026-12-01", "2026-12-31", "customer");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.amount).toBe(8_000);
    expect(rows[0]!.grossProfit).toBe(8_000 - 8 * 600);
    expect(rows[0]!.count).toBe(2);
    expect(salesAnalysis(db, "2026-11-01", "2026-11-30", "customer")).toEqual([]);
  });
});

describe("完了条件：出荷と製品在庫・引当の整合", () => {
  it("受注→引当→出荷予定→出荷→売上→取消を重ねても、在庫・引当・出荷が食い違わない", () => {
    stockProduct(15);
    const a = makeOrder(10, 10, "2026-12-12");
    const b = makeOrder(0, 8, "2026-12-20");
    const s1 = exec(createShipment, shipmentInput(a, 6));
    const s2 = exec(createShipment, shipmentInput(b, 5));
    exec(shipShipment, { id: s1, shipDate: TODAY, deliveryDate: TODAY });
    expectConsistent();
    exec(shipShipment, { id: s2, shipDate: TODAY, deliveryDate: TODAY });
    expectConsistent();
    // 15 入庫 − 6 − 5 出荷 = 4、受注 A の引当残 4
    expect(stockOf(db, "product", product.id)).toBe(4);
    expect(lineOf(a).allocatedQty).toBe(4);
    expect(lineOf(b).allocatedQty).toBe(0);
    const sale = exec(confirmSale, { shipmentId: s1, salesDate: TODAY });
    exec(cancelShipment, { id: s2, reason: "返品" });
    expectConsistent();
    expect(stockOf(db, "product", product.id)).toBe(9);
    expect(lineOf(b).allocatedQty).toBe(5);
    exec(cancelSale, { id: sale, reason: "誤り" });
    exec(cancelShipment, { id: s1, reason: "誤り" });
    expectConsistent();
    expect(stockOf(db, "product", product.id)).toBe(15);
    expect(lineOf(a).allocatedQty).toBe(10);
  });

  it("初期データも、出荷・在庫・引当・売上が食い違っていない", () => {
    db = createInitialData(new Date(2026, 11, 8, 9, 0));
    expectConsistent();
  });
});
