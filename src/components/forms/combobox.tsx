"use client";

import { useId, useState } from "react";
import { Check, ChevronsUpDown, X } from "lucide-react";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

export interface ComboboxOption {
  value: string;
  label: string;
  /** コード・補足（検索の対象にもなる） */
  description?: string;
  /** まとまりの見出し（部門名など） */
  group?: string;
  disabled?: boolean;
}

/**
 * 検索できる選択欄（材料・社員・取引先など、件数の多い選択肢向け）。
 * 名前・コード・補足のどれでも探せる。
 */
export function Combobox({
  id,
  value,
  onChange,
  options,
  placeholder = "選んでください",
  searchPlaceholder = "名前・コードで検索",
  emptyText = "該当するものがありません",
  clearable = false,
  disabled,
  invalid,
  onBlur,
  className,
  "aria-describedby": describedBy,
  ref,
}: {
  id?: string;
  value: string | null | undefined;
  onChange: (value: string | null) => void;
  options: readonly ComboboxOption[];
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  clearable?: boolean;
  disabled?: boolean;
  invalid?: boolean;
  onBlur?: () => void;
  className?: string;
  "aria-describedby"?: string;
  ref?: React.Ref<HTMLButtonElement>;
}) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const selected = options.find((o) => o.value === value);
  const groups = [...new Set(options.map((o) => o.group ?? ""))];

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) onBlur?.();
      }}
    >
      <PopoverTrigger asChild>
        <button
          ref={ref}
          id={id}
          type="button"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-haspopup="listbox"
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          disabled={disabled}
          className={cn(
            "flex h-8 w-full min-w-0 items-center justify-between gap-1.5 rounded-lg border border-input bg-transparent pr-2 pl-2.5 text-left text-sm transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:bg-input/30",
            className,
          )}
        >
          <span className={cn("min-w-0 flex-1 truncate", !selected && "text-muted-foreground")}>
            {selected ? (
              <>
                {selected.label}
                {selected.description && <span className="ml-1.5 text-xs text-muted-foreground">{selected.description}</span>}
              </>
            ) : value ? (
              "（選択肢にない値）"
            ) : (
              placeholder
            )}
          </span>
          {clearable && value && !disabled ? (
            <span
              role="button"
              tabIndex={-1}
              aria-label="選択を解除"
              className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              onClick={(e) => {
                e.stopPropagation();
                onChange(null);
              }}
            >
              <X className="size-3.5" />
            </span>
          ) : (
            <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) min-w-64 p-0" align="start">
        <Command>
          <CommandInput placeholder={searchPlaceholder} />
          <CommandList id={listId} className="max-h-72">
            <CommandEmpty>{emptyText}</CommandEmpty>
            {groups.map((g) => (
              <CommandGroup key={g || "_"} heading={g || undefined}>
                {options
                  .filter((o) => (o.group ?? "") === g)
                  .map((o) => (
                    <CommandItem
                      key={o.value}
                      value={`${o.label} ${o.description ?? ""} ${o.value}`}
                      disabled={o.disabled}
                      onSelect={() => {
                        onChange(o.value);
                        setOpen(false);
                        onBlur?.();
                      }}
                    >
                      <Check className={cn("size-4", o.value === value ? "opacity-100" : "opacity-0")} aria-hidden />
                      <span className="min-w-0 flex-1 truncate">{o.label}</span>
                      {o.description && <span className="shrink-0 text-xs text-muted-foreground">{o.description}</span>}
                    </CommandItem>
                  ))}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
