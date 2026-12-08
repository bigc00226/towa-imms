"use client";

import { useCallback, useMemo } from "react";
import { useSearchParams } from "next/navigation";

/**
 * 一覧の絞り込み条件を URL のクエリに持たせる。
 * 他の画面から条件付きで開ける（例：/masters/employees?department=dep-05）、
 * 再読み込みや「戻る」でも条件が残る。初期値と同じ条件は URL から外す。
 *
 * この hook を使う画面は Suspense の内側（ClientView）に置くこと。
 */
export function useUrlFilters<K extends string>(defaults: Record<K, string>) {
  const searchParams = useSearchParams();

  const values = useMemo(() => {
    const v = {} as Record<K, string>;
    for (const key of Object.keys(defaults) as K[]) v[key] = searchParams.get(key) ?? defaults[key];
    return v;
    // defaults は画面ごとに固定の値を渡す前提
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  const write = useCallback(
    (next: Record<K, string>) => {
      // 同じ画面の別の条件（他の hook が持つキー）を消さないよう、今の URL から作る。
      // history.replaceState は Next.js のルーターと連動し、サーバーへの問い合わせなしで useSearchParams が更新される
      const params = new URLSearchParams(window.location.search);
      for (const key of Object.keys(defaults) as K[]) {
        if (next[key] === defaults[key] || next[key] === "") params.delete(key);
        else params.set(key, next[key]);
      }
      const qs = params.toString();
      window.history.replaceState(null, "", qs ? `${window.location.pathname}?${qs}` : window.location.pathname);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const set = useCallback((key: K, value: string) => write({ ...values, [key]: value }), [values, write]);
  const clear = useCallback(() => write({ ...defaults }), [write, defaults]);
  const filtered = (Object.keys(defaults) as K[]).some((k) => values[k] !== defaults[k]);

  return { values, set, clear, filtered };
}
