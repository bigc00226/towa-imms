import { END_OF_MONTH, type DepartmentKind, type LocationKind } from "@/types/masters";

export const DEPARTMENT_KIND_LABEL: Record<DepartmentKind, string> = { production: "製造", indirect: "間接" };

export const LOCATION_KIND_LABEL: Record<LocationKind, string> = { material: "材料", product: "製品", wip: "仕掛品" };

export const PAYMENT_MONTH_LABEL = ["当月", "翌月", "翌々月", "3か月後"] as const;

/** 締日・支払日の表示（99 は末日） */
export function dayLabel(day: number): string {
  return day === END_OF_MONTH ? "末日" : `${day}日`;
}

/** 締日・支払日の選択肢（1〜28日と末日） */
export const DAY_OPTIONS = [...Array.from({ length: 28 }, (_, i) => ({ value: String(i + 1), label: `${i + 1}日` })), { value: String(END_OF_MONTH), label: "末日" }];

/** キーごとの件数（when に合うものだけ数える） */
export function countBy<T>(items: readonly T[], key: (item: T) => string | null, when: (item: T) => boolean = () => true): Map<string, number> {
  const map = new Map<string, number>();
  for (const item of items) {
    const k = key(item);
    if (k && when(item)) map.set(k, (map.get(k) ?? 0) + 1);
  }
  return map;
}
