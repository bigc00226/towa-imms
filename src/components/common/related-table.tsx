"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/utils";
import { EmptyState } from "./empty-state";

export interface RelatedColumn<T> {
  header: string;
  cell: (row: T) => React.ReactNode;
  align?: "left" | "right";
  hideBelow?: "sm" | "md" | "lg";
  className?: string;
}

const HIDE = { sm: "hidden sm:table-cell", md: "hidden md:table-cell", lg: "hidden lg:table-cell" } as const;

/**
 * 詳細画面の「関連する伝票」の表（新しいものから数件）。
 * 行を押すとその伝票の詳細へ移る。件数が多いときは「すべて見る」を出す。
 */
export function RelatedTable<T>({
  rows,
  columns,
  getKey,
  href,
  empty,
  limit = 8,
  moreHref,
  moreLabel = "すべて見る",
}: {
  rows: readonly T[];
  columns: RelatedColumn<T>[];
  getKey: (row: T) => string;
  href?: (row: T) => string;
  empty: string;
  limit?: number;
  moreHref?: string;
  moreLabel?: string;
}) {
  const router = useRouter();
  if (rows.length === 0) return <EmptyState compact title={empty} />;
  const shown = rows.slice(0, limit);
  return (
    <div>
      <div className="overflow-x-auto">
        <table className="w-full text-[13px]">
          <thead className="bg-muted/60 text-xs text-muted-foreground">
            <tr>
              {columns.map((c) => (
                <th key={c.header} scope="col" className={cn("px-3 py-1.5 font-medium whitespace-nowrap", c.align === "right" ? "text-right" : "text-left", c.hideBelow && HIDE[c.hideBelow])}>
                  {c.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y">
            {shown.map((row) => {
              const to = href?.(row);
              return (
                <tr
                  key={getKey(row)}
                  onClick={to ? () => router.push(to) : undefined}
                  onKeyDown={
                    to
                      ? (e) => {
                          if (e.key === "Enter") router.push(to);
                        }
                      : undefined
                  }
                  tabIndex={to ? 0 : undefined}
                  className={cn(to && "cursor-pointer hover:bg-accent/60 focus-visible:bg-accent/60 focus-visible:outline-none")}
                >
                  {columns.map((c) => (
                    <td
                      key={c.header}
                      className={cn("px-3 py-1.5", c.align === "right" && "num text-right whitespace-nowrap", c.hideBelow && HIDE[c.hideBelow], c.className)}
                    >
                      {c.cell(row)}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {(rows.length > limit || moreHref) && (
        <div className="flex items-center justify-between border-t px-3 py-1.5 text-xs text-muted-foreground">
          <span className="num">
            {rows.length > limit ? `${rows.length.toLocaleString("ja-JP")}件中 ${limit}件を表示` : `${rows.length.toLocaleString("ja-JP")}件`}
          </span>
          {moreHref && (
            <Link href={moreHref} className="text-primary hover:underline">
              {moreLabel}
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
