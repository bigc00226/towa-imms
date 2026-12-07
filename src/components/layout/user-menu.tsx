"use client";

import { useMemo } from "react";
import Link from "next/link";
import { Check, CircleUserRound, Search, Settings, Users } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { setCurrentUser } from "@/services/settings";
import { useDbStore, useRun } from "@/stores/db-store";
import { useUiStore } from "@/stores/ui-store";

/**
 * 操作ユーザーの表示と切り替え。
 * ログインはなく、ここで選んだ社員が登録・更新・操作ログの操作者になる。
 */
export function UserMenu() {
  const ready = useDbStore((s) => s.status === "ready");
  const companyName = useDbStore((s) => s.db.settings.company.name);
  const currentUserId = useDbStore((s) => s.db.settings.currentUserId);
  const employees = useDbStore((s) => s.db.employees);
  const departments = useDbStore((s) => s.db.departments);
  const setSearchOpen = useUiStore((s) => s.setSearchOpen);
  const run = useRun();

  const current = employees.find((e) => e.id === currentUserId) ?? null;
  const currentDept = departments.find((d) => d.id === current?.departmentId)?.name ?? "";
  const groups = useMemo(
    () =>
      departments
        .map((d) => ({ dept: d, members: employees.filter((e) => e.active && e.departmentId === d.id) }))
        .filter((g) => g.members.length > 0),
    [departments, employees],
  );

  const switchTo = (id: string) => {
    if (id === currentUserId) return;
    const result = run(setCurrentUser, { employeeId: id });
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    const name = employees.find((e) => e.id === id)?.name ?? "";
    toast.success(`操作ユーザーを ${name} さんに切り替えました`);
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="gap-2 px-2" aria-label={`操作ユーザー：${current?.name ?? "未選択"}`}>
          <CircleUserRound className="size-5 text-primary" />
          <span className="hidden max-w-32 truncate text-[13px] md:inline">{ready ? (current?.name ?? "操作ユーザーを選択") : ""}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel className="font-normal">
          <p className="text-[13px] font-medium text-foreground">{current ? `${current.name}（${current.position || currentDept}）` : "操作ユーザー未選択"}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {currentDept && `${currentDept}・`}
            {companyName}
          </p>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuSub>
          <DropdownMenuSubTrigger disabled={!ready}>
            <Users />
            操作ユーザーを切り替え
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="max-h-[min(28rem,70vh)] w-56 overflow-y-auto">
            {groups.map((g, i) => (
              <DropdownMenuGroup key={g.dept.id}>
                {i > 0 && <DropdownMenuSeparator />}
                <DropdownMenuLabel className="text-xs text-muted-foreground">{g.dept.name}</DropdownMenuLabel>
                {g.members.map((e) => (
                  <DropdownMenuItem key={e.id} onSelect={() => switchTo(e.id)} className="justify-between">
                    <span className="truncate">{e.name}</span>
                    {e.id === currentUserId ? <Check className="size-4 text-primary" aria-label="選択中" /> : <span className="text-[11px] text-muted-foreground">{e.position}</span>}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuGroup>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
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
