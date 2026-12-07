"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { NAV_GROUPS } from "@/components/navigation/nav-config";
import { useUiStore } from "@/stores/ui-store";

/** 画面名・伝票番号・取引先名から目的の画面へ移動する（Ctrl+K） */
export function GlobalSearch() {
  const router = useRouter();
  const open = useUiStore((s) => s.searchOpen);
  const setOpen = useUiStore((s) => s.setSearchOpen);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        setOpen(!useUiStore.getState().searchOpen);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [setOpen]);

  const go = (href: string) => {
    setOpen(false);
    router.push(href);
  };

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        onClick={() => setOpen(true)}
        className="h-8 w-8 justify-start gap-2 px-2 text-muted-foreground sm:w-56 lg:w-72"
        aria-label="全体検索"
      >
        <Search className="size-4" />
        <span className="hidden sm:inline">画面・伝票を検索</span>
        <kbd className="pointer-events-none ml-auto hidden rounded border bg-muted px-1.5 font-mono text-[10px] text-muted-foreground lg:inline">
          Ctrl K
        </kbd>
      </Button>
      <CommandDialog
        open={open}
        onOpenChange={setOpen}
        title="全体検索"
        description="画面名・伝票番号・取引先名で検索できます"
      >
        {/* この版の CommandDialog は中身を Command で包まないため、ここで包む */}
        <Command>
          <CommandInput placeholder="画面名・伝票番号・取引先名を入力" />
          <CommandList>
            <CommandEmpty>該当するものがありません</CommandEmpty>
            {NAV_GROUPS.map((group) => {
              const items = group.href
                ? [{ title: group.title, href: group.href, keywords: [] as string[] }]
                : (group.items ?? []);
              return (
                <CommandGroup key={group.id} heading={group.title}>
                  {items.map((item) => (
                    <CommandItem
                      key={item.href}
                      value={`${group.title} ${item.title} ${item.href}`}
                      keywords={item.keywords}
                      onSelect={() => go(item.href)}
                    >
                      <group.icon className="text-muted-foreground" />
                      <span>{item.title}</span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              );
            })}
          </CommandList>
        </Command>
      </CommandDialog>
    </>
  );
}
