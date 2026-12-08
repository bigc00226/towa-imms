"use client";

import { useMemo } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import { DataTable, type DataTableColumn } from "@/components/common/data-table";
import { ALL, FilterSelect } from "@/components/common/filter-select";
import { Stat, StatGrid } from "@/components/common/stat";
import { StatusBadge } from "@/components/common/status-badge";
import { PageHeader } from "@/components/layout/page-header";
import { nameById } from "@/components/masters/options";
import { Button } from "@/components/ui/button";
import { useUrlFilters } from "@/hooks/use-url-filters";
import { addDaysISO, daysBetween } from "@/lib/dates";
import { formatDate, formatDateTime, formatNumber, formatPercent, formatYen } from "@/lib/formatting";
import { SALES_ORDER_STATUS } from "@/lib/status";
import { cn } from "@/lib/utils";
import { monthStart } from "@/selectors/masters";
import { salesOrderRows, type SalesOrderRow } from "@/selectors/sales";
import { useDb, useToday } from "@/stores/db-store";
import type { SalesOrderStatus } from "@/types/transactions";

const STATUSES = Object.keys(SALES_ORDER_STATUS) as SalesOrderStatus[];
const OPEN = "open";
const isOpenStatus = (s: SalesOrderStatus) => s !== "shipped" && s !== "completed" && s !== "cancelled";

/** 納期の表示（遅延は赤、3日以内は黄色。色に頼らず文字でも示す） */
export function DueDate({ row, today }: { row: SalesOrderRow; today: string }) {
  if (!row.nextDue) return <span className="text-muted-foreground">—</span>;
  const days = daysBetween(today, row.nextDue);
  return (
    <span className={cn("num whitespace-nowrap", row.delayed && "font-medium text-red-700", !row.delayed && days <= 3 && "font-medium text-amber-700")}>
      {formatDate(row.nextDue)}
      {row.delayed ? <span className="ml-1 text-[11px]">遅延</span> : days <= 3 && <span className="ml-1 text-[11px]">{days === 0 ? "今日" : `あと${days}日`}</span>}
    </span>
  );
}

export function OrderList() {
  const today = useToday();
  const rows = useDb((db) => salesOrderRows(db, today));
  const customers = useDb((db) => db.customers);
  const employees = useDb((db) => db.employees);
  const products = useDb((db) => db.products);
  const { values, set, clear, filtered } = useUrlFilters({ status: ALL, customer: ALL, rep: ALL, product: ALL, filter: ALL });

  const data = useMemo(
    () =>
      rows.filter(
        (r) =>
          (values.status === ALL || (values.status === OPEN ? isOpenStatus(r.status) : r.status === values.status)) &&
          (values.customer === ALL || r.order.customerId === values.customer) &&
          (values.rep === ALL || r.order.salesRepId === values.rep) &&
          (values.product === ALL || r.order.lines.some((l) => l.productId === values.product)) &&
          (values.filter === ALL ||
            (values.filter === "delayed" && r.delayed) ||
            (values.filter === "due3" && !!r.nextDue && !r.delayed && r.nextDue <= addDaysISO(today, 3))),
      ),
    [rows, values, today],
  );

  const summary = useMemo(() => {
    const open = rows.filter((r) => isOpenStatus(r.status));
    const month = monthStart(today);
    const thisMonth = rows.filter((r) => !r.order.cancelled && r.order.orderDate >= month && r.order.orderDate <= today);
    const backlog = open.reduce((s, r) => s + r.openAmount, 0);
    return {
      open: open.length,
      backlog,
      month: thisMonth.length,
      monthAmount: thisMonth.reduce((s, r) => s + r.totals.subtotal, 0),
      delayed: rows.filter((r) => r.delayed).length,
      ready: rows.filter((r) => r.status === "ready").length,
    };
  }, [rows, today]);

  const customerName = (r: SalesOrderRow) => nameById(customers, r.order.customerId);
  const items = (r: SalesOrderRow) => r.order.lines.map((l) => l.itemName).join("、");

  const columns: DataTableColumn<SalesOrderRow>[] = [
    {
      id: "number",
      header: "受注番号",
      cell: (r) => (
        <Link href={`/orders/${r.order.id}`} className="num font-medium hover:text-primary hover:underline" onClick={(e) => e.stopPropagation()}>
          {r.order.number}
        </Link>
      ),
      sortValue: (r) => r.order.number,
      className: "w-32",
    },
    { id: "orderDate", header: "受注日", cell: (r) => <span className="num">{formatDate(r.order.orderDate)}</span>, sortValue: (r) => r.order.orderDate, className: "w-28", hideBelow: "sm" },
    {
      id: "customer",
      header: "顧客・品目",
      cell: (r) => (
        <div className="min-w-0">
          <p className="line-clamp-1 font-medium">{customerName(r)}</p>
          <p className="line-clamp-1 text-xs text-muted-foreground">
            {r.order.lines[0]?.itemName}
            {r.order.lines.length > 1 && ` ほか${r.order.lines.length - 1}件`}
          </p>
        </div>
      ),
      sortValue: customerName,
      csvHeader: "顧客",
      csv: customerName,
    },
    { id: "po", header: "客先注文番号", cell: (r) => <span className="num text-xs">{r.order.customerPoNumber || "—"}</span>, sortValue: (r) => r.order.customerPoNumber, hideBelow: "xl" },
    { id: "rep", header: "営業担当", cell: (r) => nameById(employees, r.order.salesRepId) || "—", sortValue: (r) => nameById(employees, r.order.salesRepId), hideBelow: "lg" },
    { id: "amount", header: "金額（税抜）", align: "right", cell: (r) => formatYen(r.totals.subtotal), sortValue: (r) => r.totals.subtotal },
    { id: "due", header: "次の納期", cell: (r) => <DueDate row={r} today={today} />, sortValue: (r) => r.nextDue, hideBelow: "md", csv: (r) => r.nextDue ?? "" },
    {
      id: "shipped",
      header: "出荷",
      align: "right",
      cell: (r) => <span className="num text-xs text-muted-foreground">{r.order.cancelled ? "—" : formatPercent(r.orderedQty ? r.shippedQty / r.orderedQty : 0, 0)}</span>,
      sortValue: (r) => (r.orderedQty ? r.shippedQty / r.orderedQty : 0),
      hideBelow: "lg",
      csvHeader: "出荷済の割合（%）",
      csv: (r) => Math.round((r.orderedQty ? r.shippedQty / r.orderedQty : 0) * 100),
    },
    { id: "status", header: "状態", cell: (r) => <StatusBadge status={SALES_ORDER_STATUS[r.status]} />, sortValue: (r) => STATUSES.indexOf(r.status), csv: (r) => SALES_ORDER_STATUS[r.status].label },
  ];

  const usedCustomers = useMemo(() => customers.filter((c) => rows.some((r) => r.order.customerId === c.id)), [customers, rows]);
  const usedReps = useMemo(() => employees.filter((e) => rows.some((r) => r.order.salesRepId === e.id)), [employees, rows]);
  const usedProducts = useMemo(() => products.filter((p) => rows.some((r) => r.order.lines.some((l) => l.productId === p.id))), [products, rows]);

  return (
    <>
      <PageHeader
        title="受注管理"
        description="受注の登録・変更、在庫の引当、納期と出荷の状況を管理します。見積からの受注は、見積の詳細画面の「受注に変換」で登録します。"
        actions={
          <Button asChild size="sm">
            <Link href={values.customer !== ALL ? `/orders/new?customer=${values.customer}` : "/orders/new"}>
              <Plus className="size-4" />
              新規登録
            </Link>
          </Button>
        }
      />
      <StatGrid className="mb-4">
        <Stat label="出荷待ち・進行中の受注" value={`${formatNumber(summary.open)}件`} note={`受注残（未出荷分） ${formatYen(summary.backlog)}（税抜）`} />
        <Stat label="今月の受注" value={`${formatNumber(summary.month)}件`} note={`金額 ${formatYen(summary.monthAmount)}（税抜）`} />
        <Stat label="納期遅延" value={`${formatNumber(summary.delayed)}件`} tone={summary.delayed > 0 ? "danger" : "default"} note="確定納期を過ぎて出荷が終わっていない受注" />
        <Stat label="出荷待ち" value={`${formatNumber(summary.ready)}件`} note="全数を在庫で引き当て済みの受注" />
      </StatGrid>
      <DataTable
        data={data}
        columns={columns}
        getRowId={(r) => r.order.id}
        searchText={(r) => [r.order.number, customerName(r), r.order.customerPoNumber, items(r), r.order.note, nameById(employees, r.order.salesRepId)].join(" ")}
        searchPlaceholder="受注番号・顧客・客先注文番号・品名"
        filters={
          <>
            <FilterSelect
              label="状態"
              value={values.status}
              onChange={(v) => set("status", v)}
              options={[{ value: OPEN, label: "未完了（出荷が終わっていない）" }, ...STATUSES.map((s) => ({ value: s, label: SALES_ORDER_STATUS[s].label }))]}
            />
            <FilterSelect
              label="納期"
              value={values.filter}
              onChange={(v) => set("filter", v)}
              options={[
                { value: "delayed", label: "遅延している" },
                { value: "due3", label: "3日以内" },
              ]}
            />
            <FilterSelect label="顧客" value={values.customer} onChange={(v) => set("customer", v)} options={usedCustomers.map((c) => ({ value: c.id, label: c.name }))} />
            <FilterSelect label="製品" value={values.product} onChange={(v) => set("product", v)} options={usedProducts.map((p) => ({ value: p.id, label: `${p.name}（${p.code}）`, group: p.category || "その他" }))} />
            <FilterSelect label="営業担当" value={values.rep} onChange={(v) => set("rep", v)} options={usedReps.map((e) => ({ value: e.id, label: e.name }))} />
          </>
        }
        filtered={filtered}
        onClearFilters={clear}
        initialSort={{ id: "number", desc: true }}
        rowHref={(r) => `/orders/${r.order.id}`}
        rowClassName={(r) => (r.order.cancelled ? "text-muted-foreground" : r.delayed ? "bg-red-50/40" : undefined)}
        empty={{
          title: "受注はまだありません",
          description: "見積から変換するか、「新規登録」から受注を登録してください。",
          action: (
            <Button asChild size="sm">
              <Link href="/orders/new">受注を登録する</Link>
            </Button>
          ),
        }}
        csv={{
          fileName: "受注一覧",
          extra: [
            { header: "品目", value: items },
            { header: "消費税", value: (r) => r.totals.tax },
            { header: "合計（税込）", value: (r) => r.totals.total },
            { header: "粗利", value: (r) => r.totals.grossProfit },
            { header: "生産担当", value: (r) => nameById(employees, r.order.productionManagerId) },
            { header: "納入先", value: (r) => r.order.deliveryPlace },
            { header: "取消理由", value: (r) => r.order.cancelReason },
            { header: "登録日時", value: (r) => formatDateTime(r.order.createdAt) },
            { header: "更新日時", value: (r) => formatDateTime(r.order.updatedAt) },
          ],
        }}
      />
    </>
  );
}
