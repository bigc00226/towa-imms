import { create } from "zustand";
import { createEmptyDatabase, createInitialData } from "@/data/initial-data";
import { toISODate } from "@/lib/dates";
import { getStorage, StorageError } from "@/lib/storage";
import { createContext, DomainError, runService, type Service } from "@/services/core";
import { expireQuotations } from "@/services/sales";
import type { ISODate } from "@/types/common";
import type { Database } from "@/types/database";

export type LoadStatus = "loading" | "ready" | "error";
/** 保存の状態。pending は変更があり、まだブラウザに書き込んでいない */
export type SaveState = "saved" | "pending" | "error";

/** 初期化・読み込みの結果として利用者に知らせること */
export interface LoadNotice {
  kind: "seeded" | "reseeded";
  message: string;
}

/** 業務処理の結果。失敗したときの field は原因になった入力項目（あれば） */
export type RunResult<R> = { ok: true; value: R } | { ok: false; error: string; field?: string };

interface DbState {
  status: LoadStatus;
  db: Database;
  error: string | null;
  notice: LoadNotice | null;
  saveState: SaveState;
  saveError: string | null;
  /** 最後にブラウザへ保存した日時 */
  lastSavedAt: string | null;
  /** 今日の日付（読み込み後に決まり、日付が変わると更新する）。読み込み前は空文字 */
  today: ISODate;
  refreshToday: () => void;
  /** ブラウザの保存データを読み込む。なければ初期データを作る。 */
  init: () => void;
  /** 別のタブで保存データが変わったときに読み直す */
  reload: () => void;
  /**
   * 業務処理を実行する。処理は全体が成功したときだけ反映される（途中で失敗すれば何も変わらない）。
   * 業務ルール違反は ok: false とメッセージを返す。保存は少し後にまとめて行う。
   */
  run: <I, R>(service: Service<I, R>, input: I) => RunResult<R>;
  /** まだ保存していない変更をすぐに保存する（タブを閉じる前など） */
  flush: () => void;
  /** データ全体を置き換えて保存する（バックアップからの復元など） */
  replace: (db: Database) => { ok: true } | { ok: false; error: string };
  /** 初期状態へ戻す */
  resetToInitial: () => { ok: true } | { ok: false; error: string };
  clearNotice: () => void;
}

/** 変更から保存までの待ち時間（続けて操作したときに保存をまとめる） */
const SAVE_DELAY_MS = 400;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function cancelScheduledSave(): void {
  if (saveTimer !== null) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
}

function scheduleSave(): void {
  cancelScheduledSave();
  saveTimer = setTimeout(() => {
    saveTimer = null;
    useDbStore.getState().flush();
  }, SAVE_DELAY_MS);
}

/** 保存日時を付けてブラウザに保存し、保存日時を返す */
function persist(db: Database): string {
  const savedAt = new Date().toISOString();
  getStorage().save({ ...db, meta: { ...db.meta, savedAt } });
  return savedAt;
}

function toMessage(error: unknown): string {
  if (error instanceof StorageError || error instanceof DomainError) return error.message;
  if (error instanceof Error) return error.message;
  return "不明なエラーが発生しました";
}

/** 読み込んだときに、有効期限が過ぎた見積を「期限切れ」にする */
function expireOnLoad(db: Database): { db: Database; changed: boolean } {
  const { db: next, result } = runService(db, expireQuotations, { today: toISODate(new Date()) }, createContext(db.settings.currentUserId));
  return result > 0 ? { db: next, changed: true } : { db, changed: false };
}

export const useDbStore = create<DbState>()((set, get) => ({
  status: "loading",
  db: createEmptyDatabase(),
  error: null,
  notice: null,
  saveState: "saved",
  saveError: null,
  lastSavedAt: null,
  today: "",

  refreshToday: () => {
    const today = toISODate(new Date());
    if (get().today !== today) set({ today });
  },

  init: () => {
    if (get().status === "ready") return;
    try {
      const storage = getStorage();
      const result = storage.load();
      if (result.kind === "ok") {
        const { db, changed } = expireOnLoad(result.db);
        set({ status: "ready", db, error: null, lastSavedAt: result.db.meta.savedAt, saveState: changed ? "pending" : "saved", today: toISODate(new Date()) });
        if (changed) scheduleSave();
        return;
      }
      if (result.kind === "incompatible") storage.backup(result.raw);
      const db = createInitialData(new Date());
      const savedAt = persist(db);
      set({
        status: "ready",
        db,
        error: null,
        today: toISODate(new Date()),
        lastSavedAt: savedAt,
        saveState: "saved",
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
    // このタブにまだ保存していない変更があるときは、上書きしないように読み直さない
    if (get().saveState === "pending") return;
    const result = getStorage().load();
    if (result.kind === "ok") set({ db: result.db, lastSavedAt: result.db.meta.savedAt, saveState: "saved", saveError: null });
  },

  run: (service, input) => {
    const current = get().db;
    try {
      const { db, result } = runService(current, service, input, createContext(current.settings.currentUserId));
      set({ db, saveState: "pending" });
      scheduleSave();
      return { ok: true, value: result };
    } catch (error) {
      if (error instanceof DomainError) return { ok: false, error: error.message, field: error.field };
      console.error(error);
      return { ok: false, error: "処理中にエラーが発生しました。入力内容を確かめて、もう一度実行してください" };
    }
  },

  flush: () => {
    cancelScheduledSave();
    if (get().saveState === "saved") return;
    try {
      const savedAt = persist(get().db);
      set({ saveState: "saved", saveError: null, lastSavedAt: savedAt });
    } catch (error) {
      set({ saveState: "error", saveError: toMessage(error) });
    }
  },

  replace: (db) => {
    cancelScheduledSave();
    try {
      const savedAt = persist(db);
      set({ db, saveState: "saved", saveError: null, lastSavedAt: savedAt });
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

/** 今日の日付（DataGate の内側で使う） */
export function useToday(): ISODate {
  return useDbStore((state) => state.today);
}

/** 業務処理を実行する関数 */
export function useRun(): DbState["run"] {
  return useDbStore((state) => state.run);
}
