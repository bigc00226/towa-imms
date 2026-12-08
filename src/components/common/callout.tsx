import { CircleCheck, Info, OctagonAlert, TriangleAlert, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

type CalloutTone = "info" | "warning" | "danger" | "success" | "muted";

const TONE: Record<CalloutTone, { box: string; icon: LucideIcon; iconClass: string }> = {
  info: { box: "border-sky-200 bg-sky-50 text-sky-950", icon: Info, iconClass: "text-sky-600" },
  warning: { box: "border-amber-200 bg-amber-50 text-amber-950", icon: TriangleAlert, iconClass: "text-amber-600" },
  danger: { box: "border-red-200 bg-red-50 text-red-950", icon: OctagonAlert, iconClass: "text-red-600" },
  success: { box: "border-emerald-200 bg-emerald-50 text-emerald-950", icon: CircleCheck, iconClass: "text-emerald-600" },
  muted: { box: "border-border bg-muted/50 text-foreground", icon: Info, iconClass: "text-muted-foreground" },
};

/** 画面内のお知らせ（伝票の状態の説明・次にすること・注意） */
export function Callout({
  tone = "info",
  title,
  children,
  action,
  className,
}: {
  tone?: CalloutTone;
  title?: React.ReactNode;
  children?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  const t = TONE[tone];
  const Icon = t.icon;
  return (
    <div role={tone === "danger" || tone === "warning" ? "alert" : "status"} className={cn("flex flex-col gap-2 rounded-lg border px-4 py-3 text-sm sm:flex-row sm:items-center", t.box, className)}>
      <div className="flex min-w-0 flex-1 gap-2.5">
        <Icon className={cn("mt-0.5 size-4 shrink-0", t.iconClass)} aria-hidden />
        <div className="min-w-0">
          {title && <p className="font-medium">{title}</p>}
          {children && <div className={cn("text-[13px]", title && "mt-0.5 opacity-90")}>{children}</div>}
        </div>
      </div>
      {action && <div className="flex shrink-0 flex-wrap gap-2 pl-6.5 sm:pl-0">{action}</div>}
    </div>
  );
}
