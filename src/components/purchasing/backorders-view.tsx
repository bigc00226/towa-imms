"use client";

import { useMemo } from "react";
import { ALL } from "@/components/common/filter-select";
import { Stat, StatGrid } from "@/components/common/stat";
import { Panel } from "@/components/dashboard/panel";
import { PageHeader } from "@/components/layout/page-header";
import { nameById } from "@/components/masters/options";
import { addDaysISO } from "@/lib/dates";
import { formatNumber, formatYen } from "@/lib/formatting";
import { cn } from "@/lib/utils";
import { openPurchaseLines } from "@/selectors/purchasing";
import { useUrlFilters } from "@/hooks/use-url-filters";
import { useDb, useToday } from "@/stores/db-store";
import type { ID } from "@/types/common";
import { OpenLinesTable } from "./open-lines-table";

export function BackordersView() {
  const today = useToday();
  const rows = useDb((db) => openPurchaseLines(db, today));
  const suppliers = useDb((db) => db.suppliers);
  // 下の一覧（OpenLinesTable）と同じ URL の条件 supplier を使う
  const filter = useUrlFilters({ supplier: ALL });
  const selected = filter.values.supplier;

  const summary = useMemo(() => {
    const week = addDaysISO(today, 7);
    const overdue = rows.filter((r) => r.overdueDays > 0);
    return {
      lines: rows.length,
      amount: rows.reduce((s, r) => s + r.remainingAmount, 0),
      overdue: overdue.length,
      overdueAmount: overdue.reduce((s, r) => s + r.remainingAmount, 0),
      week: rows.filter((r) => r.line.dueDate >= today && r.line.dueDate <= week).length,
      partial: rows.filter((r) => r.received > 0).length,
    };
  }, [rows, today]);

  const bySupplier = useMemo(() => {
    const map = new Map<ID, { supplierId: ID; lines: number; amount: number; overdue: number; maxDelay: number }>();
    for (const r of rows) {
      const s = map.get(r.po.supplierId) ?? { supplierId: r.po.supplierId, lines: 0, amount: 0, overdue: 0, maxDelay: 0 };
      s.lines += 1;
      s.amount += r.remainingAmount;
      if (r.overdueDays > 0) s.overdue += 1;
      s.maxDelay = Math.max(s.maxDelay, r.overdueDays);
      map.set(r.po.supplierId, s);
    }
    return [...map.values()].sort((a, b) => b.overdue - a.overdue || b.amount - a.amount);
  }, [rows]);

  return (
    <>
      <PageHeader title="発注残一覧" description="発注済みで、まだ入荷していない材料の一覧です。分納で残っている分も含みます。納入遅れは仕入先に確認してください。" />
      <StatGrid className="mb-4">
        <Stat label="発注残" value={`${formatNumber(summary.lines)}行`} note={`金額 ${formatYen(summary.amount)}（税抜）`} />
        <Stat label="納入遅れ" value={`${formatNumber(summary.overdue)}行`} tone={summary.overdue > 0 ? "danger" : "default"} note={`金額 ${formatYen(summary.overdueAmount)}（税抜）`} />
        <Stat label="1週間以内に入荷予定" value={`${formatNumber(summary.week)}行`} note="今日から7日後まで" />
        <Stat label="分納で残っている" value={`${formatNumber(summary.partial)}行`} note="一部だけ入荷した明細" />
      </StatGrid>
      {bySupplier.length > 0 && (
        <Panel title="仕入先ごとの発注残" description="押すと、下の一覧をその仕入先に絞り込みます（もう一度押すと解除）" className="mb-4">
          <ul className="grid gap-2 p-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
            {bySupplier.map((s) => {
              const active = selected === s.supplierId;
              return (
                <li key={s.supplierId}>
                  <button
                    type="button"
                    onClick={() => filter.set("supplier", active ? ALL : s.supplierId)}
                    aria-pressed={active}
                    className={cn("flex w-full items-start text-left justify-between gap-3 rounded-md border px-3 py-2 text-sm hover:bg-muted/50", active && "border-primary bg-primary/5")}
                  >
                    <span className="min-w-0">
                      <span className={cn("line-clamp-1", active && "font-medium text-primary")}>{nameById(suppliers, s.supplierId)}</span>
                      <span className="num text-xs text-muted-foreground">
                        {s.lines}行・{formatYen(s.amount)}
                      </span>
                    </span>
                    {s.overdue > 0 ? (
                      <span className="num shrink-0 text-right text-xs font-medium text-red-700">
                        遅れ {s.overdue}行
                        <br />
                        <span className="font-normal">最大 {s.maxDelay}日</span>
                      </span>
                    ) : (
                      <span className="shrink-0 text-xs text-muted-foreground">遅れなし</span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </Panel>
      )}
      <OpenLinesTable csvName="発注残一覧" />
    </>
  );
}
