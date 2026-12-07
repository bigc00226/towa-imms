"use client";

import Link from "next/link";
import { CircleUserRound, Search, Settings } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useDb } from "@/stores/db-store";
import { useUiStore } from "@/stores/ui-store";

/** 操作ユーザーの表示と切り替え（社員マスタは PHASE 2 で追加） */
export function UserMenu() {
  const companyName = useDb((db) => db.settings.company.name);
  const setSearchOpen = useUiStore((s) => s.setSearchOpen);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="gap-2 px-2" aria-label="操作ユーザー">
          <CircleUserRound className="size-5 text-primary" />
          <span className="hidden max-w-28 truncate text-[13px] md:inline">操作ユーザー</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel className="font-normal">
          <p className="text-xs text-muted-foreground">{companyName}</p>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => setSearchOpen(true)}>
          <Search />
          全体検索
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link href="/settings">
            <Settings />
            システム設定
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
