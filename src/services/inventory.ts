import { roundQty } from "@/lib/calculations/money";
import { toLocalDateTime } from "@/lib/dates";
import { formatQty } from "@/lib/formatting";
import { nextNumber } from "@/lib/numbering";
import { allocatedOf, stockOf } from "@/selectors/inventory";
import type { ID, ISODate } from "@/types/common";
import type { Database } from "@/types/database";
import type { InventoryRefType, InventoryTransaction, InventoryTxType, ItemType, StocktakeLine } from "@/types/transactions";
import {
  DomainError,
  ensure,
  ensurePositive,
  getOrThrow,
  newAudited,
  nowISO,
  touch,
  writeAudit,
  type Service,
  type ServiceContext,
} from "./core";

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
      );
    }
    if (input.itemType === "product" && !input.skipAllocationCheck) {
      const total = stockOf(db, "product", input.itemId);
      const allocated = allocatedOf(db, input.itemId);
      if (total + quantity < allocated - 1e-9) {
        const unit = itemUnitName(db, "product", input.itemId);
        throw new DomainError(
          `${itemLabel(db, "product", input.itemId)} は受注に引き当て済みの在庫があるため出庫できません（在庫 ${formatQty(total, unit)}、引当 ${formatQty(allocated, unit)}）`,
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

export interface ManualMovementInput {
  kind: "inbound" | "issue" | "adjustment";
  itemType: ItemType;
  itemId: ID;
  locationId: ID;
  /** 入庫・出庫は正の数、調整は増減（±） */
  quantity: number;
  date: ISODate;
  reason: string;
}

const MOVEMENT_LABEL = { inbound: "入庫", issue: "出庫", adjustment: "在庫調整" } as const;

export const registerManualMovement: Service<ManualMovementInput, InventoryTransaction> = (db, input, ctx) => {
  ensure(input.reason.trim().length > 0, `${MOVEMENT_LABEL[input.kind]}の理由を入力してください`);
  if (input.kind === "adjustment") {
    ensure(Number.isFinite(input.quantity) && input.quantity !== 0, "調整数は0以外の数を入力してください");
  } else {
    ensurePositive(input.quantity, "数量");
  }
  const quantity = input.kind === "issue" ? -input.quantity : input.quantity;
  const tx = postInventory(db, ctx, {
    type: input.kind,
    itemType: input.itemType,
    itemId: input.itemId,
    locationId: input.locationId,
    quantity,
    refType: "manual",
    reason: input.reason.trim(),
    date: input.date,
  });
  const unit = itemUnitName(db, input.itemType, input.itemId);
  writeAudit(db, ctx, {
    entityType: "inventory",
    entityId: tx.id,
    entityLabel: tx.number,
    action: MOVEMENT_LABEL[input.kind],
    summary: `${itemLabel(db, input.itemType, input.itemId)} ${quantity > 0 ? "+" : ""}${formatQty(quantity, unit)}（${input.reason.trim()}）`,
  });
  return tx;
};

export interface TransferInput {
  itemType: ItemType;
  itemId: ID;
  fromLocationId: ID;
  toLocationId: ID;
  quantity: number;
  date: ISODate;
  reason: string;
}

export const transferInventory: Service<TransferInput, { out: InventoryTransaction; in: InventoryTransaction }> = (
  db,
  input,
  ctx,
) => {
  ensurePositive(input.quantity, "移動数");
  ensure(input.fromLocationId !== input.toLocationId, "移動元と移動先が同じです");
  getOrThrow(db.locations, input.toLocationId, "移動先の保管場所");
  const base = {
    itemType: input.itemType,
    itemId: input.itemId,
    refType: "manual" as const,
    transferId: ctx.newId(),
    reason: input.reason.trim() || "在庫移動",
    date: input.date,
  };
  // 製品の引当は保管場所に依存しないため、移動の出庫では引当のチェックをしない（場所の在庫不足はチェックする）
  const out = postInventory(db, ctx, {
    ...base,
    type: "transfer_out",
    locationId: input.fromLocationId,
    quantity: -input.quantity,
    skipAllocationCheck: true,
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

/* ───────── 棚卸 ───────── */

export interface CreateStocktakeInput {
  date: ISODate;
  /** null なら全保管場所 */
  locationId: ID | null;
  itemType: ItemType | "all";
  note: string;
}

export const createStocktake: Service<CreateStocktakeInput, string> = (db, input, ctx) => {
  ensure(
    !db.stocktakes.some((s) => s.status === "counting" && (s.locationId === input.locationId || s.locationId === null || input.locationId === null)),
    "同じ保管場所で実施中の棚卸があります。先に確定または取り消してください",
  );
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

export const saveStocktakeCounts: Service<{ id: ID; counts: { lineId: ID; countedQty: number | null }[] }, void> = (
  db,
  input,
  ctx,
) => {
  const st = getOrThrow(db.stocktakes, input.id, "棚卸");
  ensure(st.status === "counting", "確定済みまたは取り消した棚卸は変更できません");
  for (const c of input.counts) {
    const line = st.lines.find((l) => l.id === c.lineId);
    if (!line) continue;
    if (c.countedQty !== null) ensure(Number.isFinite(c.countedQty) && c.countedQty >= 0, "実棚数は0以上の数を入力してください");
    line.countedQty = c.countedQty === null ? null : roundQty(c.countedQty);
  }
  touch(st, ctx);
};

export const confirmStocktake: Service<{ id: ID }, { adjusted: number }> = (db, input, ctx) => {
  const st = getOrThrow(db.stocktakes, input.id, "棚卸");
  ensure(st.status === "counting", "この棚卸はすでに確定または取り消されています");
  const uncounted = st.lines.filter((l) => l.countedQty === null).length;
  ensure(uncounted === 0, `実棚数が未入力の品目が ${uncounted} 件あります`);
  let adjusted = 0;
  for (const line of st.lines) {
    // 棚卸の開始後に入出庫があった場合も、確定時点の帳簿数との差を調整する
    const current = stockOf(db, line.itemType, line.itemId, line.locationId);
    const diff = roundQty((line.countedQty ?? 0) - current);
    if (diff === 0) continue;
    postInventory(db, ctx, {
      type: "stocktake",
      itemType: line.itemType,
      itemId: line.itemId,
      locationId: line.locationId,
      quantity: diff,
      refType: "stocktake",
      refId: st.id,
      reason: `棚卸差異（${st.number}）`,
      date: st.date,
    });
    adjusted += 1;
  }
  st.status = "confirmed";
  st.confirmedAt = nowISO(ctx);
  touch(st, ctx);
  writeAudit(db, ctx, { entityType: "stocktake", entityId: st.id, entityLabel: st.number, action: "確定", summary: `棚卸を確定（差異 ${adjusted} 件を在庫に反映）` });
  return { adjusted };
};

export const cancelStocktake: Service<{ id: ID }, void> = (db, input, ctx) => {
  const st = getOrThrow(db.stocktakes, input.id, "棚卸");
  ensure(st.status === "counting", "確定済みの棚卸は取り消せません");
  st.status = "cancelled";
  touch(st, ctx);
  writeAudit(db, ctx, { entityType: "stocktake", entityId: st.id, entityLabel: st.number, action: "取消", summary: "棚卸を取り消し" });
};
