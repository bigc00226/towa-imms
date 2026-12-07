import { lineAmount, roundQty } from "@/lib/calculations/money";
import { formatNumber, formatQty } from "@/lib/formatting";
import { nextNumber } from "@/lib/numbering";
import { freeStockOf, stockOf } from "@/selectors/inventory";
import { plannedShipQtyOfLine, shippedQtyOfLine } from "@/selectors/sales";
import type { ID, ISODate } from "@/types/common";
import type { Database } from "@/types/database";
import type { Sale, Shipment, ShipmentLine } from "@/types/transactions";
import {
  DomainError,
  ensure,
  ensurePositive,
  getOrThrow,
  newAudited,
  touch,
  writeAudit,
  type Service,
} from "./core";
import { postInventory } from "./inventory";

function dateOf(iso: ISODate): Date {
  return new Date(`${iso}T00:00:00`);
}

function unitOfProduct(db: Database, productId: ID): string {
  const p = db.products.find((x) => x.id === productId);
  return db.units.find((u) => u.id === p?.unitId)?.name ?? "";
}

export interface ShipmentInput {
  salesOrderId: ID;
  plannedDate: ISODate;
  deliveryPlace: string;
  carrier: string;
  locationId: ID;
  lines: { salesOrderLineId: ID; quantity: number }[];
  note: string;
}

function validateShipment(db: Database, input: ShipmentInput, excludeShipmentId?: ID): ShipmentLine[] {
  const order = getOrThrow(db.salesOrders, input.salesOrderId, "受注");
  ensure(!order.cancelled, "取り消した受注は出荷できません");
  getOrThrow(db.locations, input.locationId, "出荷元の保管場所");
  const lines = input.lines.filter((l) => l.quantity > 0);
  ensure(lines.length > 0, "出荷数量を1行以上入力してください");
  return lines.map((l) => {
    const line = getOrThrow(order.lines, l.salesOrderLineId, "受注明細");
    ensurePositive(l.quantity, "出荷数量");
    const shipped = shippedQtyOfLine(db, line.id);
    const planned = plannedShipQtyOfLine(db, line.id, excludeShipmentId);
    const remaining = roundQty(line.quantity - shipped - planned);
    ensure(
      l.quantity <= remaining + 1e-9,
      `「${line.itemName}」の出荷数量が受注残（${formatNumber(remaining, 3)}）を超えています（出荷済 ${formatNumber(shipped, 3)}・出荷予定 ${formatNumber(planned, 3)}）`,
    );
    return { id: "", salesOrderLineId: line.id, productId: line.productId, quantity: roundQty(l.quantity) };
  });
}

export const createShipment: Service<ShipmentInput, ID> = (db, input, ctx) => {
  const lines = validateShipment(db, input);
  const order = getOrThrow(db.salesOrders, input.salesOrderId, "受注");
  const id = ctx.newId();
  const shipment: Shipment = {
    ...newAudited(ctx, id),
    number: nextNumber(db.counters, "shipment", dateOf(input.plannedDate)),
    salesOrderId: order.id,
    customerId: order.customerId,
    plannedDate: input.plannedDate,
    shipDate: null,
    deliveryDate: null,
    deliveryPlace: input.deliveryPlace.trim() || order.deliveryPlace,
    carrier: input.carrier.trim(),
    locationId: input.locationId,
    lines: lines.map((l) => ({ ...l, id: ctx.newId() })),
    state: "planned",
    saleId: null,
    note: input.note.trim(),
  };
  db.shipments.push(shipment);
  writeAudit(db, ctx, { entityType: "shipment", entityId: id, entityLabel: shipment.number, action: "登録", summary: `出荷予定を登録（受注 ${order.number}）` });
  return id;
};

export const updateShipment: Service<ShipmentInput & { id: ID }, void> = (db, input, ctx) => {
  const shipment = getOrThrow(db.shipments, input.id, "出荷");
  ensure(shipment.state === "planned", "出荷済み・取消の出荷は編集できません");
  ensure(shipment.salesOrderId === input.salesOrderId, "受注は変更できません");
  const lines = validateShipment(db, input, shipment.id);
  Object.assign(shipment, {
    plannedDate: input.plannedDate,
    deliveryPlace: input.deliveryPlace.trim(),
    carrier: input.carrier.trim(),
    locationId: input.locationId,
    lines: lines.map((l) => ({ ...l, id: shipment.lines.find((x) => x.salesOrderLineId === l.salesOrderLineId)?.id ?? ctx.newId() })),
    note: input.note.trim(),
  });
  touch(shipment, ctx);
  writeAudit(db, ctx, { entityType: "shipment", entityId: shipment.id, entityLabel: shipment.number, action: "更新", summary: "出荷予定を更新" });
};

/**
 * 出荷登録。引当済みの在庫から出庫する（引当が足りなければ出荷可能な在庫を引き当ててから出庫）。
 */
export const shipShipment: Service<{ id: ID; shipDate: ISODate; deliveryDate: ISODate }, void> = (db, input, ctx) => {
  const shipment = getOrThrow(db.shipments, input.id, "出荷");
  ensure(shipment.state === "planned", shipment.state === "shipped" ? "この出荷はすでに出荷済みです" : "取り消した出荷です");
  ensure(input.deliveryDate >= input.shipDate, "納品日は出荷日以降にしてください");
  const order = getOrThrow(db.salesOrders, shipment.salesOrderId, "受注");
  ensure(!order.cancelled, "取り消した受注は出荷できません");

  for (const sl of shipment.lines) {
    const line = getOrThrow(order.lines, sl.salesOrderLineId, "受注明細");
    const remaining = roundQty(line.quantity - shippedQtyOfLine(db, line.id));
    ensure(sl.quantity <= remaining + 1e-9, `「${line.itemName}」の出荷数量が出荷残（${formatNumber(remaining, 3)}）を超えています`);
    const unit = unitOfProduct(db, line.productId);
    // 引当が足りない分は、出荷可能な在庫から引き当てる
    const shortfall = roundQty(sl.quantity - line.allocatedQty);
    if (shortfall > 0) {
      const free = freeStockOf(db, line.productId);
      if (free < shortfall - 1e-9) {
        throw new DomainError(
          `「${line.itemName}」の在庫が足りません（引当済 ${formatQty(line.allocatedQty, unit)}・出荷可能 ${formatQty(Math.max(0, free), unit)}、出荷数 ${formatQty(sl.quantity, unit)}）`,
        );
      }
      line.allocatedQty = roundQty(line.allocatedQty + shortfall);
    }
    const atLocation = stockOf(db, "product", line.productId, shipment.locationId);
    const location = db.locations.find((l) => l.id === shipment.locationId)?.name ?? "";
    ensure(atLocation >= sl.quantity - 1e-9, `「${line.itemName}」は${location}の在庫が足りません（在庫 ${formatQty(atLocation, unit)}）。在庫移動をするか、出荷元を変更してください`);
    // 引当を消費してから出庫する
    line.allocatedQty = roundQty(line.allocatedQty - sl.quantity);
    postInventory(db, ctx, {
      type: "shipment",
      itemType: "product",
      itemId: line.productId,
      locationId: shipment.locationId,
      quantity: -sl.quantity,
      refType: "shipment",
      refId: shipment.id,
      reason: `${shipment.number} 出荷（${order.number}）`,
      date: input.shipDate,
    });
  }
  shipment.state = "shipped";
  shipment.shipDate = input.shipDate;
  shipment.deliveryDate = input.deliveryDate;
  touch(shipment, ctx);
  touch(order, ctx);
  writeAudit(db, ctx, { entityType: "shipment", entityId: shipment.id, entityLabel: shipment.number, action: "出荷", summary: `出荷しました（受注 ${order.number}）` });
};

export const cancelShipment: Service<{ id: ID; reason: string }, void> = (db, input, ctx) => {
  const shipment = getOrThrow(db.shipments, input.id, "出荷");
  ensure(shipment.state !== "cancelled", "この出荷はすでに取り消されています");
  ensure(!shipment.saleId, "売上確定済みの出荷は取り消せません。先に売上を取り消してください");
  ensure(input.reason.trim().length > 0, "取消理由を入力してください");
  if (shipment.state === "shipped") {
    const order = getOrThrow(db.salesOrders, shipment.salesOrderId, "受注");
    for (const sl of shipment.lines) {
      postInventory(db, ctx, {
        type: "shipment_cancel",
        itemType: "product",
        itemId: sl.productId,
        locationId: shipment.locationId,
        quantity: sl.quantity,
        refType: "shipment",
        refId: shipment.id,
        reason: `${shipment.number} 出荷取消（${input.reason.trim()}）`,
      });
      // 戻した在庫は元の受注に引き当て直す
      const line = order.lines.find((l) => l.id === sl.salesOrderLineId);
      if (line && !order.cancelled) line.allocatedQty = roundQty(line.allocatedQty + sl.quantity);
    }
  }
  shipment.state = "cancelled";
  shipment.note = [shipment.note, `【取消】${input.reason.trim()}`].filter(Boolean).join("\n");
  touch(shipment, ctx);
  writeAudit(db, ctx, { entityType: "shipment", entityId: shipment.id, entityLabel: shipment.number, action: "取消", summary: `出荷を取消（${input.reason.trim()}）` });
};

/** 売上確定（出荷1件につき1回だけ） */
export const confirmSale: Service<{ shipmentId: ID; salesDate: ISODate }, ID> = (db, input, ctx) => {
  const shipment = getOrThrow(db.shipments, input.shipmentId, "出荷");
  ensure(shipment.state === "shipped", "出荷済みの出荷だけ売上確定できます");
  ensure(!shipment.saleId, "この出荷はすでに売上確定しています");
  ensure(shipment.shipDate !== null && input.salesDate >= shipment.shipDate, "売上日は出荷日以降にしてください");
  const order = getOrThrow(db.salesOrders, shipment.salesOrderId, "受注");
  const lines = shipment.lines.map((sl) => {
    const line = getOrThrow(order.lines, sl.salesOrderLineId, "受注明細");
    return {
      id: ctx.newId(),
      salesOrderLineId: line.id,
      productId: line.productId,
      itemName: line.itemName,
      quantity: sl.quantity,
      unitPrice: line.unitPrice,
      amount: lineAmount(sl.quantity, line.unitPrice),
      unitCost: line.unitCost,
    };
  });
  const id = ctx.newId();
  const sale: Sale = {
    ...newAudited(ctx, id),
    number: nextNumber(db.counters, "sale", dateOf(input.salesDate)),
    shipmentId: shipment.id,
    salesOrderId: order.id,
    customerId: shipment.customerId,
    salesDate: input.salesDate,
    lines,
    subtotal: lines.reduce((s, l) => s + l.amount, 0),
    taxRate: order.taxRate,
    invoiceId: null,
    note: "",
  };
  db.sales.push(sale);
  shipment.saleId = id;
  touch(shipment, ctx);
  writeAudit(db, ctx, { entityType: "sale", entityId: id, entityLabel: sale.number, action: "売上確定", summary: `出荷 ${shipment.number} の売上を確定（税抜 ¥${sale.subtotal.toLocaleString("ja-JP")}）` });
  return id;
};

export const cancelSale: Service<{ id: ID; reason: string }, void> = (db, input, ctx) => {
  const sale = getOrThrow(db.sales, input.id, "売上");
  ensure(!sale.invoiceId, "請求書に含まれている売上は取り消せません。先に請求を取り消してください");
  ensure(input.reason.trim().length > 0, "取消理由を入力してください");
  const shipment = db.shipments.find((s) => s.id === sale.shipmentId);
  if (shipment) {
    shipment.saleId = null;
    touch(shipment, ctx);
  }
  db.sales.splice(db.sales.indexOf(sale), 1);
  writeAudit(db, ctx, { entityType: "sale", entityId: sale.id, entityLabel: sale.number, action: "取消", summary: `売上を取消（${input.reason.trim()}）` });
};
