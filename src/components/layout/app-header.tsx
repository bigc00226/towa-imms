"use client";

import { Separator } from "@/components/ui/separator";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { GlobalSearch } from "@/components/navigation/global-search";
import { AppBreadcrumbs } from "./app-breadcrumbs";
import { HeaderDate } from "./header-date";
import { NotificationBell } from "./notification-bell";
import { UserMenu } from "./user-menu";

export function AppHeader() {
  return (
    <header className="no-print sticky top-0 z-20 flex h-12 shrink-0 items-center gap-2 border-b bg-card/95 px-3 backdrop-blur supports-[backdrop-filter]:bg-card/85 md:px-4">
      <SidebarTrigger className="-ml-1" aria-label="メニューの表示切り替え" />
      <Separator orientation="vertical" className="mr-1 data-vertical:h-5 data-vertical:self-center" />
      <div className="min-w-0 flex-1">
        <AppBreadcrumbs />
      </div>
      <div className="flex items-center gap-1.5">
        <GlobalSearch />
        <HeaderDate />
        <NotificationBell />
        <UserMenu />
      </div>
    </header>
  );
}
