import Link from "next/link";
import { CircleAlert, Info, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Notice, NoticeSeverity } from "@/selectors/notifications";

const SEVERITY: Record<NoticeSeverity, { icon: typeof Info; className: string; label: string }> = {
  critical: { icon: CircleAlert, className: "text-red-600", label: "重要" },
  warning: { icon: TriangleAlert, className: "text-amber-600", label: "注意" },
  info: { icon: Info, className: "text-sky-600", label: "お知らせ" },
};

/** 通知の重要度のアイコン（色だけでなく形でも区別し、読み上げ用の名前を付ける） */
export function NoticeIcon({ severity, className }: { severity: NoticeSeverity; className?: string }) {
  const s = SEVERITY[severity];
  const Icon = s.icon;
  return <Icon className={cn("mt-0.5 size-4 shrink-0", s.className, className)} aria-label={s.label} role="img" />;
}

export function NoticeSeverityLabel({ severity }: { severity: NoticeSeverity }) {
  return <span className="sr-only">{SEVERITY[severity].label}：</span>;
}

/** 通知の一覧（ダッシュボード用） */
export function NoticeList({ notices, limit }: { notices: Notice[]; limit?: number }) {
  const shown = limit ? notices.slice(0, limit) : notices;
  return (
    <ul className="divide-y">
      {shown.map((n) => (
        <li key={n.id}>
          <Link href={n.href} className="flex gap-2.5 px-4 py-2.5 hover:bg-accent/60 focus-visible:bg-accent/60 focus-visible:outline-none">
            <NoticeIcon severity={n.severity} />
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline gap-2">
                <span className="truncate text-[13px] font-medium">{n.title}</span>
                <span className="ml-auto shrink-0 rounded bg-muted px-1.5 text-[11px] text-muted-foreground">{n.category}</span>
              </span>
              <span className="mt-0.5 line-clamp-2 block text-xs text-muted-foreground">{n.detail}</span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
