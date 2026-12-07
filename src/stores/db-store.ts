import { create } from "zustand";
import { createEmptyDatabase, createInitialData } from "@/data/initial-data";
import { getStorage, StorageError } from "@/lib/storage";
import type { Database } from "@/types/database";

export type LoadStatus = "loading" | "ready" | "error";

/** 初期化・読み込みの結果として利用者に知らせること */
export interface LoadNotice {
  kind: "seeded" | "reseeded";
  message: string;
}

interface DbState {
  status: LoadStatus;
  db: Database;
  error: string | null;
  notice: LoadNotice | null;
  /** ブラウザの保存データを読み込む。なければ初期データを作る。 */
  init: () => void;
  /** 別のタブで保存データが変わったときに読み直す */
  reload: () => void;
  /** データ全体を置き換えて保存する（バックアップからの復元など） */
  replace: (db: Database) => { ok: true } | { ok: false; error: string };
  /** 初期状態へ戻す */
  resetToInitial: () => { ok: true } | { ok: false; error: string };
  clearNotice: () => void;
}

function persist(db: Database): Database {
  const stamped: Database = { ...db, meta: { ...db.meta, savedAt: new Date().toISOString() } };
  getStorage().save(stamped);
  return stamped;
}

function toMessage(error: unknown): string {
  if (error instanceof StorageError) return error.message;
  if (error instanceof Error) return error.message;
  return "不明なエラーが発生しました";
}

export const useDbStore = create<DbState>()((set, get) => ({
  status: "loading",
  db: createEmptyDatabase(),
  error: null,
  notice: null,

  init: () => {
    if (get().status === "ready") return;
    try {
      const storage = getStorage();
      const result = storage.load();
      if (result.kind === "ok") {
        set({ status: "ready", db: result.db, error: null });
        return;
      }
      if (result.kind === "incompatible") storage.backup(result.raw);
      const db = persist(createInitialData(new Date()));
      set({
        status: "ready",
        db,
        error: null,
        notice:
          result.kind === "empty"
            ? { kind: "seeded", message: "業務データを準備しました" }
            : {
                kind: "reseeded",
                message: `${result.reason}。以前のデータを退避し、初期データで開始しました。`,
              },
      });
    } catch (error) {
      set({ status: "error", error: toMessage(error) });
    }
  },

  reload: () => {
    const result = getStorage().load();
    if (result.kind === "ok") set({ db: result.db });
  },

  replace: (db) => {
    try {
      set({ db: persist(db) });
      return { ok: true };
    } catch (error) {
      return { ok: false, error: toMessage(error) };
    }
  },

  resetToInitial: () => get().replace(createInitialData(new Date())),

  clearNotice: () => set({ notice: null }),
}));

/** 業務データの一部を読む。selector は同じ入力に同じ参照を返すこと。 */
export function useDb<T>(selector: (db: Database) => T): T {
  return useDbStore((state) => selector(state.db));
}
