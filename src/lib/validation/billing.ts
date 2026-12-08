import { z } from "zod";
import { PAYMENT_METHODS } from "@/types/masters";
import { dateText, numberValue, optionalText, refId } from "./common";

/**
 * 請求（請求書の作成・請求締め）と入金（入金・消込）の入力チェック。
 * 画面のフォームと業務処理（services/billing.ts）で同じ定義を使う。
 * 売上が未請求か・請求残高を超えないかなど、データを見て決まることは業務処理で確かめる。
 */

const MAX_YEN = 9_999_999_999;

/** 請求日は締日以降 */
function issueAfterClosing(v: { closingDate: string; issueDate: string }, ctx: z.RefinementCtx) {
  if (v.closingDate && v.issueDate && v.issueDate < v.closingDate) {
    ctx.addIssue({ code: "custom", path: ["issueDate"], message: "請求日は締日以降にしてください" });
  }
}

/** 顧客を選んで作る請求書 */
export const invoiceSchema = z
  .object({
    customerId: refId("顧客"),
    closingDate: dateText("締日"),
    issueDate: dateText("請求日"),
    saleIds: z.array(z.string().min(1)).min(1, "請求する売上を1件以上選んでください").max(300, "1枚の請求書に載せられる売上は300件までです"),
    note: optionalText("備考", 500),
  })
  .superRefine(issueAfterClosing);

export type InvoiceFormValues = z.input<typeof invoiceSchema>;
export type InvoiceInput = z.output<typeof invoiceSchema>;

/** 請求締め：締日が同じ顧客の請求書をまとめて作る（customerIds を省略すると締日が一致する全顧客） */
export const closeBillingSchema = z
  .object({
    closingDate: dateText("締日"),
    issueDate: dateText("請求日"),
    customerIds: z.array(z.string().min(1)).min(1, "請求書を作る顧客を1社以上選んでください").optional(),
  })
  .superRefine(issueAfterClosing);

export type CloseBillingFormValues = z.input<typeof closeBillingSchema>;
export type CloseBillingInput = z.output<typeof closeBillingSchema>;

/** 消込額（空欄は 0 = その請求には消し込まない） */
const allocationAmount = z
  .number({ error: "消込額は数値で入力してください" })
  .nullable()
  .transform((v, ctx) => {
    const n = v ?? 0;
    if (!Number.isFinite(n) || !Number.isInteger(n)) {
      ctx.addIssue({ code: "custom", message: "消込額は円単位の整数で入力してください" });
      return z.NEVER;
    }
    if (n < 0) {
      ctx.addIssue({ code: "custom", message: "消込額は0以上で入力してください" });
      return z.NEVER;
    }
    return n;
  });

export const allocationsSchema = z.array(z.object({ invoiceId: refId("請求"), amount: allocationAmount })).max(200, "一度に消し込める請求は200件までです");

/**
 * 入金。振込手数料は先方が差し引いた額で、当社負担として請求の消込に含める（入金額＋手数料 まで消し込める）。
 * allocations を省略すると、支払期限の古い請求から自動で消し込む。
 */
export const paymentSchema = z.object({
  customerId: refId("顧客"),
  date: dateText("入金日"),
  amount: numberValue("入金額", { int: true, positive: true, max: MAX_YEN }),
  fee: numberValue("振込手数料", { int: true, min: 0, max: 100_000 }),
  method: z.enum(PAYMENT_METHODS, { error: "入金方法を選んでください" }),
  bankAccount: optionalText("入金口座", 100),
  allocations: allocationsSchema.optional(),
  note: optionalText("備考", 500),
});

export type PaymentFormValues = z.input<typeof paymentSchema>;
export type PaymentInput = z.output<typeof paymentSchema>;

export const updatePaymentSchema = paymentSchema.extend({ id: refId("入金") });
export type UpdatePaymentInput = z.output<typeof updatePaymentSchema>;

export const paymentAllocationsSchema = z.object({ paymentId: refId("入金"), allocations: allocationsSchema });
export type PaymentAllocationsFormValues = z.input<typeof paymentAllocationsSchema>;
export type PaymentAllocationsInput = z.output<typeof paymentAllocationsSchema>;
