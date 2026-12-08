"use client";

import { useRouter } from "next/navigation";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Command, CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { NAV_GROUPS } from "@/components/navigation/nav-config";
import { normalizeQuery, searchEntries, searchIndex } from "@/selectors/search";
import { useDbStore } from "@/stores/db-store";
import { useUiStore } from "@/stores/ui-store";

/** 画面の候補（メニューの全項目） */
const SCREENS = NAV_GROUPS.flatMap((group) =>
  (group.href ? [{ title: group.title, href: group.href, keywords: [] as string[] }] : (group.items ?? [])).map((item) => ({
    group,
    item,
    text: normalizeQuery(`${group.title} ${item.title} ${(item.keywords ?? []).join(" ")}`),
  })),
);

/** 1つの区分で出す件数の上限 */
const LIMIT = 6;

/** 検索語（正規化済み）に合う画面。メニューの並び順のまま返す */
function matchScreens(q: string) {
  const words = q.split(" ").filter(Boolean);
  return words.length === 0 ? SCREENS : SCREENS.filter((s) => words.every((w) => s.text.includes(w)));
}

/** 画面名・伝票番号・取引先名・品名・社員名から目的の画面へ移動する（Ctrl+K） */
export function GlobalSearch() {
  const router = useRouter();
  const open = useUiStore((s) => s.searchOpen);
  const setOpen = useUiStore((s) => s.setSearchOpen);
  const [query, setQuery] = useState("");
  const deferred = useDeferredValue(query);
  // 開いている間だけ業務データを読む（閉じているときは、データが変わっても検索の準備をしない）
  const db = useDbStore((s) => (open && s.status === "ready" ? s.db : null));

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

  const q = normalizeQuery(deferred);
  const screens = useMemo(() => matchScreens(q), [q]);
  const records = useMemo(() => (db && q ? searchEntries(searchIndex(db), q, LIMIT) : []), [db, q]);

  const changeOpen = (value: boolean) => {
    setOpen(value);
    if (!value) setQuery("");
  };

  const go = (href: string) => {
    changeOpen(false);
    router.push(href);
  };

  // 候補の表示は入力より少し遅れて追いつく（useDeferredValue）。入力の直後（貼り付けてすぐなど）に
  // Enter を押すと、前の検索語の先頭の候補（ダッシュボードなど）が開いてしまうので、
  // 表示が追いついていないときは、今の入力で先頭の候補を求めて開く
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key !== "Enter" || event.nativeEvent.isComposing || event.keyCode === 229) return;
    const current = normalizeQuery(query);
    if (current === q) return;
    event.preventDefault();
    const href = matchScreens(current)[0]?.item.href ?? (db && current ? searchEntries(searchIndex(db), current, LIMIT)[0]?.entries[0]?.href : undefined);
    if (href) go(href);
  };

  const screenGroups = NAV_GROUPS.map((group) => ({ group, items: screens.filter((s) => s.group.id === group.id) })).filter((g) => g.items.length > 0);

  // 検索語を変えたら、先頭の候補を選んだ状態にする（Enter で先頭の候補を開く）
  const firstValue = screenGroups[0] ? `screen:${screenGroups[0].items[0]!.item.href}` : (records[0]?.entries[0]?.key ?? "");
  const [selection, setSelection] = useState({ q: "", value: "" });
  const selected = selection.q === q && selection.value ? selection.value : firstValue;

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => changeOpen(true)} className="h-8 w-8 justify-start gap-2 px-2 text-muted-foreground sm:w-56 lg:w-72" aria-label="全体検索">
        <Search className="size-4" />
        <span className="hidden sm:inline">画面・伝票を検索</span>
        <kbd className="pointer-events-none ml-auto hidden rounded border bg-muted px-1.5 font-mono text-[10px] text-muted-foreground lg:inline">Ctrl K</kbd>
      </Button>
      <CommandDialog open={open} onOpenChange={changeOpen} className="sm:max-w-xl" title="全体検索" description="画面名・伝票番号・取引先名・品名・社員名で検索できます">
        {/* この版の CommandDialog は中身を Command で包まないため、ここで包む。絞り込みは自前で行う */}
        <Command shouldFilter={false} value={selected} onValueChange={(value) => setSelection({ q, value })} onKeyDown={onKeyDown}>
          <CommandInput value={query} onValueChange={setQuery} placeholder="画面名・伝票番号・取引先名・品名・社員名を入力" />
          <CommandList className="max-h-[min(70vh,480px)]">
            <CommandEmpty>「{query.trim()}」に該当するものがありません</CommandEmpty>
            {screenGroups.map(({ group, items }) => (
              <CommandGroup key={group.id} heading={q ? `画面：${group.title}` : group.title}>
                {items.map(({ item }) => (
                  <CommandItem key={item.href} value={`screen:${item.href}`} onSelect={() => go(item.href)}>
                    <group.icon className="text-muted-foreground" />
                    <span>{item.title}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
            {records.map((g) => (
              <CommandGroup key={g.id} heading={g.total > g.entries.length ? `${g.title}（${g.total}件中 ${g.entries.length}件。語を足すと絞り込めます）` : `${g.title}（${g.total}件）`}>
                {g.entries.map((e) => (
                  <CommandItem key={e.key} value={e.key} onSelect={() => go(e.href)} className="items-start">
                    <span className="mt-0.5 w-14 shrink-0 rounded border bg-muted/60 px-1 text-center text-[10px] text-muted-foreground">{e.kind}</span>
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-baseline gap-x-2">
                        <span className="num text-[13px] font-medium">{e.code}</span>
                        <span className="truncate text-[13px]">{e.title}</span>
                      </span>
                      {e.sub && <span className="block truncate text-[11px] text-muted-foreground">{e.sub}</span>}
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </CommandDialog>
    </>
  );
}
