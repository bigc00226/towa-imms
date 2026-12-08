"use client";

import { useMemo } from "react";
import Link from "next/link";
import { Wallet } from "lucide-react";
import { DataTable, type DataTableColumn } from "@/components/common/data-table";
import { ALL, FilterSelect } from "@/components/common/filter-select";
import { Stat, StatGrid } from "@/components/common/stat";
import { StatusBadge } from "@/components/common/status-badge";
import { PageHeader } from "@/components/layout/page-header";
import { SALES_PERIODS, salesPeriodRange } from "@/components/sales/records/sale-list";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useUrlFilters } from "@/hooks/use-url-filters";
import { formatDate, formatDateTime, formatYen } from "@/lib/formatting";
import { PAYMENT_ALLOCATION } from "@/lib/status";
import { cn } from "@/lib/utils";
import { invoiceRows, paymentRows, receivableSummary, type InvoiceRow, type PaymentRow } from "@/selectors/billing-views";
import { monthStart } from "@/selectors/masters";
import { useDb, useToday } from "@/stores/db-store";
import { PAYMENT_METHODS } from "@/types/masters";
import { InvoiceStatusBadges } from "./invoice-list";

export function PaymentList() {
  const today = useToday();
  const rows = useDb((db) => paymentRows(db));
  const invoices = useDb((db) => invoiceRows(db, today));
  const summary = useDb((db) => receivableSummary(db, today));
  const tab = useUrlFilters({ tab: "list" });
  const open = useMemo(() => invoices.filter((r) => r.balance > 0), [invoices]);
  const month = monthStart(today);
  const monthRows = useMemo(() => rows.filter((r) => r.payment.date >= month), [rows, month]);

  return (
    <>
      <PageHeader
        title="入金管理"
        description="顧客からの入金を登録し、請求に消し込みます。先方が差し引いた振込手数料は当社負担として消込に含めます。消し込みきれない額は「未消込」として残り、後から消し込めます。"
        actions={
          <Button asChild size="sm">
            <Link href="/payments/new">
              <Wallet className="size-3.5" />
              入金を登録
            </Link>
          </Button>
        }
      />
      <StatGrid className="mb-4">
        <Stat label="今月の入金" value={formatYen(monthRows.reduce((s, r) => s + r.payment.amount, 0))} note={`${monthRows.length}件・手数料 ${formatYen(monthRows.reduce((s, r) => s + r.payment.fee, 0))}`} />
        <Stat label="未消込の入金" value={formatYen(summary.unallocated)} tone={summary.unallocatedCount > 0 ? "warning" : "default"} note={summary.unallocatedCount > 0 ? `${summary.unallocatedCount}件・請求への消込が必要` : "すべて消し込んでいます"} />
        <Stat label="請求残高" value={formatYen(summary.balance)} note={`${summary.openCount}件の請求（税込）`} />
        <Stat label="期限超過" value={formatYen(summary.overdueAmount)} tone={summary.overdueCount > 0 ? "danger" : "default"} note={`${summary.overdueCount}件`} />
      </StatGrid>
      <Tabs value={tab.values.tab} onValueChange={(v) => tab.set("tab", v)} className="gap-3">
        <TabsList>
          <TabsTrigger value="list">入金一覧</TabsTrigger>
          <TabsTrigger value="open">入金待ちの請求（{open.length}）</TabsTrigger>
        </TabsList>
        <TabsContent value="list">
          <PaymentTable rows={rows} />
        </TabsContent>
        <TabsContent value="open">
          <OpenInvoiceTable rows={open} />
        </TabsContent>
      </Tabs>
    </>
  );
}

function PaymentTable({ rows }: { rows: PaymentRow[] }) {
  const today = useToday();
  const customers = useDb((db) => db.customers);
  const fiscalStart = useDb((db) => db.settings.fiscalYearStartMonth);
  const { values, set, clear, filtered } = useUrlFilters({ period: ALL, from: "", to: "", customer: ALL, filter: ALL, method: ALL });
  const [from, to] = salesPeriodRange(values.period, today, fiscalStart, values.from, values.to);
  const data = useMemo(
    () =>
      rows.filter(
        (r) =>
          r.payment.date >= from &&
          r.payment.date <= to &&
          (values.customer === ALL || r.payment.customerId === values.customer) &&
          (values.method === ALL || r.payment.method === values.method) &&
          (values.filter === ALL || (values.filter === "unallocated" ? r.unallocated > 0 : r.unallocated === 0)),
      ),
    [rows, from, to, values.customer, values.method, values.filter],
  );
  const totals = useMemo(() => data.reduce((t, r) => ({ amount: t.amount + r.payment.amount, fee: t.fee + r.payment.fee, allocated: t.allocated + r.allocated, unallocated: t.unallocated + r.unallocated }), { amount: 0, fee: 0, allocated: 0, unallocated: 0 }), [data]);
  const usedCustomers = useMemo(() => customers.filter((c) => rows.some((r) => r.payment.customerId === c.id)), [customers, rows]);

  const columns: DataTableColumn<PaymentRow>[] = [
    { id: "number", header: "入金番号", cell: (r) => <span className="num font-medium">{r.payment.number}</span>, sortValue: (r) => r.payment.number, className: "w-36" },
    { id: "date", header: "入金日", cell: (r) => <span className="num">{formatDate(r.payment.date)}</span>, sortValue: (r) => `${r.payment.date}${r.payment.number}`, csv: (r) => r.payment.date, className: "w-28" },
    { id: "customer", header: "顧客", cell: (r) => <span className="line-clamp-1">{r.customerName}</span>, sortValue: (r) => r.customerName },
    { id: "amount", header: "入金額", align: "right", cell: (r) => formatYen(r.payment.amount), sortValue: (r) => r.payment.amount, csv: (r) => r.payment.amount },
    { id: "fee", header: "振込手数料", align: "right", cell: (r) => <span className="text-muted-foreground">{r.payment.fee > 0 ? formatYen(r.payment.fee) : "—"}</span>, sortValue: (r) => r.payment.fee, csv: (r) => r.payment.fee, hideBelow: "lg" },
    { id: "allocated", header: "消込額", align: "right", cell: (r) => formatYen(r.allocated), sortValue: (r) => r.allocated, csv: (r) => r.allocated, hideBelow: "md" },
    {
      id: "unallocated",
      header: "未消込",
      align: "right",
      cell: (r) => (r.unallocated > 0 ? <span className="font-medium text-amber-700">{formatYen(r.unallocated)}</span> : <span className="text-muted-foreground">—</span>),
      sortValue: (r) => r.unallocated,
      csv: (r) => r.unallocated,
    },
    { id: "method", header: "入金方法", cell: (r) => <span className="whitespace-nowrap text-muted-foreground">{r.payment.method}</span>, sortValue: (r) => r.payment.method, hideBelow: "xl" },
    { id: "invoices", header: "消込先", cell: (r) => <span className="num line-clamp-1 text-xs text-muted-foreground">{r.invoiceNumbers.join("・") || "—"}</span>, sortValue: (r) => r.invoiceNumbers.join(), csv: (r) => r.invoiceNumbers.join(" "), hideBelow: "lg" },
    { id: "state", header: "状態", cell: (r) => <StatusBadge status={r.unallocated > 0 ? PAYMENT_ALLOCATION.partial : PAYMENT_ALLOCATION.done} />, sortValue: (r) => (r.unallocated > 0 ? 0 : 1), csv: (r) => (r.unallocated > 0 ? "未消込あり" : "消込済み") },
  ];

  return (
    <DataTable
      data={data}
      columns={columns}
      getRowId={(r) => r.payment.id}
      searchText={(r) => [r.payment.number, r.customerName, r.payment.bankAccount, r.payment.note, ...r.invoiceNumbers].join(" ")}
      searchPlaceholder="入金番号・顧客・口座・請求番号・備考"
      filters={
        <>
          <FilterSelect label="入金日" value={values.period} onChange={(v) => set("period", v)} options={SALES_PERIODS} allLabel="全期間" />
          {values.period === "custom" && (
            <span className="flex items-center gap-1">
              <Input type="date" aria-label="期間の開始日" value={values.from} max={values.to || undefined} onChange={(e) => set("from", e.target.value)} className="h-8 w-36 text-[13px]" />
              <span className="text-xs text-muted-foreground">〜</span>
              <Input type="date" aria-label="期間の終了日" value={values.to} min={values.from || undefined} onChange={(e) => set("to", e.target.value)} className="h-8 w-36 text-[13px]" />
            </span>
          )}
          <FilterSelect label="顧客" value={values.customer} onChange={(v) => set("customer", v)} options={usedCustomers.map((c) => ({ value: c.id, label: c.shortName || c.name }))} />
          <FilterSelect
            label="消込"
            value={values.filter}
            onChange={(v) => set("filter", v)}
            options={[
              { value: "unallocated", label: "未消込あり" },
              { value: "allocated", label: "消込済み" },
            ]}
          />
          <FilterSelect label="入金方法" value={values.method} onChange={(v) => set("method", v)} options={PAYMENT_METHODS.map((m) => ({ value: m, label: m }))} />
        </>
      }
      filtered={filtered}
      onClearFilters={clear}
      initialSort={{ id: "date", desc: true }}
      rowHref={(r) => `/payments/${r.payment.id}`}
      empty={{ title: "入金はまだありません", description: "「入金を登録」で入金を登録し、請求に消し込みます。" }}
      footer={
        <div className="flex flex-wrap justify-end gap-x-6 gap-y-1 px-3 py-2 text-xs text-muted-foreground">
          <span>
            入金額 <span className="num font-medium text-foreground">{formatYen(totals.amount)}</span>
          </span>
          <span>
            手数料 <span className="num text-foreground">{formatYen(totals.fee)}</span>
          </span>
          <span>
            消込額 <span className="num text-foreground">{formatYen(totals.allocated)}</span>
          </span>
          <span>
            未消込 <span className={cn("num font-medium", totals.unallocated > 0 ? "text-amber-700" : "text-foreground")}>{formatYen(totals.unallocated)}</span>
          </span>
        </div>
      }
      csv={{
        fileName: "入金一覧",
        extra: [
          { header: "入金口座", value: (r) => r.payment.bankAccount },
          { header: "備考", value: (r) => r.payment.note },
          { header: "登録日時", value: (r) => formatDateTime(r.payment.createdAt) },
        ],
      }}
    />
  );
}

function OpenInvoiceTable({ rows }: { rows: InvoiceRow[] }) {
  const customers = useDb((db) => db.customers);
  const { values, set, clear, filtered } = useUrlFilters({ ocustomer: ALL, ocheck: ALL });
  const data = useMemo(() => rows.filter((r) => (values.ocustomer === ALL || r.invoice.customerId === values.ocustomer) && (values.ocheck === ALL || r.overdue)), [rows, values.ocustomer, values.ocheck]);
  const usedCustomers = useMemo(() => customers.filter((c) => rows.some((r) => r.invoice.customerId === c.id)), [customers, rows]);

  const columns: DataTableColumn<InvoiceRow>[] = [
    {
      id: "number",
      header: "請求番号",
      cell: (r) => (
        <Link href={`/invoices/${r.invoice.id}`} className="num font-medium hover:text-primary hover:underline">
          {r.invoice.number}
        </Link>
      ),
      sortValue: (r) => r.invoice.number,
      className: "w-36",
    },
    { id: "customer", header: "顧客", cell: (r) => <span className="line-clamp-1">{r.customerName}</span>, sortValue: (r) => r.customerName },
    { id: "issueDate", header: "請求日", cell: (r) => <span className="num">{formatDate(r.invoice.issueDate)}</span>, sortValue: (r) => r.invoice.issueDate, hideBelow: "lg", className: "w-28" },
    { id: "total", header: "請求額", align: "right", cell: (r) => formatYen(r.invoice.total), sortValue: (r) => r.invoice.total, hideBelow: "md" },
    { id: "balance", header: "残高", align: "right", cell: (r) => <span className={cn("font-medium", r.overdue && "text-red-700")}>{formatYen(r.balance)}</span>, sortValue: (r) => r.balance },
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
      className: "w-28",
    },
    { id: "status", header: "状態", cell: (r) => <InvoiceStatusBadges row={r} />, sortValue: (r) => r.status, hideBelow: "md" },
    {
      id: "action",
      header: "操作",
      headerClassName: "text-right",
      className: "w-32 text-right",
      cell: (r) => (
        <Button asChild size="xs" variant={r.overdue ? "default" : "outline"}>
          <Link href={`/payments/new?customer=${r.invoice.customerId}&invoice=${r.invoice.id}`} aria-label={`${r.invoice.number} の入金を登録`}>
            <Wallet className="size-3.5" />
            入金を登録
          </Link>
        </Button>
      ),
    },
  ];

  return (
    <DataTable
      data={data}
      columns={columns}
      getRowId={(r) => r.invoice.id}
      searchText={(r) => [r.invoice.number, r.customerName, r.customerCode].join(" ")}
      searchPlaceholder="請求番号・顧客名"
      filters={
        <>
          <FilterSelect label="顧客" value={values.ocustomer} onChange={(v) => set("ocustomer", v)} options={usedCustomers.map((c) => ({ value: c.id, label: c.shortName || c.name }))} />
          <FilterSelect label="確認" value={values.ocheck} onChange={(v) => set("ocheck", v)} options={[{ value: "overdue", label: "期限超過だけ" }]} />
        </>
      }
      filtered={filtered}
      onClearFilters={clear}
      initialSort={{ id: "dueDate" }}
      rowHref={(r) => `/invoices/${r.invoice.id}`}
      empty={{ title: "入金待ちの請求はありません", description: "請求はすべて入金済みです。" }}
      csv={{ fileName: "入金待ちの請求", extra: [{ header: "入金済み", value: (r) => r.paid }] }}
    />
  );
}
