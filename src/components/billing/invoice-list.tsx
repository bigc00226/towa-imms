"use client";

import { useMemo } from "react";
import Link from "next/link";
import { FilePlus2 } from "lucide-react";
import { DataTable, type DataTableColumn } from "@/components/common/data-table";
import { ALL, FilterSelect } from "@/components/common/filter-select";
import { Stat, StatGrid } from "@/components/common/stat";
import { StatusBadge } from "@/components/common/status-badge";
import { PageHeader } from "@/components/layout/page-header";
import { SALES_PERIODS, salesPeriodRange } from "@/components/sales/records/sale-list";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useUrlFilters } from "@/hooks/use-url-filters";
import { formatDate, formatDateTime, formatYen } from "@/lib/formatting";
import { INVOICE_STATUS } from "@/lib/status";
import { cn } from "@/lib/utils";
import { invoiceRows, receivableSummary, type InvoiceRow } from "@/selectors/billing-views";
import { monthStart } from "@/selectors/masters";
import { useDb, useToday } from "@/stores/db-store";

/** 請求の状態のバッジ（期限超過は状態とは別に表示する） */
export function InvoiceStatusBadges({ row }: { row: Pick<InvoiceRow, "status" | "overdue"> }) {
  return (
    <span className="inline-flex flex-wrap gap-1">
      <StatusBadge status={INVOICE_STATUS[row.status]} />
      {row.overdue && <StatusBadge status={INVOICE_STATUS.overdue} />}
    </span>
  );
}

const STATUS_FILTER = [
  { value: "active", label: "取消以外" },
  { value: "unpaid", label: "未入金・一部入金" },
  { value: "overdue", label: "期限超過" },
  { value: "paid", label: "入金済み" },
  { value: "cancelled", label: "取消" },
];

export function InvoiceList() {
  const today = useToday();
  const rows = useDb((db) => invoiceRows(db, today));
  const summary = useDb((db) => receivableSummary(db, today));
  const customers = useDb((db) => db.customers);
  const fiscalStart = useDb((db) => db.settings.fiscalYearStartMonth);
  // ダッシュボードからは ?filter=unpaid、顧客の詳細からは ?customer= で開く
  const { values, set, clear, filtered } = useUrlFilters({ filter: "active", period: ALL, from: "", to: "", customer: ALL });
  const [from, to] = salesPeriodRange(values.period, today, fiscalStart, values.from, values.to);

  const month = monthStart(today);
  const monthBilled = useMemo(() => rows.filter((r) => r.invoice.state === "issued" && r.invoice.issueDate >= month), [rows, month]);

  const data = useMemo(
    () =>
      rows.filter((r) => {
        const st = r.invoice.state;
        const statusOk =
          values.filter === ALL ||
          (values.filter === "active" && st !== "cancelled") ||
          (values.filter === "unpaid" && r.balance > 0) ||
          (values.filter === "overdue" && r.overdue) ||
          (values.filter === "paid" && r.status === "paid") ||
          (values.filter === "cancelled" && st === "cancelled");
        return statusOk && r.invoice.issueDate >= from && r.invoice.issueDate <= to && (values.customer === ALL || r.invoice.customerId === values.customer);
      }),
    [rows, values.filter, values.customer, from, to],
  );
  const totals = useMemo(() => data.filter((r) => r.invoice.state === "issued").reduce((t, r) => ({ total: t.total + r.invoice.total, paid: t.paid + r.paid, balance: t.balance + r.balance }), { total: 0, paid: 0, balance: 0 }), [data]);
  const usedCustomers = useMemo(() => customers.filter((c) => rows.some((r) => r.invoice.customerId === c.id)), [customers, rows]);

  const columns: DataTableColumn<InvoiceRow>[] = [
    { id: "number", header: "請求番号", cell: (r) => <span className="num font-medium">{r.invoice.number}</span>, sortValue: (r) => r.invoice.number, className: "w-36" },
    { id: "issueDate", header: "請求日", cell: (r) => <span className="num">{formatDate(r.invoice.issueDate)}</span>, sortValue: (r) => `${r.invoice.issueDate}${r.invoice.number}`, csv: (r) => r.invoice.issueDate, className: "w-28" },
    { id: "closingDate", header: "締日", cell: (r) => <span className="num text-muted-foreground">{formatDate(r.invoice.closingDate)}</span>, sortValue: (r) => r.invoice.closingDate, csv: (r) => r.invoice.closingDate, hideBelow: "xl", className: "w-28" },
    { id: "customer", header: "顧客", cell: (r) => <span className="line-clamp-1">{r.customerName}</span>, sortValue: (r) => r.customerName },
    { id: "total", header: "請求額（税込）", align: "right", cell: (r) => <span className={cn(r.invoice.state === "cancelled" && "text-muted-foreground line-through")}>{formatYen(r.invoice.total)}</span>, sortValue: (r) => r.invoice.total, csv: (r) => r.invoice.total },
    { id: "paid", header: "入金済み", align: "right", cell: (r) => <span className="text-muted-foreground">{formatYen(r.paid)}</span>, sortValue: (r) => r.paid, csv: (r) => r.paid, hideBelow: "lg" },
    { id: "balance", header: "残高", align: "right", cell: (r) => <span className={cn("font-medium", r.overdue && "text-red-700")}>{formatYen(r.balance)}</span>, sortValue: (r) => r.balance, csv: (r) => r.balance },
    {
      id: "dueDate",
      header: "支払期限",
      cell: (r) => (
        <div className="leading-tight">
          <p className={cn("num", r.overdue && "font-medium text-red-700")}>{formatDate(r.invoice.dueDate)}</p>
          {r.overdue && <p className="text-[11px] text-red-700">{r.overdueDays}日超過</p>}
        </div>
      ),
      sortValue: (r) => r.invoice.dueDate,
      csv: (r) => r.invoice.dueDate,
      hideBelow: "md",
      className: "w-28",
    },
    { id: "status", header: "状態", cell: (r) => <InvoiceStatusBadges row={r} />, sortValue: (r) => (r.overdue ? "0" : r.status), csv: (r) => `${INVOICE_STATUS[r.status].label}${r.overdue ? "（期限超過）" : ""}` },
  ];

  return (
    <>
      <PageHeader
        title="請求管理"
        description="締日ごとに未請求の売上をまとめて請求書を作り、入金の消込で残高を管理します。支払期限を過ぎて残高のある請求は「期限超過」になります。"
        actions={
          <Button asChild size="sm">
            <Link href="/invoices/new">
              <FilePlus2 className="size-3.5" />
              請求書を作成
            </Link>
          </Button>
        }
      />
      <StatGrid className="mb-4">
        <Stat label="請求残高" value={formatYen(summary.balance)} note={`${summary.openCount}件の請求（税込）`} />
        <Stat label="期限超過" value={formatYen(summary.overdueAmount)} tone={summary.overdueCount > 0 ? "danger" : "default"} note={summary.overdueCount > 0 ? `${summary.overdueCount}件・入金の確認が必要です` : "期限を過ぎた請求はありません"} />
        <Stat label="今月の請求額" value={formatYen(monthBilled.reduce((s, r) => s + r.invoice.total, 0))} note={`${monthBilled.length}件（税込）`} />
        <Stat
          label="未請求の売上"
          value={formatYen(summary.unbilledTotal)}
          note={
            <Link href="/invoices/new" className="hover:text-primary hover:underline">
              {summary.unbilledCount}件（税込）・請求書を作る
            </Link>
          }
        />
      </StatGrid>
      <DataTable
        data={data}
        columns={columns}
        getRowId={(r) => r.invoice.id}
        searchText={(r) => [r.invoice.number, r.customerName, r.customerCode].join(" ")}
        searchPlaceholder="請求番号・顧客名・顧客コード"
        filters={
          <>
            <FilterSelect label="状態" value={values.filter} onChange={(v) => set("filter", v)} options={STATUS_FILTER} allLabel="すべて" />
            <FilterSelect label="請求日" value={values.period} onChange={(v) => set("period", v)} options={SALES_PERIODS} allLabel="全期間" />
            {values.period === "custom" && (
              <span className="flex items-center gap-1">
                <Input type="date" aria-label="期間の開始日" value={values.from} max={values.to || undefined} onChange={(e) => set("from", e.target.value)} className="h-8 w-36 text-[13px]" />
                <span className="text-xs text-muted-foreground">〜</span>
                <Input type="date" aria-label="期間の終了日" value={values.to} min={values.from || undefined} onChange={(e) => set("to", e.target.value)} className="h-8 w-36 text-[13px]" />
              </span>
            )}
            <FilterSelect label="顧客" value={values.customer} onChange={(v) => set("customer", v)} options={usedCustomers.map((c) => ({ value: c.id, label: c.shortName || c.name }))} />
          </>
        }
        filtered={filtered}
        onClearFilters={clear}
        initialSort={{ id: "issueDate", desc: true }}
        rowHref={(r) => `/invoices/${r.invoice.id}`}
        empty={{ title: "請求はまだありません", description: "「請求書を作成」で、締日までの未請求の売上から請求書を作ります。" }}
        footer={
          <div className="flex flex-wrap justify-end gap-x-6 gap-y-1 px-3 py-2 text-xs text-muted-foreground">
            <span>
              請求額 <span className="num font-medium text-foreground">{formatYen(totals.total)}</span>
            </span>
            <span>
              入金済み <span className="num text-foreground">{formatYen(totals.paid)}</span>
            </span>
            <span>
              残高 <span className="num font-medium text-foreground">{formatYen(totals.balance)}</span>
            </span>
            <span>（取消を除く）</span>
          </div>
        }
        csv={{
          fileName: "請求一覧",
          extra: [
            { header: "顧客コード", value: (r) => r.customerCode },
            { header: "小計（税抜）", value: (r) => r.invoice.subtotal },
            { header: "消費税", value: (r) => r.invoice.tax },
            { header: "税率", value: (r) => r.invoice.taxRate },
            { header: "売上件数", value: (r) => r.invoice.saleIds.length },
            { header: "最終入金日", value: (r) => r.lastPaidAt ?? "" },
            { header: "登録日時", value: (r) => formatDateTime(r.invoice.createdAt) },
          ],
        }}
      />
    </>
  );
}
