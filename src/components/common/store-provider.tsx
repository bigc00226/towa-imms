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

  // 日付が変わったら「今日」を更新する（期限切れの判定・今日の予定などに使う）
  useEffect(() => {
    const timer = window.setInterval(() => useDbStore.getState().refreshToday(), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  // タブを閉じる・別のアプリに切り替えるときは、待たずに保存する
  useEffect(() => {
    const flush = () => useDbStore.getState().flush();
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  // 保存に失敗したら知らせる（容量超過など）
  useEffect(
    () =>
      useDbStore.subscribe((state, prev) => {
        if (state.saveState === "error" && prev.saveState !== "error" && state.saveError) {
          toast.error(state.saveError, { duration: 10000 });
        }
      }),
    [],
  );

  useEffect(() => {
    if (!notice) return;
    if (notice.kind === "reseeded") toast.warning(notice.message, { duration: 10000 });
    clearNotice();
  }, [notice, clearNotice]);

  return children;
}
