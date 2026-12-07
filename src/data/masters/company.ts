import type { CompanyProfile } from "@/types/database";

/**
 * 自社情報。
 * 電話番号は市内局番が「1」で始まる、割り当てのない番号にしている。
 * 登録番号はチェックデジットが合わない番号にしている（実在の事業者と重ならないようにするため）。
 * 振込先の金融機関名も実在しない名称にしている。
 */
export const COMPANY_PROFILE: CompanyProfile = {
  name: "株式会社東和精密工業",
  nameEn: "Towa Precision Industries Co., Ltd.",
  postalCode: "577-0065",
  address: "大阪府東大阪市高井田中2丁目4番18号",
  phone: "06-1745-2280",
  fax: "06-1745-2281",
  representative: "代表取締役 東 和彦",
  invoiceRegistrationNo: "T3120001093562",
  bankAccounts: [
    "近畿ものづくり銀行 東大阪支店 普通 1203458 カ）トウワセイミツコウギヨウ",
    "河内ものづくり信用金庫 高井田支店 当座 0412976 カ）トウワセイミツコウギヨウ",
  ],
};

/** 社員のメールアドレスのドメイン（DNS に登録がないことを確認済み） */
export const COMPANY_MAIL_DOMAIN = "towa-seimitsu-kogyo.co.jp";
