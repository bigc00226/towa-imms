import { formatPercent } from "@/lib/formatting";
import { cn } from "@/lib/utils";

/**
 * 進捗率の棒と数値。数値を必ず並べ、色だけで進み具合を伝えない。
 * tone は遅れ（danger）や中断（muted）のときに棒の色を変える。
 */
export function ProgressBar({
  value,
  label,
  tone = "default",
  showValue = true,
  className,
}: {
  /** 0〜1 */
  value: number;
  /** 読み上げ用の名前（例：「旋盤加工の進捗」） */
  label: string;
  tone?: "default" | "success" | "danger" | "muted";
  showValue?: boolean;
  className?: string;
}) {
  const ratio = Math.min(1, Math.max(0, value));
  return (
    <div className={cn("flex min-w-24 items-center gap-2", className)}>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(ratio * 100)}
        aria-valuetext={formatPercent(ratio, 0)}
        className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted"
      >
        <div
          className={cn(
            "h-full rounded-full",
            tone === "danger" ? "bg-red-600" : tone === "success" ? "bg-emerald-600" : tone === "muted" ? "bg-slate-400" : "bg-primary",
          )}
          style={{ width: `${ratio * 100}%` }}
        />
      </div>
      {showValue && <span className="num w-10 shrink-0 text-right text-xs text-muted-foreground">{formatPercent(ratio, 0)}</span>}
    </div>
  );
}
