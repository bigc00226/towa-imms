"use client";

import { useState } from "react";
import Link from "next/link";
import { BarChart3, ChevronRight, Table2 } from "lucide-react";
import { cn } from "@/lib/utils";

/** ダッシュボードの区画（見出し・補足・右上の操作） */
export function Panel({
  title,
  description,
  href,
  hrefLabel = "一覧へ",
  actions,
  children,
  className,
  bodyClassName,
  id,
}: {
  title: string;
  description?: React.ReactNode;
  href?: string;
  hrefLabel?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
  id?: string;
}) {
  return (
    <section id={id} className={cn("flex min-w-0 flex-col rounded-lg border bg-card", className)} aria-label={title}>
      <header className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1.5 border-b px-4 py-2.5">
        <div className="min-w-0 flex-[1_1_14rem]">
          <h2 className="text-sm font-semibold text-foreground">{title}</h2>
          {description && <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {actions}
          {href && (
            <Link href={href} className="inline-flex items-center rounded px-1 text-xs text-primary hover:underline">
              {hrefLabel}
              <ChevronRight className="size-3" aria-hidden />
            </Link>
          )}
        </div>
      </header>
      <div className={cn("min-h-0 flex-1", bodyClassName)}>{children}</div>
    </section>
  );
}

/**
 * グラフの区画。グラフと同じ数値を表でも見られるように切り替えを付ける
 * （色が見分けにくい人・正確な値を知りたい人のため）。
 */
export function ChartPanel({
  title,
  description,
  href,
  chart,
  table,
  legend,
}: {
  title: string;
  description?: React.ReactNode;
  href?: string;
  chart: React.ReactNode;
  table: React.ReactNode;
  legend?: React.ReactNode;
}) {
  const [view, setView] = useState<"chart" | "table">("chart");
  return (
    <Panel
      title={title}
      description={description}
      href={href}
      hrefLabel="詳しく"
      actions={
        <div className="no-print flex rounded-md border p-0.5" role="group" aria-label="表示の切り替え">
          {(
            [
              ["chart", BarChart3, "グラフで表示"],
              ["table", Table2, "表で表示"],
            ] as const
          ).map(([key, Icon, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setView(key)}
              aria-pressed={view === key}
              aria-label={label}
              title={label}
              className={cn(
                "rounded-sm p-1 text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                view === key && "bg-secondary text-secondary-foreground",
              )}
            >
              <Icon className="size-3.5" />
            </button>
          ))}
        </div>
      }
    >
      {view === "chart" ? (
        <div className="px-3 pt-2 pb-3">
          {legend}
          {chart}
        </div>
      ) : (
        <div className="max-h-[260px] overflow-auto">{table}</div>
      )}
    </Panel>
  );
}

/** グラフの表示（表）用の簡単な表 */
export function MiniTable({ head, rows, align }: { head: string[]; rows: React.ReactNode[][]; align?: ("left" | "right")[] }) {
  return (
    <table className="w-full text-xs">
      <thead className="sticky top-0 bg-muted">
        <tr>
          {head.map((h, i) => (
            <th key={h} scope="col" className={cn("px-3 py-1.5 font-medium text-muted-foreground", align?.[i] === "right" ? "text-right" : "text-left")}>
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody className="divide-y">
        {rows.map((r, i) => (
          <tr key={i}>
            {r.map((c, j) => (
              <td key={j} className={cn("px-3 py-1.5", align?.[j] === "right" && "num text-right")}>
                {c}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
