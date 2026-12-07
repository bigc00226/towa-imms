"use client";

import { useState } from "react";
import Link from "next/link";
import { Bell, CheckCircle2 } from "lucide-react";
import { NoticeIcon } from "@/components/common/notice-list";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { businessNotices } from "@/selectors/notifications";
import { useDbStore } from "@/stores/db-store";

const EMPTY: never[] = [];

/** 対応が必要な業務の通知。業務データから判定し、対応すれば消える */
export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const notices = useDbStore((s) => (s.status === "ready" && s.today ? businessNotices(s.db, s.today) : EMPTY));
  const actionable = notices.filter((n) => n.severity !== "info");
  const critical = notices.some((n) => n.severity === "critical");
  const count = actionable.length;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="relative" aria-label={`業務通知 ${count}件`}>
          <Bell className="size-4" />
          {count > 0 && (
            <span
              className={cn(
                "num absolute -top-0.5 -right-0.5 flex min-w-4 items-center justify-center rounded-full px-1 text-[10px] leading-4 font-semibold",
                critical ? "bg-destructive text-white" : "bg-amber-400 text-slate-900",
              )}
            >
              {count > 99 ? "99+" : count}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[22rem] max-w-[calc(100vw-1rem)] p-0">
        <div className="flex items-center justify-between border-b px-3 py-2">
          <p className="text-sm font-semibold">対応が必要な業務</p>
          <span className="num text-xs text-muted-foreground">{notices.length}件</span>
        </div>
        {notices.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-3 py-8 text-sm text-muted-foreground">
            <CheckCircle2 className="size-6 text-emerald-600" />
            対応が必要な業務はありません
          </div>
        ) : (
          // 高さを決めた上で中だけをスクロールさせる（ScrollArea は max-h だけでは中身が伸びてはみ出す）
          <div className="max-h-[min(26rem,calc(100vh-9rem))] overflow-y-auto overscroll-contain">
            <ul className="divide-y">
              {notices.map((n) => (
                <li key={n.id}>
                  <Link href={n.href} onClick={() => setOpen(false)} className="flex gap-2.5 px-3 py-2.5 hover:bg-accent/60 focus-visible:bg-accent/60 focus-visible:outline-none">
                    <NoticeIcon severity={n.severity} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-medium">{n.title}</span>
                      <span className="mt-0.5 line-clamp-2 block text-xs text-muted-foreground">{n.detail}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="border-t px-3 py-2 text-right">
          <Link href="/dashboard#notices" onClick={() => setOpen(false)} className="text-xs text-primary hover:underline">
            ダッシュボードで確認
          </Link>
        </div>
      </PopoverContent>
    </Popover>
  );
}
