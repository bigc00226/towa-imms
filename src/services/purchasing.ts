import { roundQty } from "@/lib/calculations/money";
import { formatNumber, formatQty } from "@/lib/formatting";
import { nextNumber } from "@/lib/numbering";
import { stockOf } from "@/selectors/inventory";
import { receivedQtyOfLine } from "@/selectors/purchasing";
import type { ID, ISODate } from "@/types/common";
import type { Database } from "@/types/database";
import type { PurchaseOrder, PurchaseOrderLine, Receipt } from "@/types/transactions";
import {
  DomainError,
  ensure,
  ensureNonNegative,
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

function materialUnit(db: Database, materialId: ID): string {
  const m = db.materials.find((x) => x.id === materialId);
  return db.units.find((u) => u.id === m?.unitId)?.name ?? "";
}

export interface PurchaseOrderLineInput {
  id?: ID;
  materialId: ID;
  quantity: number;
  unitPrice: number;
  dueDate: ISODate;
  note: string;
}

export interface PurchaseOrderInput {
  supplierId: ID;
  orderDate: ISODate;
  deliveryLocationId: ID;
  buyerId: ID | null;
  productionOrderId: ID | null;
  lines: PurchaseOrderLineInput[];
  note: string;
}

function validatePurchaseOrder(db: Database, input: PurchaseOrderInput): void {
  const supplier = getOrThrow(db.suppliers, input.supplierId, "仕入先");
  ensure(supplier.active, `${supplier.name} は取引停止中のため発注できません`);
  getOrThrow(db.locations, input.deliveryLocationId, "納入場所");
  ensure(input.lines.length > 0, "明細を1行以上入力してください");
  input.lines.forEach((l, i) => {
    const n = i + 1;
    getOrThrow(db.materials, l.materialId, `${n}行目の材料`);
    ensurePositive(l.quantity, `${n}行目の発注数量`);
    ensureNonNegative(l.unitPrice, `${n}行目の発注単価`);
    ensure(l.dueDate >= input.orderDate, `${n}行目の納入予定日は発注日以降にしてください`);
  });
}

function toLines(input: PurchaseOrderInput, newId: () => ID): PurchaseOrderLine[] {
  return input.lines.map((l) => ({
    id: l.id ?? newId(),
    materialId: l.materialId,
    quantity: roundQty(l.quantity),
    unitPrice: l.unitPrice,
    dueDate: l.dueDate,
    note: l.note.trim(),
  }));
}

export const createPurchaseOrder: Service<PurchaseOrderInput & { issue: boolean }, ID> = (db, input, ctx) => {
  validatePurchaseOrder(db, input);
  const id = ctx.newId();
  const po: PurchaseOrder = {
    ...newAudited(ctx, id),
    number: nextNumber(db.counters, "purchaseOrder", dateOf(input.orderDate)),
    supplierId: input.supplierId,
    orderDate: input.orderDate,
    deliveryLocationId: input.deliveryLocationId,
    buyerId: input.buyerId,
    taxRate: db.settings.taxRate,
    lines: toLines(input, ctx.newId),
    state: input.issue ? "ordered" : "draft",
    productionOrderId: input.productionOrderId,
    note: input.note.trim(),
  };
  db.purchaseOrders.push(po);
  writeAudit(db, ctx, {
    entityType: "purchaseOrder",
    entityId: id,
    entityLabel: po.number,
    action: "登録",
    summary: input.issue ? "発注を登録し、発注済みにしました" : "発注を作成中として登録",
  });
  return id;
};

export const updatePurchaseOrder: Service<PurchaseOrderInput & { id: ID }, void> = (db, input, ctx) => {
  const po = getOrThrow(db.purchaseOrders, input.id, "発注");
  ensure(po.state !== "cancelled", "取り消した発注は編集できません");
  validatePurchaseOrder(db, input);
  const nextLines = toLines(input, ctx.newId);
  for (const old of po.lines) {
    const received = receivedQtyOfLine(db, old.id);
    if (received === 0) continue;
    const next = nextLines.find((l) => l.id === old.id);
    ensure(next, "入荷済みの明細は削除できません");
    ensure(next.materialId === old.materialId, "入荷済みの明細は材料を変更できません");
    ensure(next.quantity >= received, `発注数量は入荷済数 ${formatNumber(received, 3)} 以上にしてください`);
  }
  ensure(
    input.supplierId === po.supplierId || po.lines.every((l) => receivedQtyOfLine(db, l.id) === 0),
    "入荷済みの発注は仕入先を変更できません",
  );
  Object.assign(po, {
    supplierId: input.supplierId,
    orderDate: input.orderDate,
    deliveryLocationId: input.deliveryLocationId,
    buyerId: input.buyerId,
    productionOrderId: input.productionOrderId,
    lines: nextLines,
    note: input.note.trim(),
  });
  touch(po, ctx);
  writeAudit(db, ctx, { entityType: "purchaseOrder", entityId: po.id, entityLabel: po.number, action: "更新", summary: "発注を更新" });
};

export const issuePurchaseOrder: Service<{ id: ID }, void> = (db, input, ctx) => {
  const po = getOrThrow(db.purchaseOrders, input.id, "発注");
  ensure(po.state === "draft", "作成中の発注だけを発注済みにできます");
  po.state = "ordered";
  touch(po, ctx);
  writeAudit(db, ctx, { entityType: "purchaseOrder", entityId: po.id, entityLabel: po.number, action: "発注", summary: "発注済みにしました" });
};

export const cancelPurchaseOrder: Service<{ id: ID }, void> = (db, input, ctx) => {
  const po = getOrThrow(db.purchaseOrders, input.id, "発注");
  ensure(po.state !== "cancelled", "この発注はすでに取り消されています");
  ensure(po.lines.every((l) => receivedQtyOfLine(db, l.id) === 0), "入荷済みの明細がある発注は取り消せません。入荷を取り消してから操作してください");
  po.state = "cancelled";
  touch(po, ctx);
  writeAudit(db, ctx, { entityType: "purchaseOrder", entityId: po.id, entityLabel: po.number, action: "取消", summary: "発注を取り消しました" });
};

export const deletePurchaseOrder: Service<{ id: ID }, void> = (db, input, ctx) => {
  const po = getOrThrow(db.purchaseOrders, input.id, "発注");
  ensure(po.state === "draft", "削除できるのは作成中の発注だけです。発注済みのものは取り消してください");
  db.purchaseOrders.splice(db.purchaseOrders.indexOf(po), 1);
  writeAudit(db, ctx, { entityType: "purchaseOrder", entityId: po.id, entityLabel: po.number, action: "削除", summary: "発注を削除しました" });
};

export interface ReceiveInput {
  purchaseOrderId: ID;
  lineId: ID;
  date: ISODate;
  quantity: number;
  locationId: ID;
  note: string;
}

/** 入荷登録（分納可）。入出庫台帳に入荷を記録し、材料の単価を最終仕入単価に更新する */
export const receiveMaterial: Service<ReceiveInput, ID> = (db, input, ctx) => {
  const po = getOrThrow(db.purchaseOrders, input.purchaseOrderId, "発注");
  ensure(po.state === "ordered", po.state === "draft" ? "作成中の発注は入荷登録できません。先に発注済みにしてください" : "取り消した発注は入荷登録できません");
  const line = getOrThrow(po.lines, input.lineId, "発注明細");
  ensurePositive(input.quantity, "入荷数量");
  ensure(input.date >= po.orderDate, "入荷日は発注日以降にしてください");
  const received = receivedQtyOfLine(db, line.id);
  const remaining = roundQty(line.quantity - received);
  const unit = materialUnit(db, line.materialId);
  ensure(remaining > 0, "この明細はすでに全数入荷しています");
  ensure(input.quantity <= remaining + 1e-9, `入荷数量が発注残を超えています（発注残 ${formatQty(remaining, unit)}）`);

  const id = ctx.newId();
  const number = nextNumber(db.counters, "receipt", dateOf(input.date));
  postInventory(db, ctx, {
    type: "receipt",
    itemType: "material",
    itemId: line.materialId,
    locationId: input.locationId,
    quantity: input.quantity,
    unitPrice: line.unitPrice,
    refType: "receipt",
    refId: id,
    reason: `${po.number} 入荷`,
    date: input.date,
  });
  const receipt: Receipt = {
    ...newAudited(ctx, id),
    number,
    purchaseOrderId: po.id,
    purchaseOrderLineId: line.id,
    materialId: line.materialId,
    date: input.date,
    quantity: roundQty(input.quantity),
    unitPrice: line.unitPrice,
    locationId: input.locationId,
    receivedBy: ctx.userId,
    cancelled: false,
    note: input.note.trim(),
  };
  db.receipts.push(receipt);
  // 最終仕入原価法：材料の単価を今回の仕入単価にする
  const material = getOrThrow(db.materials, line.materialId, "材料");
  material.unitPrice = line.unitPrice;
  touch(po, ctx);
  const isPartial = input.quantity < remaining - 1e-9;
  writeAudit(db, ctx, {
    entityType: "purchaseOrder",
    entityId: po.id,
    entityLabel: po.number,
    action: "入荷",
    summary: `${material.name} を ${formatQty(input.quantity, unit)} 入荷（${isPartial ? `分納・残 ${formatQty(remaining - input.quantity, unit)}` : "完納"}）`,
  });
  return id;
};

export const cancelReceipt: Service<{ id: ID; reason: string }, void> = (db, input, ctx) => {
  const receipt = getOrThrow(db.receipts, input.id, "入荷");
  ensure(!receipt.cancelled, "この入荷はすでに取り消されています");
  ensure(input.reason.trim().length > 0, "取消理由を入力してください");
  const atLocation = stockOf(db, "material", receipt.materialId, receipt.locationId);
  if (atLocation < receipt.quantity - 1e-9) {
    throw new DomainError("入荷した材料の一部がすでに使われているため、入荷を取り消せません。在庫調整で対応してください");
  }
  postInventory(db, ctx, {
    type: "receipt_cancel",
    itemType: "material",
    itemId: receipt.materialId,
    locationId: receipt.locationId,
    quantity: -receipt.quantity,
    unitPrice: receipt.unitPrice,
    refType: "receipt",
    refId: receipt.id,
    reason: `入荷取消（${input.reason.trim()}）`,
  });
  receipt.cancelled = true;
  touch(receipt, ctx);
  const po = db.purchaseOrders.find((p) => p.id === receipt.purchaseOrderId);
  writeAudit(db, ctx, {
    entityType: "purchaseOrder",
    entityId: receipt.purchaseOrderId,
    entityLabel: po?.number ?? receipt.number,
    action: "入荷取消",
    summary: `入荷 ${receipt.number} を取消（${input.reason.trim()}）`,
  });
};
