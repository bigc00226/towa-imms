import { roundQty } from "@/lib/calculations/money";
import { toLocalDateTime } from "@/lib/dates";
import { formatQty } from "@/lib/formatting";
import { nextNumber } from "@/lib/numbering";
import { allocatedOf, stockOf } from "@/selectors/inventory";
import type { ID, ISODate } from "@/types/common";
import type { Database } from "@/types/database";
import type { InventoryRefType, InventoryTransaction, InventoryTxType, ItemType, StocktakeLine } from "@/types/transactions";
import {
  MOVEMENT_LABEL,
  movementSchema,
  reverseMovementSchema,
  stocktakeCountsSchema,
  stocktakeSchema,
  transferSchema,
  type CreateStocktakeInput,
  type ManualMovementInput,
  type ReverseMovementInput,
  type StocktakeCountsInput,
  type TransferInput,
} from "@/lib/validation/inventory";
import {
  DomainError,
  ensure,
  ensureRef,
  ensureUnitQuantity,
  getOrThrow,
  newAudited,
  nowISO,
  parseInput,
  todayOf,
  touch,
  writeAudit,
  type Service,
  type ServiceContext,
} from "./core";

export type { CreateStocktakeInput, ManualMovementInput, TransferInput } from "@/lib/validation/inventory";

export function itemLabel(db: Database, itemType: ItemType, itemId: ID): string {
  if (itemType === "material") {
    const m = db.materials.find((x) => x.id === itemId);
    return m ? `${m.name}（${m.code}）` : "不明な材料";
  }
  const p = db.products.find((x) => x.id === itemId);
  return p ? `${p.name} ${p.code}` : "不明な製品";
}

export function itemUnitName(db: Database, itemType: ItemType, itemId: ID): string {
  const item = itemType === "material" ? db.materials.find((x) => x.id === itemId) : db.products.find((x) => x.id === itemId);
  return db.units.find((u) => u.id === item?.unitId)?.name ?? "";
}

function itemUnitPrice(db: Database, itemType: ItemType, itemId: ID): number {
  if (itemType === "material") return db.materials.find((x) => x.id === itemId)?.unitPrice ?? 0;
  return db.products.find((x) => x.id === itemId)?.standardCost ?? 0;
}

export interface PostInventoryInput {
  type: InventoryTxType;
  itemType: ItemType;
  itemId: ID;
  locationId: ID;
  quantity: number;
  unitPrice?: number;
  refType: InventoryRefType;
  refId?: ID | null;
  transferId?: ID | null;
  reason?: string;
  /** 処理日（省略時は処理日時） */
  date?: ISODate;
  /** 在庫移動の出庫など、製品の合計在庫が変わらない処理では引当のチェックをしない */
  skipAllocationCheck?: boolean;
  /** 在庫不足のエラーを結び付ける入力項目 */
  field?: string;
}

/**
 * 入出庫台帳に1行追加する。すべての在庫の増減はこの関数を通す。
 * 出庫で保管場所の在庫がマイナスになる場合、製品の在庫が引当数を下回る場合はエラー。
 */
export function postInventory(db: Database, ctx: ServiceContext, input: PostInventoryInput): InventoryTransaction {
  ensure(input.quantity !== 0, "数量が0の入出庫は登録できません");
  getOrThrow(db.locations, input.locationId, "保管場所");
  const quantity = roundQty(input.quantity);

  if (quantity < 0) {
    const atLocation = stockOf(db, input.itemType, input.itemId, input.locationId);
    if (atLocation + quantity < -1e-9) {
      const location = db.locations.find((l) => l.id === input.locationId);
      const unit = itemUnitName(db, input.itemType, input.itemId);
      throw new DomainError(
        `${itemLabel(db, input.itemType, input.itemId)} の在庫が足りません（${location?.name ?? ""}の在庫 ${formatQty(atLocation, unit)}、必要 ${formatQty(-quantity, unit)}）`,
        { field: input.field },
      );
    }
    if (input.itemType === "product" && !input.skipAllocationCheck) {
      const total = stockOf(db, "product", input.itemId);
      const allocated = allocatedOf(db, input.itemId);
      if (total + quantity < allocated - 1e-9) {
        const unit = itemUnitName(db, "product", input.itemId);
        throw new DomainError(
          `${itemLabel(db, "product", input.itemId)} は受注に引き当て済みの在庫があるため出庫できません（在庫 ${formatQty(total, unit)}、引当 ${formatQty(allocated, unit)}、出庫できるのは ${formatQty(Math.max(0, roundQty(total - allocated)), unit)} まで）`,
          { field: input.field },
        );
      }
    }
  }

  const datetime = input.date ? `${input.date}T${toLocalDateTime(ctx.now).slice(11)}` : toLocalDateTime(ctx.now);
  const tx: InventoryTransaction = {
    id: ctx.newId(),
    number: nextNumber(db.counters, "inventory", input.date ? new Date(`${input.date}T00:00:00`) : ctx.now),
    datetime,
    type: input.type,
    itemType: input.itemType,
    itemId: input.itemId,
    locationId: input.locationId,
    quantity,
    unitPrice: input.unitPrice ?? itemUnitPrice(db, input.itemType, input.itemId),
    refType: input.refType,
    refId: input.refId ?? null,
    transferId: input.transferId ?? null,
    reason: input.reason ?? "",
    employeeId: ctx.userId,
    createdAt: nowISO(ctx),
    createdBy: ctx.userId,
  };
  db.inventoryTransactions.push(tx);
  return tx;
}

/* ───────── 在庫処理（入庫・出庫・調整・移動） ───────── */

/** 品目と保管場所を確かめる（品目が有効か、保管場所の区分が品目に合うか、単位の小数） */
function validateItemAndLocation(
  db: Database,
  itemType: ItemType,
  itemId: ID,
  locationId: ID,
  locationField: string,
  options: { allowInactiveItem?: boolean; quantity?: number; quantityLabel?: string } = {},
): void {
  const items = itemType === "material" ? db.materials : db.products;
  const label = itemType === "material" ? "材料" : "製品";
  ensureRef(items, itemId, label, "itemId", options.allowInactiveItem ? itemId : undefined);
  ensureRef(db.locations, locationId, "保管場所", locationField);
  const location = db.locations.find((l) => l.id === locationId)!;
  ensure(location.kind === itemType, `${location.name} は${label}の保管場所ではありません。${label}の保管場所を選んでください`, locationField);
  if (options.quantity !== undefined) {
    const item = items.find((i) => i.id === itemId)!;
    ensureUnitQuantity(db, item.unitId, options.quantity, options.quantityLabel ?? "数量", "quantity");
  }
}

function ensureNotFuture(ctx: ServiceContext, date: ISODate, label = "処理日"): void {
  ensure(date <= todayOf(ctx), `${label}に未来の日付は入力できません`, "date");
}

export const registerManualMovement: Service<ManualMovementInput, InventoryTransaction> = (db, raw, ctx) => {
  const input = parseInput(movementSchema, raw);
  ensureNotFuture(ctx, input.date);
  // 無効にした品目も、残っている在庫の出庫・調整はできる（入庫はできない）
  validateItemAndLocation(db, input.itemType, input.itemId, input.locationId, "locationId", {
    allowInactiveItem: input.kind !== "inbound",
    quantity: input.quantity,
    quantityLabel: { inbound: "入庫数", issue: "出庫数", adjustment: "調整数" }[input.kind],
  });
  const quantity = input.kind === "issue" ? -input.quantity : input.quantity;
  const tx = postInventory(db, ctx, {
    type: input.kind,
    itemType: input.itemType,
    itemId: input.itemId,
    locationId: input.locationId,
    quantity,
    refType: "manual",
    reason: input.reason,
    date: input.date,
    field: "quantity",
  });
  const unit = itemUnitName(db, input.itemType, input.itemId);
  writeAudit(db, ctx, {
    entityType: "inventory",
    entityId: tx.id,
    entityLabel: tx.number,
    action: MOVEMENT_LABEL[input.kind],
    summary: `${itemLabel(db, input.itemType, input.itemId)} ${quantity > 0 ? "+" : ""}${formatQty(quantity, unit)}（${input.reason}）`,
  });
  return tx;
};

export const transferInventory: Service<TransferInput, { out: InventoryTransaction; in: InventoryTransaction }> = (db, raw, ctx) => {
  const input = parseInput(transferSchema, raw);
  ensureNotFuture(ctx, input.date);
  validateItemAndLocation(db, input.itemType, input.itemId, input.fromLocationId, "fromLocationId", {
    allowInactiveItem: true,
    quantity: input.quantity,
    quantityLabel: "移動数",
  });
  validateItemAndLocation(db, input.itemType, input.itemId, input.toLocationId, "toLocationId", { allowInactiveItem: true });
  const base = {
    itemType: input.itemType,
    itemId: input.itemId,
    refType: "manual" as const,
    transferId: ctx.newId(),
    reason: input.reason || "在庫移動",
    date: input.date,
  };
  // 製品の引当は保管場所に依存しないため、移動の出庫では引当のチェックをしない（場所の在庫不足はチェックする）
  const out = postInventory(db, ctx, {
    ...base,
    type: "transfer_out",
    locationId: input.fromLocationId,
    quantity: -input.quantity,
    skipAllocationCheck: true,
    field: "quantity",
  });
  const inTx = postInventory(db, ctx, { ...base, type: "transfer_in", locationId: input.toLocationId, quantity: input.quantity });
  const from = db.locations.find((l) => l.id === input.fromLocationId)?.name ?? "";
  const to = db.locations.find((l) => l.id === input.toLocationId)?.name ?? "";
  writeAudit(db, ctx, {
    entityType: "inventory",
    entityId: out.id,
    entityLabel: out.number,
    action: "在庫移動",
    summary: `${itemLabel(db, input.itemType, input.itemId)} ${formatQty(input.quantity, itemUnitName(db, input.itemType, input.itemId))}：${from} → ${to}`,
  });
  return { out, in: inTx };
};

/** 取消の対象にできる入出庫か（手入力の入庫・出庫・調整・移動で、まだ取り消していないもの） */
export function reversalBlocker(db: Pick<Database, "inventoryTransactions">, tx: InventoryTransaction): string | null {
  if (tx.type === "reversal") return "取消の記録は取り消せません";
  if (tx.refType !== "manual") return "入荷・生産・出荷・棚卸から作られた入出庫は、元の伝票で取り消してください";
  const ids = new Set([tx.id]);
  if (tx.transferId) for (const t of db.inventoryTransactions) if (t.transferId === tx.transferId) ids.add(t.id);
  if (db.inventoryTransactions.some((t) => t.type === "reversal" && t.refId !== null && ids.has(t.refId))) return "この処理はすでに取り消しています";
  return null;
}

/**
 * 誤って登録した在庫処理を取り消す。元の記録は残し、逆の数量の記録を追加する。
 * 在庫移動は出と入の両方を取り消す。
 */
export const reverseMovement: Service<ReverseMovementInput, InventoryTransaction[]> = (db, raw, ctx) => {
  const input = parseInput(reverseMovementSchema, raw);
  const tx = getOrThrow(db.inventoryTransactions, input.id, "在庫処理");
  const blocker = reversalBlocker(db, tx);
  if (blocker) throw new DomainError(blocker);
  const legs = tx.transferId ? db.inventoryTransactions.filter((t) => t.transferId === tx.transferId && t.type !== "reversal") : [tx];
  // 増えた分（移動の入）から先に戻す。戻す先で在庫が足りなければエラー
  const ordered = [...legs].sort((a, b) => b.quantity - a.quantity);
  const created = ordered.map((leg) =>
    postInventory(db, ctx, {
      type: "reversal",
      itemType: leg.itemType,
      itemId: leg.itemId,
      locationId: leg.locationId,
      quantity: -leg.quantity,
      unitPrice: leg.unitPrice,
      refType: "manual",
      refId: leg.id,
      transferId: null,
      reason: `${leg.number} の取消（${input.reason}）`,
      skipAllocationCheck: Boolean(tx.transferId),
    }),
  );
  const unit = itemUnitName(db, tx.itemType, tx.itemId);
  writeAudit(db, ctx, {
    entityType: "inventory",
    entityId: tx.id,
    entityLabel: tx.number,
    action: "取消",
    summary: `${itemLabel(db, tx.itemType, tx.itemId)} ${tx.transferId ? "在庫移動" : formatQty(tx.quantity, unit)} を取消（${input.reason}）`,
  });
  return created;
};

/* ───────── 棚卸 ───────── */

export const createStocktake: Service<CreateStocktakeInput, string> = (db, raw, ctx) => {
  const input = parseInput(stocktakeSchema, raw);
  ensure(input.date <= todayOf(ctx), "棚卸日に未来の日付は入力できません", "date");
  ensureRef(db.locations, input.locationId, "保管場所", "locationId");
  if (input.locationId) {
    const loc = db.locations.find((l) => l.id === input.locationId)!;
    ensure(loc.kind !== "wip", `${loc.name} は仕掛品の置場のため、棚卸の対象にできません`, "locationId");
    ensure(input.itemType === "all" || loc.kind === input.itemType, `${loc.name} には${input.itemType === "material" ? "材料" : "製品"}を置いていません。対象の品目を見直してください`, "itemType");
  }
  const running = db.stocktakes.find((s) => s.status === "counting" && (s.locationId === input.locationId || s.locationId === null || input.locationId === null));
  ensure(!running, `実施中の棚卸（${running?.number ?? ""}）と保管場所が重なっています。先に確定または取り消してください`, "locationId");
  const lines: StocktakeLine[] = [];
  const locations = db.locations.filter((l) => l.active && (input.locationId === null || l.id === input.locationId));
  const targets: { itemType: ItemType; itemId: ID; defaultLocationId: ID }[] = [];
  if (input.itemType !== "product") {
    for (const m of db.materials) if (m.active) targets.push({ itemType: "material", itemId: m.id, defaultLocationId: m.locationId });
  }
  if (input.itemType !== "material") {
    for (const p of db.products) if (p.active) targets.push({ itemType: "product", itemId: p.id, defaultLocationId: p.locationId });
  }
  for (const loc of locations) {
    for (const t of targets) {
      const qty = stockOf(db, t.itemType, t.itemId, loc.id);
      // 在庫がある品目と、その場所が標準の保管場所の品目を棚卸対象にする
      if (qty !== 0 || t.defaultLocationId === loc.id) {
        lines.push({ id: ctx.newId(), itemType: t.itemType, itemId: t.itemId, locationId: loc.id, systemQty: qty, countedQty: null });
      }
    }
  }
  ensure(lines.length > 0, "棚卸の対象になる品目がありません");
  const number = nextNumber(db.counters, "stocktake", new Date(`${input.date}T00:00:00`));
  const id = ctx.newId();
  db.stocktakes.push({
    ...newAudited(ctx, id),
    number,
    date: input.date,
    locationId: input.locationId,
    status: "counting",
    lines,
    confirmedAt: null,
    note: input.note,
  });
  writeAudit(db, ctx, { entityType: "stocktake", entityId: id, entityLabel: number, action: "作成", summary: `棚卸を開始（${lines.length}品目）` });
  return id;
};

export const saveStocktakeCounts: Service<StocktakeCountsInput, { saved: number }> = (db, raw, ctx) => {
  const input = parseInput(stocktakeCountsSchema, raw);
  const st = getOrThrow(db.stocktakes, input.id, "棚卸");
  ensure(st.status === "counting", "確定済みまたは取り消した棚卸は変更できません");
  let saved = 0;
  input.counts.forEach((c, i) => {
    const line = st.lines.find((l) => l.id === c.lineId);
    if (!line) return;
    if (c.countedQty !== null) {
      const item = line.itemType === "material" ? db.materials.find((m) => m.id === line.itemId) : db.products.find((p) => p.id === line.itemId);
      if (item) ensureUnitQuantity(db, item.unitId, c.countedQty, `${itemLabel(db, line.itemType, line.itemId)} の実棚数`, `counts.${i}.countedQty`);
    }
    const next = c.countedQty === null ? null : roundQty(c.countedQty);
    if (next !== line.countedQty) saved += 1;
    line.countedQty = next;
  });
  touch(st, ctx);
  return { saved };
};

/** 製品の在庫が引当数を下回ったとき、納期の遅い受注明細から引当を外す。外した受注番号を返す */
function releaseExcessAllocations(db: Database, ctx: ServiceContext, productIds: readonly ID[]): string[] {
  const released: string[] = [];
  for (const productId of productIds) {
    let excess = roundQty(allocatedOf(db, productId) - stockOf(db, "product", productId));
    if (excess <= 0) continue;
    const lines = db.salesOrders
      .filter((o) => !o.cancelled)
      .flatMap((o) => o.lines.filter((l) => l.productId === productId && l.allocatedQty > 0).map((line) => ({ order: o, line })))
      .sort((a, b) => b.line.confirmedDate.localeCompare(a.line.confirmedDate));
    for (const { order, line } of lines) {
      if (excess <= 0) break;
      const take = Math.min(line.allocatedQty, excess);
      line.allocatedQty = roundQty(line.allocatedQty - take);
      excess = roundQty(excess - take);
      touch(order, ctx);
      if (!released.includes(order.number)) released.push(order.number);
    }
  }
  return released;
}

export const confirmStocktake: Service<{ id: ID }, { adjusted: number; amount: number; released: string[] }> = (db, input, ctx) => {
  const st = getOrThrow(db.stocktakes, input.id, "棚卸");
  ensure(st.status === "counting", "この棚卸はすでに確定または取り消されています");
  const uncounted = st.lines.filter((l) => l.countedQty === null).length;
  ensure(uncounted === 0, `実棚数が未入力の品目が ${uncounted} 件あります`);
  let adjusted = 0;
  let amount = 0;
  for (const line of st.lines) {
    // 棚卸の開始後に入出庫があった場合も、確定時点の帳簿数との差を調整する
    const current = stockOf(db, line.itemType, line.itemId, line.locationId);
    const diff = roundQty((line.countedQty ?? 0) - current);
    if (diff === 0) continue;
    const tx = postInventory(db, ctx, {
      type: "stocktake",
      itemType: line.itemType,
      itemId: line.itemId,
      locationId: line.locationId,
      quantity: diff,
      refType: "stocktake",
      refId: st.id,
      reason: `棚卸差異（${st.number}）`,
      date: st.date,
      skipAllocationCheck: true,
    });
    amount += diff * tx.unitPrice;
    adjusted += 1;
  }
  // 実在庫が受注の引当数を下回った製品は、納期の遅い受注から引当を外す（出荷できない引当を残さない）
  const released = releaseExcessAllocations(db, ctx, [...new Set(st.lines.filter((l) => l.itemType === "product").map((l) => l.itemId))]);
  st.status = "confirmed";
  st.confirmedAt = nowISO(ctx);
  touch(st, ctx);
  writeAudit(db, ctx, {
    entityType: "stocktake",
    entityId: st.id,
    entityLabel: st.number,
    action: "確定",
    summary: `棚卸を確定（差異 ${adjusted} 件を在庫に反映${released.length > 0 ? `、引当を解除 ${released.join("・")}` : ""}）`,
  });
  return { adjusted, amount: Math.round(amount), released };
};

export const cancelStocktake: Service<{ id: ID; reason?: string }, void> = (db, input, ctx) => {
  const st = getOrThrow(db.stocktakes, input.id, "棚卸");
  ensure(st.status === "counting", "確定済みの棚卸は取り消せません");
  const reason = input.reason?.trim() ?? "";
  st.status = "cancelled";
  if (reason) st.note = [st.note, `【取消】${reason}`].filter(Boolean).join("\n");
  touch(st, ctx);
  writeAudit(db, ctx, { entityType: "stocktake", entityId: st.id, entityLabel: st.number, action: "取消", summary: reason ? `棚卸を取り消し（${reason}）` : "棚卸を取り消し" });
};
