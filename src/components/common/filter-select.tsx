"use client";

import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

export const ALL = "all";

export interface FilterOption {
  value: string;
  label: string;
  group?: string;
}

/** 一覧の絞り込み（「部門：すべて」のように、項目名と選んだ値を並べて出す） */
export function FilterSelect({
  label,
  value,
  onChange,
  options,
  allLabel = "すべて",
  className,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: readonly FilterOption[];
  allLabel?: string;
  className?: string;
}) {
  const groups = [...new Set(options.map((o) => o.group ?? ""))];
  const selected = value === ALL ? allLabel : (options.find((o) => o.value === value)?.label ?? allLabel);
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger size="sm" className={cn("h-8 max-w-60 bg-card text-[13px]", value !== ALL && "border-primary/40 bg-primary/5", className)} aria-label={`${label}で絞り込み`}>
        <SelectValue>
          <span className="text-muted-foreground">{label}：</span>
          <span className="truncate">{selected}</span>
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>{allLabel}</SelectItem>
        {groups.map((g) =>
          g ? (
            <SelectGroup key={g}>
              <SelectLabel>{g}</SelectLabel>
              {options
                .filter((o) => o.group === g)
                .map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
            </SelectGroup>
          ) : (
            options
              .filter((o) => !o.group)
              .map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))
          ),
        )}
      </SelectContent>
    </Select>
  );
}

/** 有効・無効の絞り込みの選択肢 */
export const ACTIVE_OPTIONS: FilterOption[] = [
  { value: "active", label: "有効のみ" },
  { value: "inactive", label: "無効のみ" },
];

export function matchActive(active: boolean, filter: string): boolean {
  return filter === ALL || (filter === "active" ? active : !active);
}
