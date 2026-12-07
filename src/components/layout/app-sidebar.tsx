"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense } from "react";
import { ChevronRight } from "lucide-react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarRail,
  useSidebar,
} from "@/components/ui/sidebar";
import { matchNav, NAV_GROUPS, type NavGroup } from "@/components/navigation/nav-config";

function BrandMark() {
  return (
    <div className="flex aspect-square size-8 shrink-0 items-center justify-center rounded-md bg-white/10 text-sm font-bold tracking-tight text-white ring-1 ring-white/15">
      東和
    </div>
  );
}

function NavGroupItem({
  group,
  activeGroupId,
  activeHref,
}: {
  group: NavGroup;
  activeGroupId: string | null;
  activeHref: string | null;
}) {
  const { state, isMobile, setOpenMobile } = useSidebar();
  const isGroupActive = group.id === activeGroupId;
  const Icon = group.icon;
  const closeMobile = () => {
    if (isMobile) setOpenMobile(false);
  };

  if (group.href) {
    return (
      <SidebarMenuItem>
        <SidebarMenuButton asChild isActive={isGroupActive} tooltip={group.title}>
          <Link href={group.href} onClick={closeMobile}>
            <Icon />
            <span>{group.title}</span>
          </Link>
        </SidebarMenuButton>
      </SidebarMenuItem>
    );
  }

  const items = group.items ?? [];

  // アイコンだけの表示のときは、カテゴリのアイコンから下位メニューを開く
  if (state === "collapsed" && !isMobile) {
    return (
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton isActive={isGroupActive} tooltip={group.title}>
              <Icon />
              <span>{group.title}</span>
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="right" align="start" className="min-w-48">
            <DropdownMenuLabel>{group.title}</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {items.map((item) => (
              <DropdownMenuItem key={item.href} asChild>
                <Link
                  href={item.href}
                  className={item.href === activeHref ? "font-semibold text-primary" : undefined}
                >
                  {item.title}
                </Link>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    );
  }

  return (
    <Collapsible asChild defaultOpen={isGroupActive} className="group/collapsible">
      <SidebarMenuItem>
        <CollapsibleTrigger asChild>
          <SidebarMenuButton isActive={isGroupActive} className="data-active:bg-transparent">
            <Icon />
            <span>{group.title}</span>
            <ChevronRight className="ml-auto transition-transform duration-200 group-data-[state=open]/collapsible:rotate-90" />
          </SidebarMenuButton>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <SidebarMenuSub className="border-sidebar-border">
            {items.map((item) => {
              const active = item.href === activeHref;
              return (
                <SidebarMenuSubItem key={item.href}>
                  <SidebarMenuSubButton
                    asChild
                    isActive={active}
                    className="text-sidebar-foreground/85 data-active:bg-[#24476f] data-active:font-semibold data-active:text-white data-active:shadow-[inset_3px_0_0_var(--sidebar-primary)]"
                  >
                    <Link href={item.href} onClick={closeMobile} aria-current={active ? "page" : undefined}>
                      <span>{item.title}</span>
                    </Link>
                  </SidebarMenuSubButton>
                </SidebarMenuSubItem>
              );
            })}
          </SidebarMenuSub>
        </CollapsibleContent>
      </SidebarMenuItem>
    </Collapsible>
  );
}

function NavMenu({ pathname }: { pathname: string | null }) {
  const match = pathname ? matchNav(pathname) : null;
  const activeGroupId = match?.group.id ?? null;
  const activeHref = match?.item?.href ?? match?.group.href ?? null;
  return (
    <SidebarMenu className="gap-0.5">
      {NAV_GROUPS.map((group) => (
        <NavGroupItem
          // 選択中のカテゴリが変わったら開閉の初期状態を作り直す
          key={`${group.id}:${group.id === activeGroupId}`}
          group={group}
          activeGroupId={activeGroupId}
          activeHref={activeHref}
        />
      ))}
    </SidebarMenu>
  );
}

function ActiveNavMenu() {
  const pathname = usePathname();
  return <NavMenu pathname={pathname} />;
}

export function AppSidebar() {
  return (
    <Sidebar collapsible="icon" className="no-print">
      <SidebarHeader className="border-b border-sidebar-border">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" asChild className="hover:bg-transparent active:bg-transparent">
              <Link href="/dashboard">
                <BrandMark />
                <div className="grid flex-1 text-left leading-tight">
                  <span className="truncate text-[13px] font-semibold text-white">統合生産管理システム</span>
                  <span className="truncate text-[11px] text-sidebar-foreground/70">株式会社東和精密工業</span>
                </div>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          {/* ID を含む URL ではプリレンダリング時にパスが決まらないため、選択表示なしのメニューを先に出す */}
          <Suspense fallback={<NavMenu pathname={null} />}>
            <ActiveNavMenu />
          </Suspense>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter className="border-t border-sidebar-border text-[11px] text-sidebar-foreground/60 group-data-[collapsible=icon]:hidden">
        <p className="px-2">IMMS Ver.1.0.0</p>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
