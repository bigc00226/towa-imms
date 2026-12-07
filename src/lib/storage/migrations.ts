import { SCHEMA_VERSION, type Database } from "@/types/database";

/**
 * 保存データの版の移行。
 * 版を上げたときは MIGRATIONS に「旧版 → 次の版」の変換を追加する。
 * 例：MIGRATIONS[1] = (db) => ({ ...db, newCollection: [], meta: { ...db.meta, schemaVersion: 2 } })
 */
type Migration = (db: Record<string, unknown>) => Record<string, unknown>;

const MIGRATIONS: Record<number, Migration> = {};

export type MigrateResult = { ok: true; db: Database } | { ok: false; reason: string };

function readVersion(raw: unknown): number | null {
  if (typeof raw !== "object" || raw === null) return null;
  const meta = (raw as { meta?: { schemaVersion?: unknown } }).meta;
  return typeof meta?.schemaVersion === "number" ? meta.schemaVersion : null;
}

export function migrate(raw: unknown): MigrateResult {
  let version = readVersion(raw);
  if (version === null) return { ok: false, reason: "保存データの形式が正しくありません" };
  if (version > SCHEMA_VERSION) {
    return { ok: false, reason: "より新しい版のシステムで保存されたデータです" };
  }

  let current = raw as Record<string, unknown>;
  while (version < SCHEMA_VERSION) {
    const step = MIGRATIONS[version];
    if (!step) return { ok: false, reason: `版 ${version} からの移行処理がありません` };
    current = step(current);
    version += 1;
  }
  return { ok: true, db: current as unknown as Database };
}
