"use client";

import { useEffect } from "react";
import { toast } from "sonner";
import { getStorage } from "@/lib/storage";
import { useDbStore } from "@/stores/db-store";

/**
 * ブラウザの保存データを読み込む。
 * 読み込みは useEffect の中だけで行うため、サーバーで描画した HTML と
 * ブラウザでの最初の描画は同じ（読み込み中の表示）になり、Hydration の不一致は起きない。
 */
export function StoreProvider({ children }: { children: React.ReactNode }) {
  const init = useDbStore((s) => s.init);
  const reload = useDbStore((s) => s.reload);
  const notice = useDbStore((s) => s.notice);
  const clearNotice = useDbStore((s) => s.clearNotice);

  useEffect(() => {
    init();
    return getStorage().subscribe(reload);
  }, [init, reload]);

  useEffect(() => {
    if (!notice) return;
    if (notice.kind === "reseeded") toast.warning(notice.message, { duration: 10000 });
    clearNotice();
  }, [notice, clearNotice]);

  return children;
}
