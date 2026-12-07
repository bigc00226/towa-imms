"use client";

import { Bell, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

/** 対応が必要な業務通知（PHASE 2 で業務データから判定する） */
export function NotificationBell() {
  const count = 0;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="relative" aria-label={`業務通知 ${count}件`}>
          <Bell className="size-4" />
          {count > 0 && (
            <span className="num absolute -top-0.5 -right-0.5 flex min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] leading-4 font-semibold text-white">
              {count > 99 ? "99+" : count}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0">
        <div className="border-b px-3 py-2 text-sm font-semibold">対応が必要な業務</div>
        <div className="flex flex-col items-center gap-2 px-3 py-8 text-sm text-muted-foreground">
          <CheckCircle2 className="size-6 text-emerald-600" />
          対応が必要な業務はありません
        </div>
      </PopoverContent>
    </Popover>
  );
}
