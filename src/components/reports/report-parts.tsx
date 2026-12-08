"use client";

import { useState } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Printer } from "lucide-react";
import { FilterSelect } from "@/components/common/filter-select";
import { PageHeader } from "@/components/layout/page-header";
import { SALES_PERIODS } from "@/components/sales/records/sale-list";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toLocalDateTime, toYearMonth } from "@/lib/dates";
import { formatDateTime, formatYearMonth } from "@/lib/formatting";
import { cn } from "@/lib/utils";
import { shiftMonthKey } from "@/selectors/report-views";
import { useDb, useToday } from "@/stores/db-store";

/**
 * レポート画面の共通部品。
 * 印刷すると、画面の枠と操作部品を消し、会社名・レポート名・集計条件・出力日時を見出しにして A4 横で出す。
 */

export const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

/** レポートの見出し（画面）と、印刷したときの見出し */
export function ReportHeader({
  title,
  description,
  condition,
  actions,
}: {
  title: string;
  description: React.ReactNode;
  /** 集計条件（期間など）。画面と印刷の両方に出す */
  condition: string;
  actions?: React.ReactNode;
}) {
  const company = useDb((db) => db.settings.company.name);
  const userName = useDb((db) => db.employees.find((e) => e.id === db.settings.currentUserId)?.name ?? "");
  // 出力日時は印刷ボタンを押したときではなく、画面を開いたときの時刻（印刷のたびに描き直さない）
  const [printedAt] = useState(() => toLocalDateTime(new Date()));
  return (
    <>
      {/* 横向きの A4 で印刷する（この画面を開いている間だけ有効） */}
      <style>{"@media print { @page { size: A4 landscape; margin: 10mm; } }"}</style>
      <div className="hidden border-b-2 border-neutral-800 pb-2 print:mb-4 print:flex print:items-end print:justify-between">
        <div>
          <p className="text-[11px] text-neutral-600">{company}</p>
          <h1 className="text-xl font-bold text-neutral-900">{title}</h1>
        </div>
        <div className="text-right text-[11px] leading-relaxed text-neutral-700">
          <p>集計条件：{condition}</p>
          <p>
            出力日時：{formatDateTime(printedAt)}
            {userName && `　出力者：${userName}`}
          </p>
        </div>
      </div>
      <PageHeader
        className="print:hidden"
        title={title}
        description={description}
        actions={
          <>
            {actions}
            <PrintButton />
          </>
        }
      />
    </>
  );
}

export function PrintButton() {
  return (
    <Button variant="outline" size="sm" onClick={() => window.print()}>
      <Printer className="size-3.5" />
      印刷
    </Button>
  );
}

/** 集計条件の行（絞り込みの操作と、集計している期間） */
export function ReportToolbar({ children, condition, className }: { children: React.ReactNode; condition?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("no-print mb-4 flex flex-wrap items-center gap-2", className)}>
      {children}
      {condition && <span className="num ml-auto text-xs text-muted-foreground">{condition}</span>}
    </div>
  );
}

/** 選べる月の数（今月から過去へ） */
const MONTH_CHOICES = 36;

/** 月を前後に切り替える（今月より先には進めない） */
export function MonthStepper({ month, onChange }: { month: string; onChange: (month: string) => void }) {
  const today = useToday();
  const thisMonth = toYearMonth(today);
  const choices = Array.from({ length: MONTH_CHOICES }, (_, i) => shiftMonthKey(thisMonth, -i));
  if (!choices.includes(month)) choices.push(month);
  return (
    <div className="flex items-center gap-1">
      <Button variant="outline" size="icon-sm" onClick={() => onChange(shiftMonthKey(month, -1))} aria-label="前の月へ">
        <ChevronLeft className="size-4" />
      </Button>
      <Select value={month} onValueChange={onChange}>
        <SelectTrigger size="sm" className="num h-8 w-32 bg-card text-[13px]" aria-label="集計する月">
          <SelectValue />
        </SelectTrigger>
        <SelectContent className="max-h-72">
          {choices.map((m) => (
            <SelectItem key={m} value={m}>
              {formatYearMonth(m)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Button variant="outline" size="icon-sm" onClick={() => onChange(shiftMonthKey(month, 1))} disabled={month >= thisMonth} aria-label="次の月へ">
        <ChevronRight className="size-4" />
      </Button>
      <Button variant="outline" size="sm" onClick={() => onChange(thisMonth)} disabled={month === thisMonth}>
        今月
      </Button>
    </div>
  );
}

/** 表の下の合計行（ラベルと値を右寄せで並べる） */
export function TotalsFooter({ items }: { items: { label: string; value: React.ReactNode }[] }) {
  return (
    <div className="flex flex-wrap justify-end gap-x-6 gap-y-1 px-3 py-2 text-xs text-muted-foreground">
      {items.map((i) => (
        <span key={i.label}>
          {i.label} <span className="num font-medium text-foreground">{i.value}</span>
        </span>
      ))}
    </div>
  );
}

/** グラフのツールチップの枠 */
export function TooltipBox({ title, children }: { title: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="min-w-40 rounded-md border bg-popover px-2.5 py-2 text-xs shadow-md">
      <p className="mb-1 font-medium text-foreground">{title}</p>
      <div className="space-y-0.5 text-muted-foreground">{children}</div>
    </div>
  );
}

/** ツールチップの1行（色の見本・名前・値） */
export function TooltipRow({ color, label, value, strong }: { color?: string; label: string; value: React.ReactNode; strong?: boolean }) {
  return (
    <p className="flex items-center gap-1.5">
      {color ? <span className="inline-block size-2.5 shrink-0 rounded-[3px]" style={{ background: color }} aria-hidden /> : <span className="inline-block size-2.5 shrink-0" aria-hidden />}
      {label}
      <span className={cn("num ml-auto pl-3 text-foreground", strong && "font-medium")}>{value}</span>
    </p>
  );
}

/** 割合を色つきで出す（基準を下回ると赤、目安を下回ると黄） */
export function RateText({ value, danger, warning, higherIsBetter = true }: { value: number | null; danger?: number; warning?: number; higherIsBetter?: boolean }) {
  if (value === null) return <span className="text-muted-foreground">—</span>;
  const worse = (limit: number | undefined) => limit !== undefined && (higherIsBetter ? value < limit : value > limit);
  return <span className={cn("num", worse(danger) ? "font-medium text-red-700" : worse(warning) ? "text-amber-700" : undefined)}>{(value * 100).toFixed(1)}%</span>;
}

/** 名前をリンクにする（リンク先がなければ文字だけ） */
export function NameCell({ name, sub, href }: { name: string; sub?: string; href?: string | null }) {
  return (
    <div className="min-w-0 leading-tight">
      {href ? (
        <Link href={href} className="line-clamp-1 font-medium hover:text-primary hover:underline">
          {name}
        </Link>
      ) : (
        <p className="line-clamp-1 font-medium">{name}</p>
      )}
      {sub && <p className="num text-[11px] text-muted-foreground">{sub}</p>}
    </div>
  );
}


/** 期間の選び方（今月・先月・今期・前期・直近12か月・期間を指定） */
export function PeriodFilter({
  period,
  from,
  to,
  onChange,
  allLabel,
}: {
  period: string;
  from: string;
  to: string;
  onChange: (key: "period" | "from" | "to", value: string) => void;
  allLabel: string;
}) {
  return (
    <>
      <FilterSelect label="期間" value={period} onChange={(v) => onChange("period", v)} options={SALES_PERIODS} allLabel={allLabel} />
      {period === "custom" && (
        <span className="flex items-center gap-1">
          <Input type="date" aria-label="期間の開始日" value={from} max={to || undefined} onChange={(e) => onChange("from", e.target.value)} className="h-8 w-36 text-[13px]" />
          <span className="text-xs text-muted-foreground">〜</span>
          <Input type="date" aria-label="期間の終了日" value={to} min={from || undefined} onChange={(e) => onChange("to", e.target.value)} className="h-8 w-36 text-[13px]" />
        </span>
      )}
    </>
  );
}

/** 期間の表示（例：2026/04/01〜2027/03/31）。全期間は「全期間」 */
export function periodText(from: string, to: string): string {
  if (from.startsWith("0000") && to.startsWith("9999")) return "全期間";
  if (from.startsWith("0000")) return `〜${to.replaceAll("-", "/")}`;
  if (to.startsWith("9999")) return `${from.replaceAll("-", "/")}〜`;
  return `${from.replaceAll("-", "/")}〜${to.replaceAll("-", "/")}`;
}

/** 割合を CSV 用の %（小数第1位）にする。割合がなければ空欄 */
export function pct(value: number | null): number | "" {
  return value === null ? "" : Math.round(value * 1000) / 10;
}

/** 分 → 時間（小数第1位。CSV・グラフ用） */
export function toHours(minutes: number): number {
  return Math.round((minutes / 60) * 10) / 10;
}
