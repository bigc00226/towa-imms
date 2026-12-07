import type { Database } from "@/types/database";

/**
 * 業務データの保存先を差し替えるためのインターフェース。
 * 現在は localStorage。将来 Supabase / PostgreSQL などに移すときは、
 * このインターフェースを満たす実装を作って lib/storage/index.ts で切り替える。
 */
export type LoadResult =
  | { kind: "empty" }
  | { kind: "ok"; db: Database }
  | { kind: "incompatible"; raw: unknown; reason: string };

export interface StorageAdapter {
  load(): LoadResult;
  /** 保存に失敗したとき（容量超過など）は StorageError を投げる */
  save(db: Database): void;
  clear(): void;
  /** 保存しているデータの大きさ（バイト） */
  size(): number;
  /** 別のタブなどで保存データが変わったときに呼ぶ。戻り値で購読を解除する */
  subscribe(listener: () => void): () => void;
}

export class StorageError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "StorageError";
  }
}
