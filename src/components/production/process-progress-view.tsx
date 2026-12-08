"use client";

import { useMemo } from "react";
import Link from "next/link";
import { DataTable, type DataTableColumn } from "@/components/common/data-table";
import { ALL, FilterSelect } from "@/components/common/filter-select";
import { ProgressBar } from "@/components/common/progress-bar";
import { StatusBadge } from "@/components/common/status-badge";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { useUrlFilters } from "@/hooks/use-url-filters";
import { formatDuration } from "@/lib/calculations/time";
import { formatDateTime, formatNumber, formatPercent } from "@/lib/formatting";
import { PRODUCTION_STATUS, STEP_STATUS } from "@/lib/status";
import { cn } from "@/lib/utils";
import { activeStepRows, type StepRow } from "@/selectors/production-views";
import { useDb, useToday } from "@/stores/db-store";
import type { StepStatus } from "@/types/transactions";

const STEP_STATUSES = Object.keys(STEP_STATUS) as StepStatus[];

interface ProcessCard {
  processId: string;
  name: string;
  planned: number;
  good: number;
  working: number;
  waiting: number;
  delayed: number;
  remainingMinutes: number;
}

export function ProcessProgressView() {
  const today = useToday();
  const rows = useDb((db) => activeStepRows(db, today));
  const processes = useDb((db) => db.processes);
  const employees = useDb((db) => db.employees);
  const { values, set, clear, filtered } = useUrlFilters({ scope: "current", process: ALL, assignee: ALL, status: ALL, delay: ALL });

  // 工程ごとのまとめ（進行中の指示の、その工程の計画数と良品数）
  const cards = useMemo(() => {
    const map = new Map<string, ProcessCard>();
    for (const r of rows) {
      if (r.order.status === "planned") continue;
      const c = map.get(r.step.processId) ?? { processId: r.step.processId, name: r.processName, planned: 0, good: 0, working: 0, waiting: 0, delayed: 0, remainingMinutes: 0 };
      c.planned += r.step.plannedQty;
      c.good += r.step.status === "completed" ? r.step.plannedQty : Math.min(r.step.plannedQty, r.actuals.goodQty);
      if (r.step.status === "in_progress") c.working += 1;
      if (r.isCurrent && r.step.status === "pending") c.waiting += 1;
      if (r.delayed) c.delayed += 1;
      if (r.step.status !== "completed") c.remainingMinutes += Math.max(0, r.step.standardMinutes - r.actuals.workMinutes);
      map.set(r.step.processId, c);
    }
    const order = new Map(processes.map((p) => [p.id, p.sortOrder]));
    return [...map.values()].sort((a, b) => (order.get(a.processId) ?? 0) - (order.get(b.processId) ?? 0));
  }, [rows, processes]);

  const data = useMemo(
    () =>
      rows.filter(
        (r) =>
          (values.scope === ALL || (values.scope === "current" ? r.isCurrent : r.step.status === "in_progress" || r.workingNames.length > 0)) &&
          (values.process === ALL || r.step.processId === values.process) &&
          (values.assignee === ALL || r.step.assigneeId === values.assignee) &&
          (values.status === ALL || r.step.status === values.status) &&
          (values.delay === ALL || r.delayed),
      ),
    [rows, values],
  );

  const usedAssignees = useMemo(() => employees.filter((e) => rows.some((r) => r.step.assigneeId === e.id)), [employees, rows]);
  const usedProcesses = useMemo(() => processes.filter((p) => rows.some((r) => r.step.processId === p.id)).sort((a, b) => a.sortOrder - b.sortOrder), [processes, rows]);

  const columns: DataTableColumn<StepRow>[] = [
    {
      id: "process",
      header: "工程",
      cell: (r) => (
        <div>
          <p className="font-medium">{r.processName}</p>
          <p className="num text-xs text-muted-foreground">
            工程 {r.step.seq}／{r.order.steps.length * 10}
          </p>
        </div>
      ),
      sortValue: (r) => processes.find((p) => p.id === r.step.processId)?.sortOrder ?? 0,
      csv: (r) => r.processName,
    },
    {
      id: "order",
      header: "生産指示・製品",
      cell: (r) => (
        <div className="min-w-0">
          <Link href={`/production/${r.order.id}`} className="num font-medium hover:text-primary hover:underline" onClick={(e) => e.stopPropagation()}>
            {r.order.number}
          </Link>
          <p className="line-clamp-1 text-xs text-muted-foreground">{r.productName}</p>
        </div>
      ),
      sortValue: (r) => r.order.number,
      csvHeader: "指示番号",
      csv: (r) => r.order.number,
    },
    {
      id: "assignee",
      header: "担当",
      cell: (r) => (
        <div>
          <p>{r.assigneeName || <span className="text-muted-foreground">未定</span>}</p>
          {r.workingNames.length > 0 && <p className="text-[11px] font-medium text-indigo-700">作業中：{r.workingNames.join("、")}</p>}
        </div>
      ),
      sortValue: (r) => r.assigneeName,
      hideBelow: "md",
      csv: (r) => r.assigneeName,
    },
    {
      id: "plan",
      header: "予定",
      cell: (r) => (
        <div className={cn("num text-xs whitespace-nowrap", r.delayed ? "font-medium text-red-700" : "text-muted-foreground")}>
          <p>{formatDateTime(r.step.plannedStart)}〜</p>
          <p>
            {formatDateTime(r.step.plannedEnd)}
            {r.delayed && <span className="ml-1">遅れ</span>}
          </p>
        </div>
      ),
      sortValue: (r) => r.step.plannedStart,
      hideBelow: "lg",
      csvHeader: "完了予定",
      csv: (r) => r.step.plannedEnd.replace("T", " "),
    },
    {
      id: "qty",
      header: "良品／計画",
      align: "right",
      cell: (r) => (
        <div className="num whitespace-nowrap">
          <p>
            {formatNumber(r.actuals.goodQty)}
            <span className="text-muted-foreground">／{formatNumber(r.step.plannedQty)}</span>
          </p>
          {r.index > 0 && r.step.status !== "completed" && <p className="text-[11px] text-muted-foreground">着手可能 {formatNumber(Math.max(0, r.availableQty - r.actuals.goodQty - r.actuals.defectQty))}</p>}
        </div>
      ),
      sortValue: (r) => r.actuals.goodQty,
      csvHeader: "良品数",
      csv: (r) => r.actuals.goodQty,
    },
    {
      id: "progress",
      header: "進捗",
      cell: (r) => <ProgressBar value={r.progress} label={`${r.order.number} 工程 ${r.step.seq} ${r.processName} の進捗`} tone={r.order.status === "on_hold" ? "muted" : r.delayed ? "danger" : r.step.status === "completed" ? "success" : "default"} className="w-28" />,
      sortValue: (r) => r.progress,
      csvHeader: "進捗率",
      csv: (r) => formatPercent(r.progress, 0),
    },
    {
      id: "status",
      header: "状態",
      cell: (r) => (
        <div className="flex flex-col items-start gap-1">
          <StatusBadge status={STEP_STATUS[r.step.status]} />
          {r.order.status === "on_hold" || r.order.status === "planned" ? <StatusBadge status={PRODUCTION_STATUS[r.order.status]} className="opacity-80" /> : null}
        </div>
      ),
      sortValue: (r) => STEP_STATUSES.indexOf(r.step.status),
      csv: (r) => STEP_STATUS[r.step.status].label,
    },
    {
      id: "actions",
      header: "",
      align: "right",
      cell: (r) =>
        (r.order.status === "released" || r.order.status === "in_progress") && r.step.status !== "completed" ? (
          <Button asChild size="xs" variant="outline">
            <Link href={`/work-records/entry?production=${r.order.id}&step=${r.step.id}`} onClick={(e) => e.stopPropagation()} aria-label={`${r.order.number} 工程 ${r.step.seq} ${r.processName} の作業実績を登録`}>
              実績
            </Link>
          </Button>
        ) : null,
      csv: false,
    },
  ];

  return (
    <>
      <PageHeader title="工程進捗" description="進行中の生産指示の工程ごとの進み具合です。進捗は良品数 ÷ 計画数。作業実績を登録すると、ここと生産指示の進捗に反映されます。" />
      {cards.length > 0 && (
        <section aria-label="工程ごとの進み具合" className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          {cards.map((c) => {
            const selected = values.process === c.processId;
            return (
              <button
                key={c.processId}
                type="button"
                aria-pressed={selected}
                onClick={() => set("process", selected ? ALL : c.processId)}
                className={cn(
                  "rounded-lg border bg-card p-3 text-left transition-colors hover:border-primary/40 hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                  selected && "border-primary bg-primary/5",
                )}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <p className="font-medium">{c.name}</p>
                  <p className="num text-xs text-muted-foreground">残り工数 {formatDuration(c.remainingMinutes)}</p>
                </div>
                <ProgressBar value={c.planned ? c.good / c.planned : 0} label={`${c.name} の進捗`} className="mt-2" />
                <p className="num mt-1.5 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                  <span>作業中 {c.working}</span>
                  <span>着手待ち {c.waiting}</span>
                  <span className={c.delayed > 0 ? "font-medium text-red-700" : undefined}>遅れ {c.delayed}</span>
                </p>
              </button>
            );
          })}
        </section>
      )}
      <DataTable
        data={data}
        columns={columns}
        getRowId={(r) => r.step.id}
        searchText={(r) => [r.order.number, r.productName, r.processName, r.assigneeName, ...r.workingNames].join(" ")}
        searchPlaceholder="指示番号・製品・工程・担当"
        filters={
          <>
            <FilterSelect
              label="表示"
              value={values.scope}
              onChange={(v) => set("scope", v)}
              allLabel="すべての工程"
              options={[
                { value: "current", label: "今の工程（最初の未完了工程）" },
                { value: "working", label: "作業中の工程" },
              ]}
            />
            <FilterSelect label="工程" value={values.process} onChange={(v) => set("process", v)} options={usedProcesses.map((p) => ({ value: p.id, label: p.name }))} />
            <FilterSelect label="担当" value={values.assignee} onChange={(v) => set("assignee", v)} options={usedAssignees.map((e) => ({ value: e.id, label: e.name }))} />
            <FilterSelect label="状態" value={values.status} onChange={(v) => set("status", v)} options={STEP_STATUSES.map((s) => ({ value: s, label: STEP_STATUS[s].label }))} />
            <FilterSelect label="遅れ" value={values.delay} onChange={(v) => set("delay", v)} options={[{ value: "delayed", label: "完了予定を過ぎている" }]} />
          </>
        }
        filtered={filtered}
        onClearFilters={clear}
        initialSort={{ id: "plan" }}
        rowHref={(r) => `/production/${r.order.id}`}
        rowClassName={(r) => (r.delayed ? "bg-red-50/40" : undefined)}
        empty={{ title: "該当する工程はありません", description: "進行中の生産指示がないか、絞り込みの条件に合う工程がありません。" }}
        csv={{
          fileName: "工程進捗",
          extra: [
            { header: "製品", value: (r) => r.productName },
            { header: "工程番号", value: (r) => r.step.seq },
            { header: "計画数", value: (r) => r.step.plannedQty },
            { header: "不良数", value: (r) => r.actuals.defectQty },
            { header: "実績工数（分）", value: (r) => r.actuals.workMinutes },
            { header: "計画工数（分）", value: (r) => r.step.standardMinutes },
            { header: "開始予定", value: (r) => r.step.plannedStart.replace("T", " ") },
          ],
        }}
      />
    </>
  );
}
