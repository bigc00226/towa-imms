import type { Database } from "@/types/database";

/**
 * 業務データ全体から求める集計を、データが変わるまで使い回す。
 * 業務データは変更のたびに新しいオブジェクトになる（immer）ので、データそのものを鍵にできる。
 * 画面の selector は同じ入力に同じ参照を返す必要があるため、集計を返す selector はこれで包む。
 */
export function memoByDb<A extends unknown[], R>(fn: (db: Database, ...args: A) => R): (db: Database, ...args: A) => R {
  const cache = new WeakMap<Database, Map<string, R>>();
  return (db, ...args) => {
    const key = args.length === 0 ? "" : JSON.stringify(args);
    let byArgs = cache.get(db);
    if (!byArgs) {
      byArgs = new Map();
      cache.set(db, byArgs);
    }
    if (byArgs.has(key)) return byArgs.get(key)!;
    const result = fn(db, ...args);
    byArgs.set(key, result);
    return result;
  };
}
