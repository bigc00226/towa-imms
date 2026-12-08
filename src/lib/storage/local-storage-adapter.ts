import type { Database } from "@/types/database";
import { StorageError, type LoadResult, type StorageAdapter } from "./adapter";
import { decodeStored, encodeStored } from "./codec";
import { migrate } from "./migrations";

const DATA_KEY = "towa-imms:db";
const BACKUP_KEY = "towa-imms:db:backup";

function isQuotaError(error: unknown): boolean {
  return (
    error instanceof DOMException &&
    (error.name === "QuotaExceededError" || error.name === "NS_ERROR_DOM_QUOTA_REACHED")
  );
}

export class LocalStorageAdapter implements StorageAdapter {
  load(): LoadResult {
    const text = window.localStorage.getItem(DATA_KEY);
    if (text === null) return { kind: "empty" };

    let raw: unknown;
    try {
      raw = decodeStored(text);
    } catch {
      return { kind: "incompatible", raw: text, reason: "保存データを読み取れませんでした" };
    }

    const migrated = migrate(raw);
    if (!migrated.ok) return { kind: "incompatible", raw, reason: migrated.reason };
    return { kind: "ok", db: migrated.db };
  }

  save(db: Database): void {
    try {
      window.localStorage.setItem(DATA_KEY, encodeStored(db));
    } catch (error) {
      if (isQuotaError(error)) {
        throw new StorageError(
          "ブラウザの保存容量の上限に達したため保存できませんでした。不要なデータを削除するか、バックアップを取ってから初期化してください。",
          { cause: error },
        );
      }
      throw new StorageError("データを保存できませんでした。", { cause: error });
    }
  }

  /** 読めなかった保存データを、初期化する前に退避しておく */
  backup(raw: unknown): void {
    try {
      const text = typeof raw === "string" ? raw : JSON.stringify(raw);
      window.localStorage.setItem(BACKUP_KEY, text);
    } catch {
      // 退避できなくても初期化は続ける
    }
  }

  /** 退避した保存データ（なければ null） */
  readBackup(): string | null {
    return window.localStorage.getItem(BACKUP_KEY);
  }

  clearBackup(): void {
    window.localStorage.removeItem(BACKUP_KEY);
  }

  clear(): void {
    window.localStorage.removeItem(DATA_KEY);
  }

  size(): number {
    const text = window.localStorage.getItem(DATA_KEY);
    // 圧縮して保存している。localStorage は UTF-16 で保持するブラウザが多いため 2 倍で見積もる
    return text ? text.length * 2 : 0;
  }

  subscribe(listener: () => void): () => void {
    const onStorage = (event: StorageEvent) => {
      if (event.key === DATA_KEY) listener();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }
}
