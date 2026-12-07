"use client";

import { format } from "date-fns";
import { ja } from "date-fns/locale";
import { useEffect, useState } from "react";

/** 今日の日付。サーバーでは描画せず、ブラウザで表示してから1分ごとに更新する */
export function HeaderDate() {
  const [now, setNow] = useState<Date | null>(null);

  useEffect(() => {
    const tick = () => setNow(new Date());
    tick();
    const timer = window.setInterval(tick, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <span className="num hidden min-w-[9.5rem] px-2 text-right text-xs text-muted-foreground xl:inline-block">
      {now ? format(now, "yyyy年M月d日（E）", { locale: ja }) : ""}
    </span>
  );
}
