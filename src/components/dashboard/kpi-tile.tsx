import Link from "next/link";
import { ArrowDownRight, ArrowUpRight, Minus, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * 数値1つを見せるタイル（グラフにしない指標）。
 * 値は大きく、比較は前月の同じ日までとの増減で示す。押すと関連する一覧へ移る。
 */
export interface KpiTileProps {
  label: string;
  value: string;
  /** 値の正確な表記（省略表記のときにツールチップで出す） */
  exact?: string;
  icon: LucideIcon;
  href: string;
  /** 前月同日までとの比較 */
  delta?: { current: number; previous: number; format: (n: number) => string };
  /** 補足（内訳など） */
  note?: React.ReactNode;
  /** 0件でなければ注意を促す指標 */
  alert?: boolean;
}

export function KpiTile({ label, value, exact, icon: Icon, href, delta, note, alert = false }: KpiTileProps) {
  return (
    <Link
      href={href}
      className={cn(
        "group flex min-w-0 flex-col justify-between gap-2 rounded-lg border bg-card p-3 transition-colors hover:border-primary/40 hover:bg-accent/30 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
        alert && "border-l-[3px] border-l-red-600",
      )}
      title={exact}
    >
      <div className="flex items-start justify-between gap-2">
        <span className="phrase text-xs leading-tight text-muted-foreground">{label}</span>
        <Icon className={cn("size-4 shrink-0", alert ? "text-red-600" : "text-muted-foreground/70")} aria-hidden />
      </div>
      <p className="truncate text-xl leading-none font-semibold tracking-tight text-foreground md:text-[22px]">{value}</p>
      <div className="phrase min-h-4 text-[11px] leading-tight text-muted-foreground">{delta ? <Delta {...delta} /> : note}</div>
    </Link>
  );
}

function Delta({ current, previous, format }: NonNullable<KpiTileProps["delta"]>) {
  const diff = current - previous;
  const Icon = diff > 0 ? ArrowUpRight : diff < 0 ? ArrowDownRight : Minus;
  const rate = previous !== 0 ? `${diff >= 0 ? "+" : "−"}${Math.abs((diff / previous) * 100).toFixed(1)}%` : null;
  return (
    <span className="inline-flex flex-wrap items-center gap-x-1">
      <span className={cn("inline-flex items-center font-medium", diff > 0 ? "text-emerald-700" : diff < 0 ? "text-red-700" : "text-muted-foreground")}>
        <Icon className="size-3" aria-hidden />
        {rate ?? (diff === 0 ? "±0" : `${diff > 0 ? "+" : "−"}${format(Math.abs(diff))}`)}
      </span>
      <span>前月同日まで {format(previous)}</span>
    </span>
  );
}
