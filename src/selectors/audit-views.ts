import { toISODate } from "@/lib/dates";
import type { ISODate } from "@/types/common";
import type { Database } from "@/types/database";
import type { AuditLog } from "@/types/transactions";
import { ENTITY_LABEL, entityHref } from "./entity-links";
import { memoByDb } from "./memo";

export interface AuditRow {
  log: AuditLog;
  /** 操作した日（端末の時刻での日付） */
  date: ISODate;
  userName: string;
  typeLabel: string;
  /** 対象のデータを開く画面（削除済みなら null） */
  href: string | null;
}

/** 操作者のない操作（読み込み時の自動処理など） */
export const SYSTEM_USER = "system";

/** 操作ログの一覧（新しい順） */
export const auditRows = memoByDb((db: Database): AuditRow[] => {
  const names = new Map(db.employees.map((e) => [e.id, e.name]));
  const rows: AuditRow[] = [];
  for (let i = db.auditLogs.length - 1; i >= 0; i--) {
    const log = db.auditLogs[i]!;
    rows.push({
      log,
      date: toISODate(new Date(log.at)),
      userName: log.userId ? (names.get(log.userId) ?? "（削除された社員）") : "システム",
      typeLabel: ENTITY_LABEL[log.entityType] ?? log.entityType,
      href: entityHref(db, log.entityType, log.entityId),
    });
  }
  // 記録した順と日時の順が違うことがある（初期データは業務ごとにまとめて作るため）。日時の新しい順にそろえる
  return rows.sort((a, b) => (a.log.at < b.log.at ? 1 : a.log.at > b.log.at ? -1 : 0));
});
