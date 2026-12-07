import { LocalStorageAdapter } from "./local-storage-adapter";

export type { LoadResult, StorageAdapter } from "./adapter";
export { StorageError } from "./adapter";

let adapter: LocalStorageAdapter | null = null;

/** 保存先のアダプタ。ブラウザでのみ呼ぶこと。 */
export function getStorage(): LocalStorageAdapter {
  if (typeof window === "undefined") {
    throw new Error("getStorage() はブラウザでのみ呼び出せます");
  }
  adapter ??= new LocalStorageAdapter();
  return adapter;
}
