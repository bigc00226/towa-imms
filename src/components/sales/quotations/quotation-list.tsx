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
import { QUOTATION_STATUS } from "@/lib/status";
import { cn } from "@/lib/utils";
import { monthStart } from "@/selectors/masters";
import { quotationTotals } from "@/selectors/sales";
import { useDb, useToday } from "@/stores/db-store";
import { QUOTATION_STATUSES, type Quotation } from "@/types/transactions";
import { MarginText } from "../sales-parts";

const OPEN = "open";
const isOpen = (q: Quotation) => q.status === "submitted" || q.status === "negotiating";

const PERIODS = [
  { value: "this_month", label: "今月" },
  { value: "last_month", label: "先月" },
  { value: "3months", label: "直近3か月" },
  { value: "12months", label: "直近12か月" },
];

function periodRange(period: string, today: string): [string, string] | null {
  const thisMonth = monthStart(today);
  switch (period) {
    case "this_month":
      return [thisMonth, today];
    case "last_month": {
      const lastMonth = monthStart(addDaysISO(thisMonth, -1));
      return [lastMonth, addDaysISO(thisMonth, -1)];
    }
    case "3months":
      return [addDaysISO(today, -91), today];
    case "12months":
      return [addDaysISO(today, -365), today];
    default:
      return null;
  }
}

/** 有効期限の表示（進行中の見積だけ、残り日数を添える） */
export function ValidUntil({ quotation, today }: { quotation: Quotation; today: string }) {
  const days = daysBetween(today, quotation.validUntil);
  const open = isOpen(quotation);
  return (
    <span className={cn("num", open && days < 0 && "text-red-700", open && days >= 0 && days <= 7 && "font-medium text-amber-700")}>
      {formatDate(quotation.validUntil)}
      {open && days >= 0 && days <= 7 && <span className="ml-1 text-[11px]">{days === 0 ? "今日まで" : `あと${days}日`}</span>}
    </span>
  );
}

export function QuotationList() {
  const today = useToday();
  const quotations = useDb((db) => db.quotations);
  const totals = useDb((db) => quotationTotals(db));
  const customers = useDb((db) => db.customers);
  const employees = useDb((db) => db.employees);
  const orders = useDb((db) => db.salesOrders);
  const { values, set, clear, filtered } = useUrlFilters({ status: ALL, customer: ALL, rep: ALL, period: ALL });

  const rows = useMemo(() => {
    const range = periodRange(values.period, today);
    return quotations.filter(
      (q) =>
        (values.status === ALL || (values.status === OPEN ? isOpen(q) : q.status === values.status)) &&
        (values.customer === ALL || q.customerId === values.customer) &&
        (values.rep === ALL || q.salesRepId === values.rep) &&
        (!range || (q.issueDate >= range[0] && q.issueDate <= range[1])),
    );
  }, [quotations, values, today]);

  const summary = useMemo(() => {
    const open = quotations.filter(isOpen);
    const month = monthStart(today);
    const thisMonth = quotations.filter((q) => q.issueDate >= month && q.issueDate <= today);
    const from = addDaysISO(today, -90);
    const decided = quotations.filter((q) => q.issueDate >= from && (q.status === "won" || q.status === "lost" || q.status === "expired"));
    const won = decided.filter((q) => q.status === "won").length;
    const soon = open.filter((q) => q.validUntil >= today && q.validUntil <= addDaysISO(today, 7));
    const amount = (list: Quotation[]) => list.reduce((s, q) => s + (totals.get(q.id)?.subtotal ?? 0), 0);
    return { open: open.length, openAmount: amount(open), month: thisMonth.length, monthAmount: amount(thisMonth), decided: decided.length, won, soon: soon.length };
  }, [quotations, totals, today]);

  const customerName = (q: Quotation) => nameById(customers, q.customerId);
  const subtotal = (q: Quotation) => totals.get(q.id)?.subtotal ?? 0;
  const margin = (q: Quotation) => totals.get(q.id)?.marginRate ?? 0;
  const orderNumber = (q: Quotation) => (q.orderId ? (orders.find((o) => o.id === q.orderId)?.number ?? "") : "");

  const columns: DataTableColumn<Quotation>[] = [
    {
      id: "number",
      header: "見積番号",
      cell: (q) => (
        <Link href={`/quotations/${q.id}`} className="num font-medium hover:text-primary hover:underline" onClick={(e) => e.stopPropagation()}>
          {q.number}
        </Link>
      ),
      sortValue: (q) => q.number,
      className: "w-32",
    },
    { id: "issueDate", header: "見積日", cell: (q) => <span className="num">{formatDate(q.issueDate)}</span>, sortValue: (q) => q.issueDate, className: "w-28", hideBelow: "sm" },
    {
      id: "customer",
      header: "顧客・件名",
      cell: (q) => (
        <div className="min-w-0">
          <p className="line-clamp-1 font-medium">{customerName(q)}</p>
          <p className="line-clamp-1 text-xs text-muted-foreground">{q.subject}</p>
        </div>
      ),
      sortValue: (q) => customerName(q),
      csvHeader: "顧客",
      csv: (q) => customerName(q),
    },
    { id: "rep", header: "担当営業", cell: (q) => nameById(employees, q.salesRepId) || "—", sortValue: (q) => nameById(employees, q.salesRepId), hideBelow: "lg" },
    { id: "amount", header: "金額（税抜）", align: "right", cell: (q) => formatYen(subtotal(q)), sortValue: subtotal, csvHeader: "金額（税抜）" },
    { id: "margin", header: "粗利率", align: "right", cell: (q) => <MarginText rate={margin(q)} amount={subtotal(q)} />, sortValue: margin, hideBelow: "lg", csvHeader: "粗利率（%）", csv: (q) => Math.round(margin(q) * 1000) / 10 },
    { id: "validUntil", header: "有効期限", cell: (q) => <ValidUntil quotation={q} today={today} />, sortValue: (q) => q.validUntil, hideBelow: "md" },
    {
      id: "status",
      header: "状態",
      cell: (q) => <StatusBadge status={QUOTATION_STATUS[q.status]} />,
      sortValue: (q) => QUOTATION_STATUSES.indexOf(q.status),
      csv: (q) => QUOTATION_STATUS[q.status].label,
    },
  ];

  const usedCustomers = useMemo(() => customers.filter((c) => quotations.some((q) => q.customerId === c.id)), [customers, quotations]);
  const usedReps = useMemo(() => employees.filter((e) => quotations.some((q) => q.salesRepId === e.id)), [employees, quotations]);

  return (
    <>
      <PageHeader
        title="見積管理"
        description="見積の作成・提出から、受注への変換・失注までを管理します。"
        actions={
          <Button asChild size="sm">
            <Link href={values.customer !== ALL ? `/quotations/new?customer=${values.customer}` : "/quotations/new"}>
              <Plus className="size-4" />
              新規登録
            </Link>
          </Button>
        }
      />
      <StatGrid className="mb-4">
        <Stat label="進行中の見積（提出済み・商談中）" value={`${formatNumber(summary.open)}件`} note={`金額 ${formatYen(summary.openAmount)}（税抜）`} />
        <Stat label="今月の見積" value={`${formatNumber(summary.month)}件`} note={`金額 ${formatYen(summary.monthAmount)}（税抜）`} />
        <Stat
          label="受注率（直近90日）"
          value={summary.decided ? formatPercent(summary.won / summary.decided) : "—"}
          note={`結果が出た ${formatNumber(summary.decided)}件のうち受注 ${formatNumber(summary.won)}件`}
        />
        <Stat label="有効期限が7日以内" value={`${formatNumber(summary.soon)}件`} tone={summary.soon > 0 ? "warning" : "default"} note="提出済み・商談中の見積" />
      </StatGrid>
      <DataTable
        data={rows}
        columns={columns}
        getRowId={(q) => q.id}
        searchText={(q) => [q.number, customerName(q), q.subject, q.note, nameById(employees, q.salesRepId), ...q.lines.map((l) => l.itemName)].join(" ")}
        searchPlaceholder="見積番号・顧客・件名・品名"
        filters={
          <>
            <FilterSelect
              label="状態"
              value={values.status}
              onChange={(v) => set("status", v)}
              options={[{ value: OPEN, label: "進行中（提出済み・商談中）" }, ...QUOTATION_STATUSES.map((s) => ({ value: s, label: QUOTATION_STATUS[s].label }))]}
            />
            <FilterSelect label="顧客" value={values.customer} onChange={(v) => set("customer", v)} options={usedCustomers.map((c) => ({ value: c.id, label: c.name }))} />
            <FilterSelect label="担当営業" value={values.rep} onChange={(v) => set("rep", v)} options={usedReps.map((e) => ({ value: e.id, label: e.name }))} />
            <FilterSelect label="見積日" value={values.period} onChange={(v) => set("period", v)} options={PERIODS} allLabel="全期間" />
          </>
        }
        filtered={filtered}
        onClearFilters={clear}
        initialSort={{ id: "number", desc: true }}
        rowHref={(q) => `/quotations/${q.id}`}
        rowClassName={(q) => (q.status === "lost" || q.status === "expired" ? "text-muted-foreground" : undefined)}
        empty={{
          title: "見積はまだありません",
          description: "「新規登録」から見積を作成してください。",
          action: (
            <Button asChild size="sm">
              <Link href="/quotations/new">見積を作成する</Link>
            </Button>
          ),
        }}
        csv={{
          fileName: "見積一覧",
          extra: [
            { header: "件名", value: (q) => q.subject },
            { header: "消費税", value: (q) => totals.get(q.id)?.tax ?? 0 },
            { header: "合計（税込）", value: (q) => totals.get(q.id)?.total ?? 0 },
            { header: "原価合計", value: (q) => totals.get(q.id)?.costTotal ?? 0 },
            { header: "粗利", value: (q) => totals.get(q.id)?.grossProfit ?? 0 },
            { header: "納期条件", value: (q) => q.deliveryTerms },
            { header: "失注理由", value: (q) => q.lostReason },
            { header: "受注番号", value: orderNumber },
            { header: "登録日時", value: (q) => formatDateTime(q.createdAt) },
            { header: "更新日時", value: (q) => formatDateTime(q.updatedAt) },
          ],
        }}
      />
    </>
  );
}
