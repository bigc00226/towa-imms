import type { StatusDef, StatusTone } from "@/lib/status";
import { cn } from "@/lib/utils";

/**
 * ステータスの表示。色の点と表示名を必ず並べる（色だけで区別させない）。
 * 文字はどの系統でも読める濃さにし、色は背景と点で表す。
 */
const TONE: Record<StatusTone, { badge: string; dot: string }> = {
  neutral: { badge: "bg-slate-100 text-slate-700 ring-slate-200", dot: "bg-slate-400" },
  info: { badge: "bg-sky-50 text-sky-800 ring-sky-200", dot: "bg-sky-500" },
  progress: { badge: "bg-indigo-50 text-indigo-800 ring-indigo-200", dot: "bg-indigo-500" },
  success: { badge: "bg-emerald-50 text-emerald-800 ring-emerald-200", dot: "bg-emerald-600" },
  warning: { badge: "bg-amber-50 text-amber-900 ring-amber-200", dot: "bg-amber-500" },
  danger: { badge: "bg-red-50 text-red-800 ring-red-200", dot: "bg-red-600" },
  muted: { badge: "bg-transparent text-muted-foreground ring-border", dot: "bg-slate-300" },
};

export function StatusBadge({ status, className }: { status: StatusDef; className?: string }) {
  const tone = TONE[status.tone];
  return (
    <span
      className={cn(
        "inline-flex h-5 shrink-0 items-center gap-1.5 rounded-full px-2 text-xs leading-none font-medium whitespace-nowrap ring-1 ring-inset",
        tone.badge,
        className,
      )}
    >
      <span className={cn("size-1.5 rounded-full", tone.dot)} aria-hidden />
      {status.label}
    </span>
  );
}

/** 状態の色の点（表やグラフの凡例で使う） */
export function ToneDot({ tone, className }: { tone: StatusTone; className?: string }) {
  return <span className={cn("inline-block size-2 shrink-0 rounded-full", TONE[tone].dot, className)} aria-hidden />;
}
