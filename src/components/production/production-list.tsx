"use client";

import { useMemo } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import { DataTable, type DataTableColumn } from "@/components/common/data-table";
import { ALL, FilterSelect } from "@/components/common/filter-select";
import { ProgressBar } from "@/components/common/progress-bar";
import { Stat, StatGrid } from "@/components/common/stat";
import { StatusBadge } from "@/components/common/status-badge";
import { PageHeader } from "@/components/layout/page-header";
import { nameById } from "@/components/masters/options";
import { Button } from "@/components/ui/button";
import { useUrlFilters } from "@/hooks/use-url-filters";
import { addDaysISO, daysBetween } from "@/lib/dates";
import { formatDate, formatDateTime, formatNumber, formatPercent } from "@/lib/formatting";
import { PRIORITY, PRODUCTION_STATUS } from "@/lib/status";
import { cn } from "@/lib/utils";
import { monthStart } from "@/selectors/masters";
import { isOpenProduction, productionOrderRows, type ProductionOrderRow } from "@/selectors/production-views";
import { useDb, useToday } from "@/stores/db-store";
import type { Priority, ProductionStatus } from "@/types/transactions";

const STATUSES = Object.keys(PRODUCTION_STATUS) as ProductionStatus[];
const PRIORITIES = Object.keys(PRIORITY) as Priority[];
const OPEN = "open";

/** 完了予定日（過ぎたら赤、3日以内は黄色。文字でも示す） */
export function ProductionDue({ row, today }: { row: ProductionOrderRow; today: string }) {
  const open = isOpenProduction(row.order);
  const days = daysBetween(today, row.order.plannedEnd);
  return (
    <span className={cn("num whitespace-nowrap", row.delayed && "font-medium text-red-700", open && !row.delayed && days <= 3 && "font-medium text-amber-700")}>
      {formatDate(row.order.plannedEnd)}
      {row.delayed ? <span className="ml-1 text-[11px]">遅れ</span> : open && days <= 3 && <span className="ml-1 text-[11px]">{days === 0 ? "今日" : `あと${days}日`}</span>}
    </span>
  );
}

export function ProductionList() {
  const today = useToday();
  const rows = useDb((db) => productionOrderRows(db, today));
  const products = useDb((db) => db.products);
  const employees = useDb((db) => db.employees);
  const departments = useDb((db) => db.departments);
  const { values, set, clear, filtered } = useUrlFilters({ status: OPEN, priority: ALL, product: ALL, manager: ALL, filter: ALL, link: ALL });

  const data = useMemo(
    () =>
      rows.filter(
        (r) =>
          (values.status === ALL || (values.status === OPEN ? isOpenProduction(r.order) : r.order.status === values.status)) &&
          (values.priority === ALL || r.order.priority === values.priority) &&
          (values.product === ALL || r.order.productId === values.product) &&
          (values.manager === ALL || r.order.managerId === values.manager) &&
          (values.link === ALL || (values.link === "order" ? !!r.order.salesOrderId : !r.order.salesOrderId)) &&
          (values.filter === ALL ||
            (values.filter === "delayed" && r.delayed) ||
            (values.filter === "due3" && isOpenProduction(r.order) && !r.delayed && r.order.plannedEnd <= addDaysISO(today, 3)) ||
            (values.filter === "receivable" && r.receivableQty > 0) ||
            (values.filter === "unissued" && isOpenProduction(r.order) && r.order.status !== "on_hold" && !r.materialIssued)),
      ),
    [rows, values, today],
  );

  const summary = useMemo(() => {
    const month = monthStart(today);
    return {
      inProgress: rows.filter((r) => r.order.status === "in_progress").length,
      released: rows.filter((r) => r.order.status === "released").length,
      planned: rows.filter((r) => r.order.status === "planned").length,
      delayed: rows.filter((r) => r.delayed).length,
      onHold: rows.filter((r) => r.order.status === "on_hold").length,
      completedMonth: rows.filter((r) => r.order.status === "completed" && (r.order.completedAt ?? "").slice(0, 10) >= month).length,
      receivable: rows.filter((r) => r.receivableQty > 0).length,
    };
  }, [rows, today]);

  const columns: DataTableColumn<ProductionOrderRow>[] = [
    {
      id: "number",
      header: "指示番号",
      cell: (r) => (
        <Link href={`/production/${r.order.id}`} className="num font-medium hover:text-primary hover:underline" onClick={(e) => e.stopPropagation()}>
          {r.order.number}
        </Link>
      ),
      sortValue: (r) => r.order.number,
      className: "w-32",
    },
    {
      id: "product",
      header: "製品・受注",
      cell: (r) => (
        <div className="min-w-0">
          <p className="line-clamp-1 font-medium">{r.productName}</p>
          <p className="line-clamp-1 text-xs text-muted-foreground">
            {r.salesOrderNumber ? (
              <>
                <span className="num">{r.salesOrderNumber}</span>・{r.customerName}
              </>
            ) : (
              "見込生産"
            )}
          </p>
        </div>
      ),
      sortValue: (r) => r.productName,
      csvHeader: "製品",
      csv: (r) => r.productName,
    },
    {
      id: "quantity",
      header: "完成／数量",
      align: "right",
      cell: (r) => (
        <span className="num whitespace-nowrap">
          {formatNumber(r.completedQty)}
          <span className="text-muted-foreground">／{formatNumber(r.order.quantity)}</span>
        </span>
      ),
      sortValue: (r) => r.order.quantity,
      csvHeader: "生産数量",
      csv: (r) => r.order.quantity,
    },
    {
      id: "progress",
      header: "進捗",
      cell: (r) => (
        <div className="w-32">
          <ProgressBar value={r.progress} label={`${r.order.number} の進捗`} tone={r.order.status === "on_hold" || r.order.status === "cancelled" ? "muted" : r.delayed ? "danger" : r.order.status === "completed" ? "success" : "default"} />
          <p className="mt-0.5 line-clamp-1 text-[11px] text-muted-foreground">{r.currentProcessName ? `${r.currentProcessName}` : r.order.status === "completed" ? "全工程完了" : "—"}</p>
        </div>
      ),
      sortValue: (r) => r.progress,
      csvHeader: "進捗率",
      csv: (r) => formatPercent(r.progress, 0),
    },
    { id: "start", header: "開始予定", cell: (r) => <span className="num">{formatDate(r.order.plannedStart)}</span>, sortValue: (r) => r.order.plannedStart, hideBelow: "lg" },
    { id: "end", header: "完了予定", cell: (r) => <ProductionDue row={r} today={today} />, sortValue: (r) => r.order.plannedEnd, hideBelow: "md", csv: (r) => r.order.plannedEnd },
    { id: "due", header: "納期", cell: (r) => <span className="num text-muted-foreground">{r.dueDate ? formatDate(r.dueDate) : "—"}</span>, sortValue: (r) => r.dueDate, hideBelow: "xl", csvHeader: "受注の確定納期", csv: (r) => r.dueDate ?? "" },
    { id: "priority", header: "優先度", cell: (r) => <StatusBadge status={PRIORITY[r.order.priority]} />, sortValue: (r) => PRIORITIES.indexOf(r.order.priority), hideBelow: "sm", csv: (r) => PRIORITY[r.order.priority].label },
    { id: "status", header: "状態", cell: (r) => <StatusBadge status={PRODUCTION_STATUS[r.order.status]} />, sortValue: (r) => STATUSES.indexOf(r.order.status), csv: (r) => PRODUCTION_STATUS[r.order.status].label },
  ];

  const usedProducts = useMemo(() => products.filter((p) => rows.some((r) => r.order.productId === p.id)), [products, rows]);
  const usedManagers = useMemo(() => employees.filter((e) => rows.some((r) => r.order.managerId === e.id)), [employees, rows]);

  const newHref = values.product !== ALL ? `/production/new?product=${values.product}` : "/production/new";

  return (
    <>
      <PageHeader
        title="生産指示"
        description="製造指示を登録・管理します。受注から作るときは、受注の詳細画面の明細にある「生産指示」から開くと、製品と数量が入った状態で始められます。"
        actions={
          <Button asChild size="sm">
            <Link href={newHref}>
              <Plus className="size-4" />
              新規登録
            </Link>
          </Button>
        }
      />
      <StatGrid className="mb-4">
        <Stat label="生産中" value={`${formatNumber(summary.inProgress)}件`} note={`指示済み（未着手） ${formatNumber(summary.released)}件・計画 ${formatNumber(summary.planned)}件`} />
        <Stat label="完了予定を過ぎた指示" value={`${formatNumber(summary.delayed)}件`} tone={summary.delayed > 0 ? "danger" : "default"} note="完了予定日を過ぎて完了していないもの" />
        <Stat label="完成入庫待ち" value={`${formatNumber(summary.receivable)}件`} tone={summary.receivable > 0 ? "warning" : "default"} note="最終工程の良品があり、まだ入庫していない指示" />
        <Stat label="今月の完了" value={`${formatNumber(summary.completedMonth)}件`} note={summary.onHold > 0 ? `中断中 ${formatNumber(summary.onHold)}件` : "中断中の指示はありません"} />
      </StatGrid>
      <DataTable
        data={data}
        columns={columns}
        getRowId={(r) => r.order.id}
        searchText={(r) => [r.order.number, r.productName, r.productCode, r.salesOrderNumber, r.customerName, r.order.note, r.managerName].join(" ")}
        searchPlaceholder="指示番号・製品・受注番号・顧客"
        filters={
          <>
            <FilterSelect
              label="状態"
              value={values.status}
              onChange={(v) => set("status", v)}
              options={[{ value: OPEN, label: "進行中（完了・取消以外）" }, ...STATUSES.map((s) => ({ value: s, label: PRODUCTION_STATUS[s].label }))]}
            />
            <FilterSelect
              label="確認"
              value={values.filter}
              onChange={(v) => set("filter", v)}
              options={[
                { value: "delayed", label: "完了予定を過ぎている" },
                { value: "due3", label: "完了予定が3日以内" },
                { value: "receivable", label: "完成入庫待ち" },
                { value: "unissued", label: "材料が未出庫" },
              ]}
            />
            <FilterSelect label="優先度" value={values.priority} onChange={(v) => set("priority", v)} options={PRIORITIES.map((p) => ({ value: p, label: PRIORITY[p].label }))} />
            <FilterSelect
              label="手配元"
              value={values.link}
              onChange={(v) => set("link", v)}
              options={[
                { value: "order", label: "受注" },
                { value: "stock", label: "見込生産" },
              ]}
            />
            <FilterSelect label="製品" value={values.product} onChange={(v) => set("product", v)} options={usedProducts.map((p) => ({ value: p.id, label: `${p.name}（${p.code}）`, group: p.category || "その他" }))} />
            <FilterSelect label="生産担当" value={values.manager} onChange={(v) => set("manager", v)} options={usedManagers.map((e) => ({ value: e.id, label: e.name }))} />
          </>
        }
        filtered={filtered}
        onClearFilters={clear}
        initialSort={{ id: "number", desc: true }}
        rowHref={(r) => `/production/${r.order.id}`}
        rowClassName={(r) => (r.order.status === "cancelled" ? "text-muted-foreground" : r.delayed ? "bg-red-50/40" : undefined)}
        empty={{
          title: values.status === OPEN && !filtered ? "進行中の生産指示はありません" : "生産指示はまだありません",
          description: "「新規登録」から生産指示を登録してください。",
          action: (
            <Button asChild size="sm">
              <Link href="/production/new">生産指示を登録する</Link>
            </Button>
          ),
        }}
        csv={{
          fileName: "生産指示一覧",
          extra: [
            { header: "製品コード", value: (r) => r.productCode },
            { header: "受注番号", value: (r) => r.salesOrderNumber },
            { header: "顧客", value: (r) => r.customerName },
            { header: "完成入庫数", value: (r) => r.completedQty },
            { header: "不良数", value: (r) => r.defectQty },
            { header: "計画工数（分）", value: (r) => r.standardMinutes },
            { header: "実績工数（分）", value: (r) => r.actualMinutes },
            { header: "担当部署", value: (r) => nameById(departments, r.order.departmentId) },
            { header: "生産担当", value: (r) => r.managerName },
            { header: "備考", value: (r) => r.order.note },
            { header: "登録日時", value: (r) => formatDateTime(r.order.createdAt) },
            { header: "更新日時", value: (r) => formatDateTime(r.order.updatedAt) },
          ],
        }}
      />
    </>
  );
}
