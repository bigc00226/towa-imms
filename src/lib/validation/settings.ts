import { z } from "zod";
import { numberValue, optionalText, phoneText, postalCodeText, requiredText, toHalfWidth } from "./common";

/**
 * システム設定（自社情報・税と端数処理・期首月）の入力チェック。
 * 画面のフォームと業務処理（services/settings.ts）で同じ定義を使う。
 */

/** 振込先の口座の数の上限（請求書に載せる行数） */
export const BANK_ACCOUNT_MAX = 3;

/** 振込先。画面では1行に1口座の文字列、業務処理では配列で受け取り、空行を除いた配列にそろえる */
const bankAccounts = z
  .union([z.string(), z.array(z.string())])
  .transform((v) => (typeof v === "string" ? v.split(/\r?\n/) : v).map((s) => s.trim()).filter(Boolean))
  .pipe(
    z
      .array(z.string().max(60, "振込先は1行60文字以内で入力してください"))
      .max(BANK_ACCOUNT_MAX, `振込先は${BANK_ACCOUNT_MAX}口座までにしてください`),
  );

/** 適格請求書発行事業者の登録番号（任意。T＋13桁。全角・小文字で入れても半角大文字にそろえる） */
const invoiceRegistrationNo = z
  .string()
  .transform((v) => toHalfWidth(v).trim().toUpperCase())
  .pipe(z.string().regex(/^$|^T\d{13}$/, "登録番号は T に続けて13桁の数字で入力してください"));

export const companySettingsSchema = z.object({
  company: z.object({
    name: requiredText("会社名", 100),
    nameEn: optionalText("英文社名", 100),
    postalCode: postalCodeText(),
    address: requiredText("住所", 200),
    phone: phoneText(),
    fax: phoneText("FAX番号"),
    representative: optionalText("代表者", 50),
    invoiceRegistrationNo,
    bankAccounts,
  }),
  taxRate: numberValue("消費税率", { min: 0, max: 100, decimals: 1 }),
  taxRounding: z.enum(["floor", "round", "ceil"], { error: "端数処理を選んでください" }),
  fiscalYearStartMonth: numberValue("期首月", { int: true, min: 1, max: 12 }),
});

export type CompanySettingsInput = z.input<typeof companySettingsSchema>;
export type CompanySettings = z.output<typeof companySettingsSchema>;
