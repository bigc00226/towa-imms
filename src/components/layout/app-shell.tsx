"use client";

import { useCallback, useEffect, useState } from "react";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { AppHeader } from "./app-header";
import { AppSidebar } from "./app-sidebar";

const SIDEBAR_PREF_KEY = "towa-imms:sidebar-open";
/** これより狭い画面（タブレット）ではサイドバーをアイコン表示で始める */
const WIDE_SCREEN = 1280;

export function AppShell({ children }: { children: React.ReactNode }) {
  // サーバーと最初の描画は「開いた状態」でそろえ、表示後に保存済みの設定や画面幅に合わせる
  const [open, setOpen] = useState(true);

  useEffect(() => {
    const saved = window.localStorage.getItem(SIDEBAR_PREF_KEY);
    const next = saved === null ? window.innerWidth >= WIDE_SCREEN : saved === "true";
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 保存済みの設定はブラウザでしか読めない
    setOpen(next);
  }, []);

  const handleOpenChange = useCallback((value: boolean) => {
    setOpen(value);
    window.localStorage.setItem(SIDEBAR_PREF_KEY, String(value));
  }, []);

  return (
    <SidebarProvider open={open} onOpenChange={handleOpenChange}>
      <AppSidebar />
      <SidebarInset className="min-w-0 bg-background">
        <AppHeader />
        <main className="flex-1 px-3 py-4 md:px-6 md:py-5">{children}</main>
      </SidebarInset>
    </SidebarProvider>
  );
}
