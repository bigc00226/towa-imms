import { z } from "zod";
import { dateText, numberValue, optionalRefId, optionalText, refId, requiredText } from "./common";

/**
 * 在庫処理（入庫・出庫・在庫調整・在庫移動）と棚卸の入力チェック。
 * 画面のフォームと業務処理（services/inventory.ts）で同じ定義を使う。
 * 品目・保管場所が有効かどうか、単位の小数、在庫が足りるかどうかは業務処理で確かめる。
 */

const MAX_QTY = 9_999_999;

export const ITEM_TYPES = ["material", "product"] as const;
export const MOVEMENT_KINDS = ["inbound", "issue", "adjustment"] as const;
export type MovementKind = (typeof MOVEMENT_KINDS)[number];

export const MOVEMENT_LABEL: Record<MovementKind, string> = { inbound: "入庫", issue: "出庫", adjustment: "在庫調整" };
export const MOVEMENT_QTY_LABEL: Record<MovementKind, string> = { inbound: "入庫数", issue: "出庫数", adjustment: "調整数" };

const itemType = z.enum(ITEM_TYPES, { error: "品目の種類を選んでください" });

const movementFields = {
  itemType,
  itemId: refId("品目"),
  locationId: refId("保管場所"),
  date: dateText("処理日"),
  reason: requiredText("理由", 100),
};

/**
 * 入庫・出庫・在庫調整。数量の欄の名前（入庫数・出庫数・調整数）でエラーを出すため、処理の種類ごとに定義する。
 * 入庫数・出庫数は正の数、調整数は増やすときは正、減らすときは負の数（0は不可）。
 */
export const movementSchema = z.discriminatedUnion(
  "kind",
  [
    z.object({ kind: z.literal("inbound"), ...movementFields, quantity: numberValue(MOVEMENT_QTY_LABEL.inbound, { positive: true, max: MAX_QTY, decimals: 3 }) }),
    z.object({ kind: z.literal("issue"), ...movementFields, quantity: numberValue(MOVEMENT_QTY_LABEL.issue, { positive: true, max: MAX_QTY, decimals: 3 }) }),
    z.object({
      kind: z.literal("adjustment"),
      ...movementFields,
      quantity: numberValue(MOVEMENT_QTY_LABEL.adjustment, { min: -MAX_QTY, max: MAX_QTY, decimals: 3 }).refine((v) => v !== 0, "調整数は0以外の数を入力してください（減らすときはマイナス）"),
    }),
  ],
  { error: "処理の種類を選んでください" },
);

export type MovementFormValues = z.input<typeof movementSchema>;
export type ManualMovementInput = z.output<typeof movementSchema>;

/** 在庫移動（保管場所の間で動かす。合計の在庫数は変わらない） */
export const transferSchema = z
  .object({
    itemType,
    itemId: refId("品目"),
    fromLocationId: refId("移動元"),
    toLocationId: refId("移動先"),
    quantity: numberValue("移動数", { positive: true, max: MAX_QTY, decimals: 3 }),
    date: dateText("処理日"),
    reason: optionalText("理由", 100),
  })
  .superRefine((v, ctx) => {
    if (v.fromLocationId && v.fromLocationId === v.toLocationId) {
      ctx.addIssue({ code: "custom", path: ["toLocationId"], message: "移動先には移動元と別の保管場所を選んでください" });
    }
  });

export type TransferFormValues = z.input<typeof transferSchema>;
export type TransferInput = z.output<typeof transferSchema>;

/** 入出庫の取消（誤って登録した在庫処理を、逆の数量で打ち消す） */
export const reverseMovementSchema = z.object({
  id: refId("在庫処理"),
  reason: requiredText("取消理由", 100),
});

export type ReverseMovementInput = z.output<typeof reverseMovementSchema>;

/* ───────── 棚卸 ───────── */

export const stocktakeSchema = z.object({
  date: dateText("棚卸日"),
  /** null なら全保管場所 */
  locationId: optionalRefId(),
  itemType: z.enum(["all", ...ITEM_TYPES], { error: "対象の品目を選んでください" }),
  note: optionalText("メモ", 200),
});

export type StocktakeFormValues = z.input<typeof stocktakeSchema>;
export type CreateStocktakeInput = z.output<typeof stocktakeSchema>;

/** 実棚数（未入力は null のまま保存できる。確定するときにすべて入っている必要がある） */
export const countedQtyValue = z
  .number({ error: "実棚数は数値で入力してください" })
  .nullable()
  .refine((v) => v === null || (Number.isFinite(v) && v >= 0), "実棚数は0以上の数を入力してください")
  .refine((v) => v === null || v <= MAX_QTY, `実棚数は${MAX_QTY.toLocaleString("ja-JP")}以下で入力してください`)
  .refine((v) => v === null || Math.abs(v * 1000 - Math.round(v * 1000)) < 1e-6, "実棚数は小数第3位までで入力してください");

export const stocktakeCountsSchema = z.object({
  id: refId("棚卸"),
  counts: z.array(z.object({ lineId: refId("棚卸の明細"), countedQty: countedQtyValue })),
});

export type StocktakeCountsInput = z.output<typeof stocktakeCountsSchema>;
