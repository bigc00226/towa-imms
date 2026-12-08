import { z } from "zod";
import { dateText, numberValue, optionalRefId, optionalText, refId } from "./common";
import { MAX_DOCUMENT_LINES } from "./sales";

/**
 * 発注・入荷の入力チェック。
 * 画面のフォームと業務処理（services/purchasing.ts）で同じ定義を使う。
 * 仕入先・材料が有効かどうか、単位の小数、入荷済み数との関係などは業務処理で確かめる。
 */

const MAX_QTY = 9_999_999;

export const purchaseOrderLineSchema = z.object({
  id: z.string().optional(),
  materialId: refId("材料"),
  quantity: numberValue("発注数量", { positive: true, max: MAX_QTY, decimals: 3 }),
  unitPrice: numberValue("発注単価", { min: 0, max: 99_999_999, decimals: 2 }),
  dueDate: dateText("納入予定日"),
  note: optionalText("摘要", 100),
});

export const purchaseOrderSchema = z
  .object({
    supplierId: refId("仕入先"),
    orderDate: dateText("発注日"),
    deliveryLocationId: refId("納入場所"),
    buyerId: optionalRefId(),
    productionOrderId: optionalRefId(),
    lines: z.array(purchaseOrderLineSchema).min(1, "明細を1行以上入力してください").max(MAX_DOCUMENT_LINES, `明細は${MAX_DOCUMENT_LINES}行までです`),
    note: optionalText("備考", 500),
  })
  .superRefine((v, ctx) => {
    v.lines.forEach((l, i) => {
      if (l.dueDate < v.orderDate) ctx.addIssue({ code: "custom", path: ["lines", i, "dueDate"], message: "納入予定日は発注日以降にしてください" });
    });
  });

export type PurchaseOrderFormValues = z.input<typeof purchaseOrderSchema>;
export type PurchaseOrderInput = z.output<typeof purchaseOrderSchema>;
export type PurchaseOrderLineInput = z.output<typeof purchaseOrderLineSchema>;

/** 入荷登録（1明細ずつ。分納は何回かに分けて登録する） */
export const receiptSchema = z.object({
  purchaseOrderId: refId("発注"),
  lineId: refId("発注明細"),
  date: dateText("入荷日"),
  quantity: numberValue("入荷数量", { positive: true, max: MAX_QTY, decimals: 3 }),
  locationId: refId("入荷場所"),
  note: optionalText("備考", 200),
});

export type ReceiptFormValues = z.input<typeof receiptSchema>;
export type ReceiveInput = z.output<typeof receiptSchema>;
