import { z } from "zod";
import { dateText, numberValue, optionalText, refId, requiredText } from "./common";
import { MAX_DOCUMENT_LINES } from "./sales";

/**
 * 出荷・売上の入力チェック。
 * 画面のフォームと業務処理（services/shipping.ts）で同じ定義を使う。
 * 受注残を超えないか、在庫が足りるか、日付の前後関係（受注日・出荷日）は業務処理で確かめる。
 */

const MAX_QTY = 9_999_999;

/** 出荷明細。出荷しない明細は 0 のままにする（1行以上は 0 より大きい数が必要） */
export const shipmentLineSchema = z.object({
  salesOrderLineId: refId("受注明細"),
  quantity: numberValue("出荷数量", { min: 0, max: MAX_QTY, decimals: 3 }),
});

export const shipmentSchema = z
  .object({
    salesOrderId: refId("受注"),
    plannedDate: dateText("出荷予定日"),
    deliveryPlace: optionalText("納品先", 100),
    carrier: optionalText("運送会社", 50),
    locationId: refId("出荷元"),
    lines: z.array(shipmentLineSchema).min(1, "出荷する明細がありません").max(MAX_DOCUMENT_LINES, `明細は${MAX_DOCUMENT_LINES}行までです`),
    note: optionalText("備考", 500),
  })
  .superRefine((v, ctx) => {
    if (v.lines.length > 0 && v.lines.every((l) => l.quantity === 0)) {
      ctx.addIssue({ code: "custom", path: ["lines", 0, "quantity"], message: "出荷数量を1行以上入力してください" });
    }
  });

export type ShipmentFormValues = z.input<typeof shipmentSchema>;
export type ShipmentInput = z.output<typeof shipmentSchema>;

/** 出荷登録（在庫から出庫する） */
export const shipSchema = z
  .object({
    id: refId("出荷"),
    shipDate: dateText("出荷日"),
    deliveryDate: dateText("納品日"),
  })
  .superRefine((v, ctx) => {
    if (v.shipDate && v.deliveryDate && v.deliveryDate < v.shipDate) {
      ctx.addIssue({ code: "custom", path: ["deliveryDate"], message: "納品日は出荷日以降にしてください" });
    }
  });

export type ShipFormValues = z.input<typeof shipSchema>;
export type ShipInput = z.output<typeof shipSchema>;

/** 売上確定（出荷1件につき1回） */
export const confirmSaleSchema = z.object({
  shipmentId: refId("出荷"),
  salesDate: dateText("売上日"),
});

export type ConfirmSaleFormValues = z.input<typeof confirmSaleSchema>;
export type ConfirmSaleInput = z.output<typeof confirmSaleSchema>;

/** 売上のまとめて確定。売上日は出荷日または納品日にそろえる */
export const confirmSalesSchema = z.object({
  shipmentIds: z.array(z.string().min(1)).min(1, "売上を確定する出荷を選んでください"),
  basis: z.enum(["ship", "delivery"], { error: "売上日の基準を選んでください" }),
});

export type ConfirmSalesInput = z.output<typeof confirmSalesSchema>;

export const cancelWithReasonSchema = z.object({
  id: refId("伝票"),
  reason: requiredText("取消理由", 200),
});

export type CancelWithReasonInput = z.output<typeof cancelWithReasonSchema>;
