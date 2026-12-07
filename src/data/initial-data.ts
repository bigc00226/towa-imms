import { format } from "date-fns";
import { SCHEMA_VERSION, type Database } from "@/types/database";

/**
 * 初期データを作る。
 * 日付は baseDate（初回起動日、または「初期状態へ戻す」を実行した日）を基準にする。
 * PHASE 2 でマスタと業務シミュレーションによる取引データを追加する。
 */
export function createInitialData(baseDate: Date): Database {
  return {
    meta: {
      schemaVersion: SCHEMA_VERSION,
      createdAt: baseDate.toISOString(),
      seedBaseDate: format(baseDate, "yyyy-MM-dd"),
      savedAt: null,
    },
    settings: {
      company: {
        name: "株式会社東和精密工業",
        nameEn: "Towa Precision Industries Co., Ltd.",
        postalCode: "577-0065",
        address: "大阪府東大阪市高井田中2丁目4番18号",
        phone: "06-1745-2280",
        fax: "06-1745-2281",
        representative: "代表取締役 東 和彦",
        invoiceRegistrationNo: "T3120001093562",
        bankAccounts: [],
      },
      taxRate: 10,
      taxRounding: "floor",
      fiscalYearStartMonth: 4,
      currentUserId: null,
    },
  };
}

/** 読み込み前に画面へ渡す空のデータ（表示はされない） */
export function createEmptyDatabase(): Database {
  return createInitialData(new Date(0));
}
