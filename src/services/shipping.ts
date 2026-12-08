import { lineAmount, roundQty } from "@/lib/calculations/money";
import { formatNumber, formatQty } from "@/lib/formatting";
import { nextNumber } from "@/lib/numbering";
import { freeStockOf, stockOf } from "@/selectors/inventory";
import { plannedShipQtyOfLine, shippedQtyOfLine } from "@/selectors/sales";
import type { ID, ISODate } from "@/types/common";
import type { Database } from "@/types/database";
import type { Sale, SalesOrder, Shipment, ShipmentLine } from "@/types/transactions";
import {
  cancelWithReasonSchema,
  confirmSaleSchema,
  confirmSalesSchema,
  shipmentSchema,
  shipSchema,
  type CancelWithReasonInput,
  type ConfirmSaleInput,
  type ConfirmSalesInput,
  type ShipInput,
  type ShipmentInput,
} from "@/lib/validation/shipping";
import {
  DomainError,
  ensure,
  ensureRef,
  ensureUnitQuantity,
  getOrThrow,
  newAudited,
  parseInput,
  todayOf,
  touch,
  writeAudit,
  type Service,
  type ServiceContext,
} from "./core";

export type { ShipmentInput } from "@/lib/validation/shipping";
import { postInventory } from "./inventory";

function dateOf(iso: ISODate): Date {
  return new Date(`${iso}T00:00:00`);
}

function unitOfProduct(db: Database, productId: ID): string {
  const p = db.products.find((x) => x.id === productId);
  return db.units.find((u) => u.id === p?.unitId)?.name ?? "";
}

function findOrder(db: Database, id: ID): SalesOrder {
  const order = db.salesOrders.find((o) => o.id === id);
  if (!order) throw new DomainError("受注が見つかりません。選び直してください", { field: "salesOrderId" });
  return order;
}

function validateShipment(db: Database, input: ShipmentInput, excludeShipmentId?: ID): ShipmentLine[] {
  const order = findOrder(db, input.salesOrderId);
  ensure(!order.cancelled, "取り消した受注は出荷できません", "salesOrderId");
  ensure(input.plannedDate >= order.orderDate, `出荷予定日は受注日（${order.orderDate.replaceAll("-", "/")}）以降にしてください`, "plannedDate");
  ensureRef(db.locations, input.locationId, "出荷元", "locationId");
  const location = db.locations.find((l) => l.id === input.locationId)!;
  ensure(location.kind === "product", `${location.name} は製品の保管場所ではありません。出荷元には製品の保管場所を選んでください`, "locationId");
  const seen = new Set<ID>();
  const lines: ShipmentLine[] = [];
  input.lines.forEach((l, i) => {
    const field = `lines.${i}.quantity`;
    const line = order.lines.find((x) => x.id === l.salesOrderLineId);
    if (!line) throw new DomainError("受注明細が見つかりません。受注を選び直してください", { field });
    ensure(!seen.has(line.id), `「${line.itemName}」が2回入力されています`, field);
    seen.add(line.id);
    if (l.quantity <= 0) return;
    const product = db.products.find((p) => p.id === line.productId);
    if (product) ensureUnitQuantity(db, product.unitId, l.quantity, `「${line.itemName}」の出荷数量`, field);
    const shipped = shippedQtyOfLine(db, line.id);
    const planned = plannedShipQtyOfLine(db, line.id, excludeShipmentId);
    const remaining = roundQty(line.quantity - shipped - planned);
    ensure(
      l.quantity <= remaining + 1e-9,
      `「${line.itemName}」の出荷数量が受注残（${formatNumber(remaining, 3)}）を超えています（出荷済 ${formatNumber(shipped, 3)}・ほかの出荷予定 ${formatNumber(planned, 3)}）`,
      field,
    );
    lines.push({ id: "", salesOrderLineId: line.id, productId: line.productId, quantity: roundQty(l.quantity) });
  });
  ensure(lines.length > 0, "出荷数量を1行以上入力してください", "lines.0.quantity");
  return lines;
}

export const createShipment: Service<ShipmentInput, ID> = (db, raw, ctx) => {
  const input = parseInput(shipmentSchema, raw);
  const lines = validateShipment(db, input);
  const order = findOrder(db, input.salesOrderId);
  const id = ctx.newId();
  const shipment: Shipment = {
    ...newAudited(ctx, id),
    number: nextNumber(db.counters, "shipment", dateOf(input.plannedDate)),
    salesOrderId: order.id,
    customerId: order.customerId,
    plannedDate: input.plannedDate,
    shipDate: null,
    deliveryDate: null,
    deliveryPlace: input.deliveryPlace || order.deliveryPlace,
    carrier: input.carrier,
    locationId: input.locationId,
    lines: lines.map((l) => ({ ...l, id: ctx.newId() })),
    state: "planned",
    saleId: null,
    note: input.note,
  };
  db.shipments.push(shipment);
  writeAudit(db, ctx, { entityType: "shipment", entityId: id, entityLabel: shipment.number, action: "登録", summary: `出荷予定を登録（受注 ${order.number}）` });
  return id;
};

export const updateShipment: Service<ShipmentInput & { id: ID }, void> = (db, raw, ctx) => {
  const shipment = getOrThrow(db.shipments, raw.id, "出荷");
  const input = parseInput(shipmentSchema, raw);
  ensure(shipment.state === "planned", "出荷済み・取消の出荷は変更できません");
  ensure(shipment.salesOrderId === input.salesOrderId, "出荷の受注は変更できません", "salesOrderId");
  const lines = validateShipment(db, input, shipment.id);
  const order = findOrder(db, shipment.salesOrderId);
  const changes: string[] = [];
  if (shipment.plannedDate !== input.plannedDate) changes.push(`出荷予定日 ${shipment.plannedDate.replaceAll("-", "/")}→${input.plannedDate.replaceAll("-", "/")}`);
  if (shipment.locationId !== input.locationId) {
    const name = (id: ID) => db.locations.find((l) => l.id === id)?.name ?? "";
    changes.push(`出荷元 ${name(shipment.locationId)}→${name(input.locationId)}`);
  }
  if (shipment.carrier !== input.carrier) changes.push(`運送会社 ${shipment.carrier || "なし"}→${input.carrier || "なし"}`);
  for (const l of order.lines) {
    const before = shipment.lines.find((x) => x.salesOrderLineId === l.id)?.quantity ?? 0;
    const after = lines.find((x) => x.salesOrderLineId === l.id)?.quantity ?? 0;
    if (before !== after) changes.push(`${l.itemName} ${formatNumber(before, 3)}→${formatNumber(after, 3)}`);
  }
  Object.assign(shipment, {
    plannedDate: input.plannedDate,
    deliveryPlace: input.deliveryPlace || order.deliveryPlace,
    carrier: input.carrier,
    locationId: input.locationId,
    lines: lines.map((l) => ({ ...l, id: shipment.lines.find((x) => x.salesOrderLineId === l.salesOrderLineId)?.id ?? ctx.newId() })),
    note: input.note,
  });
  touch(shipment, ctx);
  writeAudit(db, ctx, {
    entityType: "shipment",
    entityId: shipment.id,
    entityLabel: shipment.number,
    action: "更新",
    summary: changes.length > 0 ? `出荷予定を変更（${changes.join("、")}）` : "出荷予定を更新",
  });
};

/** 出荷できない理由（在庫不足など）。出荷できるなら空の配列 */
export function shipmentBlockers(db: Database, shipment: Shipment): string[] {
  if (shipment.state !== "planned") return [];
  const order = db.salesOrders.find((o) => o.id === shipment.salesOrderId);
  if (!order || order.cancelled) return ["受注が取り消されています"];
  const problems: string[] = [];
  // 同じ製品が複数行あっても足りるかを見るため、製品ごとに合計する
  const need = new Map<ID, { qty: number; allocated: number; name: string }>();
  for (const sl of shipment.lines) {
    const line = order.lines.find((l) => l.id === sl.salesOrderLineId);
    if (!line) continue;
    const cur = need.get(sl.productId) ?? { qty: 0, allocated: 0, name: line.itemName };
    cur.qty += sl.quantity;
    cur.allocated += Math.min(line.allocatedQty, sl.quantity);
    need.set(sl.productId, cur);
  }
  const location = db.locations.find((l) => l.id === shipment.locationId)?.name ?? "";
  for (const [productId, n] of need) {
    const unit = unitOfProduct(db, productId);
    const free = freeStockOf(db, productId);
    const usable = roundQty(n.allocated + Math.max(0, free));
    if (usable < n.qty - 1e-9) {
      problems.push(`「${n.name}」の在庫が足りません（使える在庫 ${formatQty(usable, unit)}、出荷数 ${formatQty(n.qty, unit)}）`);
      continue;
    }
    const atLocation = stockOf(db, "product", productId, shipment.locationId);
    if (atLocation < n.qty - 1e-9) problems.push(`「${n.name}」は${location}の在庫が ${formatQty(atLocation, unit)} です。在庫移動をするか、出荷元を変更してください`);
  }
  return problems;
}

/**
 * 出荷登録。引当済みの在庫から出庫する（引当が足りなければ出荷可能な在庫を引き当ててから出庫）。
 */
export const shipShipment: Service<ShipInput, void> = (db, raw, ctx) => {
  const input = parseInput(shipSchema, raw);
  const shipment = getOrThrow(db.shipments, input.id, "出荷");
  ensure(shipment.state === "planned", shipment.state === "shipped" ? "この出荷はすでに出荷済みです" : "取り消した出荷です");
  ensure(input.shipDate <= todayOf(ctx), "出荷日に未来の日付は入力できません", "shipDate");
  const order = getOrThrow(db.salesOrders, shipment.salesOrderId, "受注");
  ensure(!order.cancelled, "取り消した受注は出荷できません");
  ensure(input.shipDate >= order.orderDate, `出荷日は受注日（${order.orderDate.replaceAll("-", "/")}）以降にしてください`, "shipDate");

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

export const cancelShipment: Service<CancelWithReasonInput, void> = (db, raw, ctx) => {
  const input = parseInput(cancelWithReasonSchema, raw);
  const shipment = getOrThrow(db.shipments, input.id, "出荷");
  ensure(shipment.state !== "cancelled", "この出荷はすでに取り消されています");
  ensure(!shipment.saleId, "売上確定済みの出荷は取り消せません。先に売上を取り消してください");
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
        reason: `${shipment.number} 出荷取消（${input.reason}）`,
      });
      // 戻した在庫は元の受注に引き当て直す
      const line = order.lines.find((l) => l.id === sl.salesOrderLineId);
      if (line && !order.cancelled) line.allocatedQty = roundQty(line.allocatedQty + sl.quantity);
    }
  }
  shipment.state = "cancelled";
  shipment.note = [shipment.note, `【取消】${input.reason}`].filter(Boolean).join("\n");
  touch(shipment, ctx);
  writeAudit(db, ctx, { entityType: "shipment", entityId: shipment.id, entityLabel: shipment.number, action: "取消", summary: `出荷を取消（${input.reason}）` });
};

function confirmOne(db: Database, ctx: ServiceContext, shipmentId: ID, salesDate: ISODate): Sale {
  const shipment = getOrThrow(db.shipments, shipmentId, "出荷");
  ensure(shipment.state === "shipped", `${shipment.number} はまだ出荷していないため、売上を確定できません`);
  ensure(!shipment.saleId, `${shipment.number} はすでに売上を確定しています`);
  ensure(shipment.shipDate !== null && salesDate >= shipment.shipDate, `売上日は出荷日（${(shipment.shipDate ?? "").replaceAll("-", "/")}）以降にしてください`, "salesDate");
  ensure(salesDate <= todayOf(ctx), "売上日に未来の日付は入力できません", "salesDate");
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
    number: nextNumber(db.counters, "sale", dateOf(salesDate)),
    shipmentId: shipment.id,
    salesOrderId: order.id,
    customerId: shipment.customerId,
    salesDate,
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
  writeAudit(db, ctx, { entityType: "shipment", entityId: shipment.id, entityLabel: shipment.number, action: "売上確定", summary: `売上 ${sale.number} を確定（売上日 ${salesDate.replaceAll("-", "/")}）` });
  return sale;
}

/** 売上確定（出荷1件につき1回だけ） */
export const confirmSale: Service<ConfirmSaleInput, ID> = (db, raw, ctx) => {
  const input = parseInput(confirmSaleSchema, raw);
  return confirmOne(db, ctx, input.shipmentId, input.salesDate).id;
};

/**
 * 売上のまとめて確定。売上日は出荷日（出荷基準）または納品日（納品基準）にする。
 * 納品日が未来の出荷は確定せずに残す。
 */
export const confirmSales: Service<ConfirmSalesInput, { confirmed: ID[]; skipped: number; subtotal: number }> = (db, raw, ctx) => {
  const input = parseInput(confirmSalesSchema, raw);
  const today = todayOf(ctx);
  const confirmed: ID[] = [];
  let skipped = 0;
  let subtotal = 0;
  for (const id of input.shipmentIds) {
    const shipment = getOrThrow(db.shipments, id, "出荷");
    const date = input.basis === "delivery" ? (shipment.deliveryDate ?? shipment.shipDate) : shipment.shipDate;
    if (!date || date > today || shipment.state !== "shipped" || shipment.saleId) {
      skipped += 1;
      continue;
    }
    const sale = confirmOne(db, ctx, id, date);
    confirmed.push(sale.id);
    subtotal += sale.subtotal;
  }
  ensure(confirmed.length > 0, input.basis === "delivery" ? "納品日が今日以前の出荷がないため、売上を確定できませんでした" : "売上を確定できる出荷がありません");
  return { confirmed, skipped, subtotal };
};

export const cancelSale: Service<CancelWithReasonInput, void> = (db, raw, ctx) => {
  const input = parseInput(cancelWithReasonSchema, raw);
  const sale = getOrThrow(db.sales, input.id, "売上");
  ensure(!sale.invoiceId, "請求書に含まれている売上は取り消せません。先に請求を取り消してください");
  const shipment = db.shipments.find((s) => s.id === sale.shipmentId);
  if (shipment) {
    shipment.saleId = null;
    touch(shipment, ctx);
  }
  db.sales.splice(db.sales.indexOf(sale), 1);
  writeAudit(db, ctx, { entityType: "sale", entityId: sale.id, entityLabel: sale.number, action: "取消", summary: `売上を取消（${input.reason}）` });
  if (shipment) writeAudit(db, ctx, { entityType: "shipment", entityId: shipment.id, entityLabel: shipment.number, action: "売上取消", summary: `売上 ${sale.number} を取消（${input.reason}）` });
};
