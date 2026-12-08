import { format } from "date-fns";
import type { Database } from "@/types/database";
import { migrate } from "./migrations";

/**
 * 業務データのバックアップ（JSON ファイル）の作成と読み込み。
 * ファイルには、形式の名前・書き出した日時・版と、業務データ全体を入れる。
 */

export const BACKUP_FORMAT = "towa-imms-backup";

interface BackupFile {
  format: typeof BACKUP_FORMAT;
  exportedAt: string;
  schemaVersion: number;
  data: Database;
}

/** 配列で持つデータの名前（復元するファイルに、すべてそろっているかを確かめる） */
type ArrayKey = { [K in keyof Database]: Database[K] extends unknown[] ? K : never }[keyof Database];

const ARRAY_KEYS: Record<ArrayKey, true> = {
  departments: true,
  employees: true,
  customers: true,
  suppliers: true,
  products: true,
  materials: true,
  processes: true,
  units: true,
  locations: true,
  paymentTerms: true,
  quotations: true,
  salesOrders: true,
  purchaseOrders: true,
  receipts: true,
  productionOrders: true,
  workSessions: true,
  workRecords: true,
  inventoryTransactions: true,
  stocktakes: true,
  shipments: true,
  sales: true,
  invoices: true,
  payments: true,
  attendance: true,
  auditLogs: true,
};

export function createBackupText(db: Database, now: Date): string {
  const file: BackupFile = { format: BACKUP_FORMAT, exportedAt: now.toISOString(), schemaVersion: db.meta.schemaVersion, data: db };
  return JSON.stringify(file);
}

export function backupFileName(now: Date): string {
  return `業務データ_バックアップ_${format(now, "yyyyMMdd_HHmm")}.json`;
}

export type ParseBackupResult = { ok: true; db: Database; exportedAt: string | null } | { ok: false; reason: string };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** バックアップのファイルの中身を確かめ、業務データにする（古い版は今の版へ移行する） */
export function parseBackupText(text: string): ParseBackupResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, reason: "ファイルを読み取れませんでした。このシステムで書き出したバックアップ（.json）を選んでください" };
  }
  // 書き出したファイル（形式の名前つき）と、業務データそのものの両方を受け付ける
  const wrapped = isObject(raw) && raw.format === BACKUP_FORMAT;
  const body = wrapped ? (raw as Record<string, unknown>).data : raw;
  if (!isObject(body) || !isObject(body.meta)) {
    return { ok: false, reason: "このシステムのバックアップではありません" };
  }
  const migrated = migrate(body);
  if (!migrated.ok) return { ok: false, reason: migrated.reason };
  const db = migrated.db as unknown as Record<string, unknown>;

  const missing = (Object.keys(ARRAY_KEYS) as ArrayKey[]).filter((k) => !Array.isArray(db[k]));
  if (missing.length > 0) return { ok: false, reason: "バックアップの内容が欠けています（一部のデータがありません）" };
  const settings = db.settings;
  if (!isObject(settings) || !isObject(settings.company) || !Array.isArray(settings.companyHolidays) || !isObject(db.counters)) {
    return { ok: false, reason: "バックアップの内容が欠けています（設定がありません）" };
  }
  if (!Array.isArray((settings.company as Record<string, unknown>).bankAccounts)) {
    return { ok: false, reason: "バックアップの内容が欠けています（自社情報がありません）" };
  }
  const exportedAt = wrapped && typeof (raw as Record<string, unknown>).exportedAt === "string" ? ((raw as Record<string, unknown>).exportedAt as string) : null;
  return { ok: true, db: migrated.db, exportedAt };
}
