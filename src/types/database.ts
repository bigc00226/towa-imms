/**
 * ブラウザに保存する業務データ全体の型。
 * 1つのスナップショットとして読み書きし、業務処理（services/）はこの型を更新する。
 * PHASE 2 で各業務のコレクションを追加する。
 */

/** 保存データの版。構造を変えたら上げ、lib/storage/migrations.ts に移行処理を足す。 */
export const SCHEMA_VERSION = 1;

export interface CompanyProfile {
  name: string;
  nameEn: string;
  postalCode: string;
  address: string;
  phone: string;
  fax: string;
  representative: string;
  /** 適格請求書発行事業者の登録番号（T＋13桁） */
  invoiceRegistrationNo: string;
  bankAccounts: string[];
}

export type RoundingMode = "floor" | "round" | "ceil";

export interface Settings {
  company: CompanyProfile;
  /** 消費税率（%） */
  taxRate: number;
  /** 消費税の端数処理 */
  taxRounding: RoundingMode;
  /** 期首月（1〜12） */
  fiscalYearStartMonth: number;
  /** 操作中のユーザー（社員ID） */
  currentUserId: string | null;
}

export interface DatabaseMeta {
  schemaVersion: number;
  /** 初期データを作った日時（ISO 8601） */
  createdAt: string;
  /** 初期データの日付の基準日（YYYY-MM-DD） */
  seedBaseDate: string;
  /** 最後に保存した日時（ISO 8601） */
  savedAt: string | null;
}

export interface Database {
  meta: DatabaseMeta;
  settings: Settings;
}
