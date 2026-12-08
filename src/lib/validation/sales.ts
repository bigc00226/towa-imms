import { z } from "zod";
import { dateText, numberValue, optionalRefId, optionalText, refId, requiredText } from "./common";

/**
 * 見積・受注の入力チェック。
 * 画面のフォームと業務処理（services/sales.ts）で同じ定義を使う。
 * 顧客・製品の有無や有効かどうか、単位の小数、出荷済み数との関係などは業務処理で確かめる。
 */

/** 明細の行数の上限 */
export const MAX_DOCUMENT_LINES = 30;
const MAX_QTY = 9_999_999;
const MAX_PRICE = 99_999_999;

const lineId = z.string().optional();
const quantity = (label: string) => numberValue(label, { positive: true, max: MAX_QTY, decimals: 3 });
const price = (label: string) => numberValue(label, { min: 0, max: MAX_PRICE, decimals: 2 });

/* ───────── 見積 ───────── */

export const quotationLineSchema = z.object({
  id: lineId,
  productId: refId("製品"),
  itemName: optionalText("品名・仕様", 100),
  quantity: quantity("数量"),
  unitPrice: price("単価"),
  unitCost: price("原価"),
  note: optionalText("摘要", 100),
});

export const quotationSchema = z
  .object({
    customerId: refId("顧客"),
    subject: requiredText("件名", 100),
    salesRepId: optionalRefId(),
    issueDate: dateText("見積日"),
    validUntil: dateText("有効期限"),
    deliveryTerms: optionalText("納期条件", 100),
    deliveryPlace: optionalText("受渡場所", 100),
    paymentTerms: optionalText("支払条件", 100),
    lines: z.array(quotationLineSchema).min(1, "明細を1行以上入力してください").max(MAX_DOCUMENT_LINES, `明細は${MAX_DOCUMENT_LINES}行までです`),
    note: optionalText("備考", 500),
  })
  .superRefine((v, ctx) => {
    if (v.validUntil < v.issueDate) ctx.addIssue({ code: "custom", path: ["validUntil"], message: "有効期限は見積日以降の日付にしてください" });
  });

export type QuotationFormValues = z.input<typeof quotationSchema>;
export type QuotationInput = z.output<typeof quotationSchema>;
export type QuotationLineInput = z.output<typeof quotationLineSchema>;

/* ───────── 受注 ───────── */

export const salesOrderLineSchema = z.object({
  id: lineId,
  productId: refId("製品"),
  itemName: optionalText("品名・仕様", 100),
  quantity: quantity("受注数量"),
  unitPrice: price("受注単価"),
  unitCost: price("原価"),
  requestedDate: dateText("希望納期"),
  confirmedDate: dateText("確定納期"),
  note: optionalText("摘要", 100),
});

/** 明細の納期が受注日より前でないこと */
function checkLineDates(v: { orderDate: string; lines: { requestedDate: string; confirmedDate: string }[] }, ctx: z.RefinementCtx) {
  v.lines.forEach((l, i) => {
    if (l.requestedDate < v.orderDate) ctx.addIssue({ code: "custom", path: ["lines", i, "requestedDate"], message: "希望納期は受注日以降にしてください" });
    if (l.confirmedDate < v.orderDate) ctx.addIssue({ code: "custom", path: ["lines", i, "confirmedDate"], message: "確定納期は受注日以降にしてください" });
  });
}

export const salesOrderSchema = z
  .object({
    customerId: refId("顧客"),
    customerPoNumber: optionalText("客先注文番号", 40),
    orderDate: dateText("受注日"),
    salesRepId: optionalRefId(),
    productionManagerId: optionalRefId(),
    deliveryPlace: optionalText("納入先", 100),
    lines: z.array(salesOrderLineSchema).min(1, "明細を1行以上入力してください").max(MAX_DOCUMENT_LINES, `明細は${MAX_DOCUMENT_LINES}行までです`),
    note: optionalText("備考", 500),
  })
  .superRefine(checkLineDates);

export type SalesOrderFormValues = z.input<typeof salesOrderSchema>;
export type SalesOrderInput = z.output<typeof salesOrderSchema>;
export type SalesOrderLineInput = z.output<typeof salesOrderLineSchema>;

/** 見積から受注への変換（明細は見積から引き継ぎ、納期だけを入れる） */
export const convertQuotationSchema = z
  .object({
    quotationId: refId("見積"),
    orderDate: dateText("受注日"),
    customerPoNumber: optionalText("客先注文番号", 40),
    productionManagerId: optionalRefId(),
    deliveryPlace: optionalText("納入先", 100),
    lines: z.array(
      z.object({
        quotationLineId: refId("見積明細"),
        requestedDate: dateText("希望納期"),
        confirmedDate: dateText("確定納期"),
      }),
    ),
    note: optionalText("備考", 500),
  })
  .superRefine(checkLineDates);

export type ConvertQuotationFormValues = z.input<typeof convertQuotationSchema>;
export type ConvertQuotationInput = z.output<typeof convertQuotationSchema>;

/** 在庫の引当・引当解除 */
export const allocationSchema = z.object({
  quantity: numberValue("数量", { positive: true, max: MAX_QTY, decimals: 3 }),
});

export type AllocationFormValues = z.input<typeof allocationSchema>;
