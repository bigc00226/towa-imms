import { z } from "zod";
import { isValidTime } from "@/lib/calculations/time";

/**
 * 入力チェックの部品。画面のフォーム（React Hook Form）と業務処理（services/）の両方で同じ定義を使う。
 * メッセージはそのまま画面に出すので、項目名を含めて何を直せばよいかが分かる文にする。
 */

/** 全角英数字・全角記号を半角にそろえる（日本語はそのまま） */
export function toHalfWidth(value: string): string {
  return value.normalize("NFKC");
}

/** ひらがな・半角カナを全角カタカナにそろえる */
export function toKatakana(value: string): string {
  return value.normalize("NFKC").replace(/[ぁ-ゖ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 0x60));
}

/** 必須の文字列 */
export function requiredText(label: string, max = 100) {
  return z
    .string({ error: `${label}を入力してください` })
    .trim()
    .min(1, `${label}を入力してください`)
    .max(max, `${label}は${max}文字以内で入力してください`);
}

/** 任意の文字列（未入力は空文字） */
export function optionalText(label: string, max = 200) {
  return z
    .string()
    .trim()
    .max(max, `${label}は${max}文字以内で入力してください`);
}

/** コード（半角英数字・ハイフン・アンダースコア。全角や小文字で入れても半角大文字にそろえる） */
export function codeText(label: string, max = 20) {
  return z
    .string({ error: `${label}を入力してください` })
    .transform((v) => toHalfWidth(v).trim().toUpperCase())
    .pipe(
      z
        .string()
        .min(1, `${label}を入力してください`)
        .max(max, `${label}は${max}文字以内で入力してください`)
        .regex(/^[A-Z0-9][A-Z0-9_-]*$/, `${label}は半角英数字とハイフンで入力してください`),
    );
}

/** フリガナ（ひらがなで入れてもカタカナにそろえる） */
export function kanaText(label = "フリガナ", max = 100) {
  return z
    .string({ error: `${label}を入力してください` })
    .transform((v) => toKatakana(v).trim())
    .pipe(
      z
        .string()
        .min(1, `${label}を入力してください`)
        .max(max, `${label}は${max}文字以内で入力してください`)
        .regex(/^[ァ-ヶー・\s]+$/, `${label}はカタカナで入力してください`),
    );
}

/** メールアドレス（任意） */
export function emailText(label = "メールアドレス") {
  return z
    .string()
    .transform((v) => toHalfWidth(v).trim())
    .pipe(z.string().max(254, `${label}が長すぎます`).regex(/^$|^[^\s@]+@[^\s@]+\.[^\s@]+$/, `${label}は name@example.co.jp の形式で入力してください`));
}

/** 電話・FAX番号（任意。半角数字とハイフン、0から始まる10〜11桁） */
export function phoneText(label = "電話番号") {
  return z
    .string()
    .transform((v) => toHalfWidth(v).trim().replace(/[ー－‐−]/g, "-"))
    .pipe(
      z.string().refine((v) => v === "" || (/^0[0-9-]+$/.test(v) && /^\d{10,11}$/.test(v.replace(/-/g, ""))), `${label}は 06-1234-5678 の形式で入力してください`),
    );
}

/** 郵便番号（任意。7桁の数字はハイフンを補う） */
export function postalCodeText(label = "郵便番号") {
  return z
    .string()
    .transform((v) => {
      const s = toHalfWidth(v).trim().replace(/[ー－‐−]/g, "-");
      return /^\d{7}$/.test(s) ? `${s.slice(0, 3)}-${s.slice(3)}` : s;
    })
    .pipe(z.string().regex(/^$|^\d{3}-\d{4}$/, `${label}は 577-0066 の形式で入力してください`));
}

/** 日付（YYYY-MM-DD） */
export function dateText(label: string) {
  return z
    .string({ error: `${label}を入力してください` })
    .min(1, `${label}を入力してください`)
    .refine((v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(new Date(`${v}T00:00:00`).getTime()), `${label}は正しい日付で入力してください`);
}

/** 時刻（HH:mm） */
export function timeText(label: string) {
  return z
    .string({ error: `${label}を入力してください` })
    .min(1, `${label}を入力してください`)
    .refine(isValidTime, `${label}は 08:30 の形式で入力してください`);
}

/** 選択必須の参照（ID） */
export function refId(label: string) {
  return z.string({ error: `${label}を選んでください` }).min(1, `${label}を選んでください`);
}

/** 任意の参照（ID または null） */
export function optionalRefId() {
  return z
    .string()
    .nullable()
    .transform((v) => (v ? v : null));
}

export interface NumberRule {
  min?: number;
  max?: number;
  /** 0 を許さない（0より大きい） */
  positive?: boolean;
  int?: boolean;
  /** 小数の桁数の上限 */
  decimals?: number;
}

/**
 * 数値。入力欄は未入力のとき null を渡すので、ここで「入力してください」にする。
 * 入力の型は number | null、チェック後の型は number。
 */
export function numberValue(label: string, rule: NumberRule = {}) {
  return z
    .number({ error: `${label}は数値で入力してください` })
    .nullable()
    .transform((v, ctx) => {
      const fail = (message: string) => {
        ctx.addIssue({ code: "custom", message });
        return z.NEVER;
      };
      if (v === null) return fail(`${label}を入力してください`);
      if (!Number.isFinite(v)) return fail(`${label}は数値で入力してください`);
      if (rule.int && !Number.isInteger(v)) return fail(`${label}は整数で入力してください`);
      if (rule.decimals !== undefined && !rule.int) {
        const scaled = v * 10 ** rule.decimals;
        if (Math.abs(scaled - Math.round(scaled)) > 1e-6) return fail(`${label}は小数第${rule.decimals}位までで入力してください`);
      }
      if (rule.positive && v <= 0) return fail(`${label}は0より大きい数を入力してください`);
      if (rule.min !== undefined && v < rule.min) return fail(`${label}は${rule.min.toLocaleString("ja-JP")}以上で入力してください`);
      if (rule.max !== undefined && v > rule.max) return fail(`${label}は${rule.max.toLocaleString("ja-JP")}以下で入力してください`);
      return v;
    });
}

/** 入力チェックの最初のエラー（業務処理でのチェック用） */
export interface FirstIssue {
  message: string;
  path: string;
}

export function firstIssue(error: z.ZodError): FirstIssue {
  const issue = error.issues[0];
  return { message: issue?.message ?? "入力内容に誤りがあります", path: (issue?.path ?? []).map(String).join(".") };
}

/** 伝票の取消（理由は必須）。出荷・売上・請求などで共通 */
export const cancelWithReasonSchema = z.object({
  id: refId("伝票"),
  reason: requiredText("取消理由", 200),
});

export type CancelWithReasonInput = z.output<typeof cancelWithReasonSchema>;
