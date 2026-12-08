import { cn } from "@/lib/utils";

/** 詳細画面の上部に並べる数値（ラベル・値・補足） */
export function Stat({
  label,
  value,
  note,
  tone = "default",
  className,
}: {
  label: string;
  value: React.ReactNode;
  note?: React.ReactNode;
  tone?: "default" | "danger" | "warning";
  className?: string;
}) {
  return (
    <div
      className={cn(
        "min-w-0 rounded-lg border bg-card px-3.5 py-3",
        tone === "danger" && "border-l-[3px] border-l-red-600",
        tone === "warning" && "border-l-[3px] border-l-amber-500",
        className,
      )}
    >
      <p className="phrase text-xs text-muted-foreground">{label}</p>
      <div className="num mt-1 truncate text-lg leading-tight font-semibold text-foreground">{value}</div>
      {note && <div className="phrase mt-1 text-[11px] leading-tight text-muted-foreground">{note}</div>}
    </div>
  );
}

export function StatGrid({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("grid grid-cols-2 gap-3 lg:grid-cols-4 print:grid-cols-4", className)}>{children}</div>;
}
