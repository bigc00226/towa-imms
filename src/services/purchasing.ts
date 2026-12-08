import { roundQty } from "@/lib/calculations/money";
import { toISODate } from "@/lib/dates";
import { formatDate, formatNumber, formatQty, formatYen } from "@/lib/formatting";
import { nextNumber } from "@/lib/numbering";
import { purchaseOrderSchema, receiptSchema, type PurchaseOrderInput, type PurchaseOrderLineInput, type ReceiveInput } from "@/lib/validation/purchasing";
import { stockOf } from "@/selectors/inventory";
import { receivedQtyOfLine } from "@/selectors/purchasing";
import type { ID, ISODate } from "@/types/common";
import type { Database } from "@/types/database";
import type { FieldChange, PurchaseOrder, PurchaseOrderLine, Receipt } from "@/types/transactions";
import {
  DomainError,
  diffFields,
  ensure,
  ensureRef,
  ensureUnitQuantity,
  getOrThrow,
  newAudited,
  parseInput,
  touch,
  writeAudit,
  type Service,
  type ServiceContext,
} from "./core";
import { postInventory } from "./inventory";

export type { PurchaseOrderInput, PurchaseOrderLineInput, ReceiveInput };

function dateOf(iso: ISODate): Date {
  return new Date(`${iso}T00:00:00`);
}

function materialUnit(db: Database, materialId: ID): string {
  const m = db.materials.find((x) => x.id === materialId);
  return db.units.find((u) => u.id === m?.unitId)?.name ?? "";
}

function materialLabel(db: Database, materialId: ID): string {
  const m = db.materials.find((x) => x.id === materialId);
  return m ? `${m.name} ${m.code}` : "";
}

function nameOf(items: readonly { id: ID; name: string }[], id: ID | null | undefined): string {
  return id ? (items.find((i) => i.id === id)?.name ?? "") : "";
}

/** 材料を受け入れる場所か（材料倉庫） */
function ensureMaterialLocation(db: Database, locationId: ID, label: string, field: string, keep?: ID | null): void {
  ensureRef(db.locations, locationId, label, field, keep);
  const location = db.locations.find((l) => l.id === locationId)!;
  ensure(location.kind === "material" || locationId === keep, `${label}には材料の保管場所を選んでください（${location.name} は材料の保管場所ではありません）`, field);
}

function validatePurchaseOrder(db: Database, v: PurchaseOrderInput, current?: PurchaseOrder): void {
  ensureRef(db.suppliers, v.supplierId, "仕入先", "supplierId", current?.supplierId, (name) => `${name} は取引停止中のため発注できません`);
  ensureMaterialLocation(db, v.deliveryLocationId, "納入場所", "deliveryLocationId", current?.deliveryLocationId);
  ensureRef(db.employees, v.buyerId, "購買担当", "buyerId", current?.buyerId);
  if (v.productionOrderId) getOrThrow(db.productionOrders, v.productionOrderId, "手配元の生産指示");
  const keep = new Set(current?.lines.map((l) => l.materialId));
  v.lines.forEach((l, i) => {
    const n = i + 1;
    ensureRef(db.materials, l.materialId, `${n}行目の材料`, `lines.${i}.materialId`, keep, (name) => `${n}行目の材料「${name}」は無効のため発注できません`);
    const material = db.materials.find((m) => m.id === l.materialId)!;
    ensureUnitQuantity(db, material.unitId, l.quantity, `${n}行目の発注数量`, `lines.${i}.quantity`);
  });
}

function toLines(lines: readonly PurchaseOrderLineInput[], ctx: ServiceContext, existing: readonly PurchaseOrderLine[] = []): PurchaseOrderLine[] {
  return lines.map((l) => ({
    // 既存の明細の ID だけを引き継ぐ（入荷の記録と結び付いているため）
    id: l.id && existing.some((e) => e.id === l.id) ? l.id : ctx.newId(),
    materialId: l.materialId,
    quantity: roundQty(l.quantity),
    unitPrice: l.unitPrice,
    dueDate: l.dueDate,
    note: l.note,
  }));
}

export interface CreatePurchaseOrderOptions {
  /** 登録と同時に発注済みにする（false なら作成中） */
  issue: boolean;
  /** 既存の発注を元に作るとき、その発注（操作ログに残す） */
  copiedFromId?: ID | null;
}

export const createPurchaseOrder: Service<PurchaseOrderInput & CreatePurchaseOrderOptions, ID> = (db, input, ctx) => {
  const v = parseInput(purchaseOrderSchema, input);
  validatePurchaseOrder(db, v);
  const source = input.copiedFromId ? db.purchaseOrders.find((p) => p.id === input.copiedFromId) : undefined;
  const id = ctx.newId();
  const po: PurchaseOrder = {
    ...newAudited(ctx, id),
    number: nextNumber(db.counters, "purchaseOrder", dateOf(v.orderDate)),
    supplierId: v.supplierId,
    orderDate: v.orderDate,
    deliveryLocationId: v.deliveryLocationId,
    buyerId: v.buyerId,
    taxRate: db.settings.taxRate,
    lines: toLines(v.lines, ctx),
    state: input.issue ? "ordered" : "draft",
    productionOrderId: v.productionOrderId,
    note: v.note,
  };
  db.purchaseOrders.push(po);
  writeAudit(db, ctx, {
    entityType: "purchaseOrder",
    entityId: id,
    entityLabel: po.number,
    action: "登録",
    summary: `${source ? `${source.number} を元に` : ""}${input.issue ? "発注を登録し、発注済みにしました" : "発注を作成中として登録"}`,
  });
  return id;
};

export const updatePurchaseOrder: Service<PurchaseOrderInput & { id: ID }, void> = (db, input, ctx) => {
  const po = getOrThrow(db.purchaseOrders, input.id, "発注");
  ensure(po.state !== "cancelled", "取り消した発注は編集できません");
  ensure(!po.lines.every((l) => receivedQtyOfLine(db, l.id) >= l.quantity - 1e-9) || po.state === "draft", "全数入荷済みの発注は変更できません");
  const v = parseInput(purchaseOrderSchema, input);
  validatePurchaseOrder(db, v, po);
  const nextLines = toLines(v.lines, ctx, po.lines);
  for (const old of po.lines) {
    const received = receivedQtyOfLine(db, old.id);
    if (received === 0) continue;
    const index = nextLines.findIndex((l) => l.id === old.id);
    const next = nextLines[index];
    const name = nameOf(db.materials, old.materialId);
    ensure(next, `「${name}」は入荷済みのため明細を削除できません`);
    ensure(next.materialId === old.materialId, `「${name}」は入荷済みのため材料を変更できません`, `lines.${index}.materialId`);
    ensure(next.unitPrice === old.unitPrice, `「${name}」は入荷済みのため単価を変更できません（入荷時の単価で在庫に計上済み）`, `lines.${index}.unitPrice`);
    ensure(next.quantity >= received - 1e-9, `「${name}」の発注数量は入荷済数 ${formatQty(received, materialUnit(db, old.materialId))} 以上にしてください`, `lines.${index}.quantity`);
  }
  ensure(input.supplierId === po.supplierId || po.lines.every((l) => receivedQtyOfLine(db, l.id) === 0), "入荷済みの発注は仕入先を変更できません", "supplierId");

  const named = (o: { supplierId: ID; deliveryLocationId: ID; buyerId: ID | null; orderDate: ISODate; note: string }) => ({
    ...o,
    supplier: nameOf(db.suppliers, o.supplierId),
    location: nameOf(db.locations, o.deliveryLocationId),
    buyer: nameOf(db.employees, o.buyerId),
  });
  const changes: FieldChange[] = diffFields(named(po), named(v), { supplier: "仕入先", orderDate: "発注日", location: "納入場所", buyer: "購買担当", note: "備考" });
  for (const next of nextLines) {
    const old = po.lines.find((l) => l.id === next.id);
    if (!old) {
      changes.push({ label: "明細追加", before: "", after: `${materialLabel(db, next.materialId)} × ${formatNumber(next.quantity, 3)}` });
      continue;
    }
    const name = nameOf(db.materials, old.materialId);
    if (old.materialId !== next.materialId) changes.push({ label: `${name} 材料`, before: materialLabel(db, old.materialId), after: materialLabel(db, next.materialId) });
    if (old.quantity !== next.quantity) changes.push({ label: `${name} 数量`, before: formatNumber(old.quantity, 3), after: formatNumber(next.quantity, 3) });
    if (old.unitPrice !== next.unitPrice) changes.push({ label: `${name} 単価`, before: formatYen(old.unitPrice), after: formatYen(next.unitPrice) });
    if (old.dueDate !== next.dueDate) changes.push({ label: `${name} 納入予定日`, before: formatDate(old.dueDate), after: formatDate(next.dueDate) });
  }
  for (const old of po.lines) {
    if (!nextLines.some((l) => l.id === old.id)) changes.push({ label: "明細削除", before: `${materialLabel(db, old.materialId)} × ${formatNumber(old.quantity, 3)}`, after: "" });
  }

  Object.assign(po, {
    supplierId: v.supplierId,
    orderDate: v.orderDate,
    deliveryLocationId: v.deliveryLocationId,
    buyerId: v.buyerId,
    productionOrderId: v.productionOrderId,
    lines: nextLines,
    note: v.note,
  });
  touch(po, ctx);
  writeAudit(db, ctx, {
    entityType: "purchaseOrder",
    entityId: po.id,
    entityLabel: po.number,
    action: "更新",
    summary: changes.length ? `発注を更新（${changes.length}項目）` : "発注を保存（変更なし）",
    changes,
  });
};

export const issuePurchaseOrder: Service<{ id: ID }, void> = (db, input, ctx) => {
  const po = getOrThrow(db.purchaseOrders, input.id, "発注");
  ensure(po.state === "draft", "作成中の発注だけを発注済みにできます");
  // 作成中のあいだに仕入先・材料が無効になっていないか
  const supplier = getOrThrow(db.suppliers, po.supplierId, "仕入先");
  ensure(supplier.active, `${supplier.name} は取引停止中のため発注できません。仕入先を変更してください`);
  const inactive = po.lines.map((l) => db.materials.find((m) => m.id === l.materialId)).filter((m) => m && !m.active);
  ensure(inactive.length === 0, `無効になった材料（${inactive.map((m) => m!.name).join("、")}）が含まれています。明細を見直してください`);
  po.state = "ordered";
  touch(po, ctx);
  writeAudit(db, ctx, { entityType: "purchaseOrder", entityId: po.id, entityLabel: po.number, action: "発注", summary: "発注済みにしました" });
};

export const cancelPurchaseOrder: Service<{ id: ID; reason?: string }, void> = (db, input, ctx) => {
  const po = getOrThrow(db.purchaseOrders, input.id, "発注");
  ensure(po.state !== "cancelled", "この発注はすでに取り消されています");
  ensure(po.lines.every((l) => receivedQtyOfLine(db, l.id) === 0), "入荷済みの明細がある発注は取り消せません。入荷を取り消してから操作してください");
  const reason = (input.reason ?? "").trim();
  po.state = "cancelled";
  po.cancelReason = reason;
  touch(po, ctx);
  writeAudit(db, ctx, { entityType: "purchaseOrder", entityId: po.id, entityLabel: po.number, action: "取消", summary: `発注を取り消しました${reason ? `（${reason}）` : ""}` });
};

export const deletePurchaseOrder: Service<{ id: ID }, void> = (db, input, ctx) => {
  const po = getOrThrow(db.purchaseOrders, input.id, "発注");
  ensure(po.state === "draft", "削除できるのは作成中の発注だけです。発注済みのものは取り消してください");
  db.purchaseOrders.splice(db.purchaseOrders.indexOf(po), 1);
  writeAudit(db, ctx, { entityType: "purchaseOrder", entityId: po.id, entityLabel: po.number, action: "削除", summary: `発注を削除しました（${nameOf(db.suppliers, po.supplierId)}）` });
};

/** 入荷登録（分納可）。入出庫台帳に入荷を記録し、材料の単価を最終仕入単価に更新する */
export const receiveMaterial: Service<ReceiveInput, ID> = (db, input, ctx) => {
  const v = parseInput(receiptSchema, input);
  const po = getOrThrow(db.purchaseOrders, v.purchaseOrderId, "発注");
  ensure(po.state === "ordered", po.state === "draft" ? "作成中の発注は入荷登録できません。先に発注済みにしてください" : "取り消した発注は入荷登録できません");
  const line = getOrThrow(po.lines, v.lineId, "発注明細");
  ensure(v.date >= po.orderDate, `入荷日は発注日（${formatDate(po.orderDate)}）以降にしてください`, "date");
  ensure(v.date <= toISODate(ctx.now), "入荷日に今日より先の日付は入れられません", "date");
  ensureMaterialLocation(db, v.locationId, "入荷場所", "locationId");
  const material = getOrThrow(db.materials, line.materialId, "材料");
  const received = receivedQtyOfLine(db, line.id);
  const remaining = roundQty(line.quantity - received);
  const unit = materialUnit(db, line.materialId);
  ensure(remaining > 0, "この明細はすでに全数入荷しています");
  ensureUnitQuantity(db, material.unitId, v.quantity, "入荷数量", "quantity");
  ensure(v.quantity <= remaining + 1e-9, `入荷数量が発注残を超えています（発注残 ${formatQty(remaining, unit)}）`, "quantity");

  const id = ctx.newId();
  const number = nextNumber(db.counters, "receipt", dateOf(v.date));
  postInventory(db, ctx, {
    type: "receipt",
    itemType: "material",
    itemId: line.materialId,
    locationId: v.locationId,
    quantity: v.quantity,
    unitPrice: line.unitPrice,
    refType: "receipt",
    refId: id,
    reason: `${po.number} 入荷`,
    date: v.date,
  });
  const receipt: Receipt = {
    ...newAudited(ctx, id),
    number,
    purchaseOrderId: po.id,
    purchaseOrderLineId: line.id,
    materialId: line.materialId,
    date: v.date,
    quantity: roundQty(v.quantity),
    unitPrice: line.unitPrice,
    locationId: v.locationId,
    receivedBy: ctx.userId,
    cancelled: false,
    note: v.note,
  };
  db.receipts.push(receipt);
  // 最終仕入原価法：材料の単価を今回の仕入単価にする
  material.unitPrice = line.unitPrice;
  touch(po, ctx);
  const isPartial = v.quantity < remaining - 1e-9;
  writeAudit(db, ctx, {
    entityType: "purchaseOrder",
    entityId: po.id,
    entityLabel: po.number,
    action: "入荷",
    summary: `${material.name} を ${formatQty(v.quantity, unit)} 入荷（${number}・${isPartial ? `分納・残 ${formatQty(remaining - v.quantity, unit)}` : "完納"}）`,
  });
  return id;
};

export const cancelReceipt: Service<{ id: ID; reason: string }, void> = (db, input, ctx) => {
  const receipt = getOrThrow(db.receipts, input.id, "入荷");
  ensure(!receipt.cancelled, "この入荷はすでに取り消されています");
  ensure(input.reason.trim().length > 0, "取消理由を入力してください", "reason");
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
    summary: `入荷 ${receipt.number}（${nameOf(db.materials, receipt.materialId)} ${formatQty(receipt.quantity, materialUnit(db, receipt.materialId))}）を取消（${input.reason.trim()}）`,
  });
};
