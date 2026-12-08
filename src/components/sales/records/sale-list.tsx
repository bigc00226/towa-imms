"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { BarChart3, CheckCheck, ReceiptJapaneseYen } from "lucide-react";
import { toast } from "sonner";
import { useConfirm } from "@/components/common/confirm-dialog";
import { DataTable, type DataTableColumn } from "@/components/common/data-table";
import { ALL, FilterSelect } from "@/components/common/filter-select";
import { Stat, StatGrid } from "@/components/common/stat";
import { StatusBadge } from "@/components/common/status-badge";
import { PageHeader } from "@/components/layout/page-header";
import { MarginText } from "@/components/sales/sales-parts";
import { ConfirmSaleDialog } from "@/components/shipping/shipment-dialogs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useUrlFilters } from "@/hooks/use-url-filters";
import { marginRate } from "@/lib/calculations/money";
import { addDaysISO } from "@/lib/dates";
import { formatDate, formatDateTime, formatPercent, formatYen } from "@/lib/formatting";
import { SALE_BILLING } from "@/lib/status";
import { fiscalYearStart, monthStart } from "@/selectors/masters";
import { saleRows, shipmentRows, type SaleRow, type ShipmentRow } from "@/selectors/shipping-views";
import { confirmSales } from "@/services/shipping";
import { useDb, useRun, useToday } from "@/stores/db-store";
import type { Shipment } from "@/types/transactions";

export const SALES_PERIODS = [
  { value: "month", label: "今月" },
  { value: "last", label: "先月" },
  { value: "fy", label: "今期" },
  { value: "lastfy", label: "前期" },
  { value: "12m", label: "直近12か月" },
  { value: "custom", label: "期間を指定" },
];

/** 月初の日付に n か月を足す（YYYY-MM-01） */
export function addMonths(monthStartDate: string, n: number): string {
  const [y, m] = monthStartDate.split("-").map(Number) as [number, number];
  const index = y * 12 + (m - 1) + n;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}-01`;
}

/** 売上の期間（ALL は全期間） */
export function salesPeriodRange(period: string, today: string, fiscalStartMonth: number, from: string, to: string): [string, string] {
  const month = monthStart(today);
  const fy = fiscalYearStart(today, fiscalStartMonth);
  switch (period) {
    case "month":
      return [month, addDaysISO(addMonths(month, 1), -1)];
    case "last":
      return [addMonths(month, -1), addDaysISO(month, -1)];
    case "fy":
      return [fy, addDaysISO(addMonths(fy, 12), -1)];
    case "lastfy":
      return [addMonths(fy, -12), addDaysISO(fy, -1)];
    case "12m":
      return [addMonths(month, -11), addDaysISO(addMonths(month, 1), -1)];
    case "custom":
      return [from || "0000-01-01", to || "9999-12-31"];
    default:
      return ["0000-01-01", "9999-12-31"];
  }
}

export function SaleList() {
  const today = useToday();
  const rows = useDb((db) => saleRows(db));
  const shipments = useDb((db) => shipmentRows(db, today));
  const fiscalStart = useDb((db) => db.settings.fiscalYearStartMonth);
  const tab = useUrlFilters({ tab: "list" });
  const unconfirmed = useMemo(() => shipments.filter((r) => r.unconfirmed), [shipments]);

  const summary = useMemo(() => {
    const [mFrom, mTo] = salesPeriodRange("month", today, fiscalStart, "", "");
    const [lFrom, lTo] = salesPeriodRange("last", today, fiscalStart, "", "");
    const month = rows.filter((r) => r.sale.salesDate >= mFrom && r.sale.salesDate <= mTo);
    const last = rows.filter((r) => r.sale.salesDate >= lFrom && r.sale.salesDate <= lTo);
    const unbilled = rows.filter((r) => !r.sale.invoiceId);
    const amount = month.reduce((s, r) => s + r.sale.subtotal, 0);
    const lastAmount = last.reduce((s, r) => s + r.sale.subtotal, 0);
    const gross = month.reduce((s, r) => s + r.grossProfit, 0);
    return {
      amount,
      lastAmount,
      gross,
      count: month.length,
      unbilledCount: unbilled.length,
      unbilledTotal: unbilled.reduce((s, r) => s + r.total, 0),
    };
  }, [rows, today, fiscalStart]);

  return (
    <>
      <PageHeader
        title="売上管理"
        description="出荷した製品の売上です。売上は出荷1件ごとに確定し、締日に請求書へまとめます。請求書に載せる前なら取り消せます。"
        actions={
          <Button asChild variant="outline" size="sm">
            <Link href="/sales/analysis">
              <BarChart3 className="size-3.5" />
              売上分析
            </Link>
          </Button>
        }
      />
      <StatGrid className="mb-4">
        <Stat label="今月の売上（税抜）" value={formatYen(summary.amount)} note={summary.lastAmount > 0 ? `先月 ${formatYen(summary.lastAmount)}（${formatPercent(summary.amount / summary.lastAmount, 0)}）` : `${summary.count}件`} />
        <Stat label="今月の粗利" value={formatYen(summary.gross)} note={`粗利率 ${formatPercent(marginRate(summary.amount, summary.amount - summary.gross))}`} />
        <Stat label="未請求の売上" value={formatYen(summary.unbilledTotal)} note={`${summary.unbilledCount}件（税込）`} />
        <Stat label="売上未確定の出荷" value={`${unconfirmed.length}件`} tone={unconfirmed.length > 0 ? "warning" : "default"} note={`金額 ${formatYen(unconfirmed.reduce((s, r) => s + r.amount, 0))}（税抜）`} />
      </StatGrid>
      <Tabs value={tab.values.tab} onValueChange={(v) => tab.set("tab", v)} className="gap-3">
        <TabsList>
          <TabsTrigger value="list">売上一覧</TabsTrigger>
          <TabsTrigger value="unconfirmed">売上未確定の出荷（{unconfirmed.length}）</TabsTrigger>
        </TabsList>
        <TabsContent value="list">
          <SaleTable rows={rows} />
        </TabsContent>
        <TabsContent value="unconfirmed">
          <UnconfirmedTable rows={unconfirmed} />
        </TabsContent>
      </Tabs>
    </>
  );
}

function SaleTable({ rows }: { rows: SaleRow[] }) {
  const today = useToday();
  const customers = useDb((db) => db.customers);
  const employees = useDb((db) => db.employees);
  const fiscalStart = useDb((db) => db.settings.fiscalYearStartMonth);
  // ダッシュボードからは ?filter=unbilled で開く
  const { values, set, clear, filtered } = useUrlFilters({ period: "month", from: "", to: "", customer: ALL, filter: ALL, rep: ALL });
  const [from, to] = salesPeriodRange(values.period, today, fiscalStart, values.from, values.to);

  const data = useMemo(
    () =>
      rows.filter(
        (r) =>
          r.sale.salesDate >= from &&
          r.sale.salesDate <= to &&
          (values.customer === ALL || r.sale.customerId === values.customer) &&
          (values.filter === ALL || (values.filter === "unbilled" ? !r.sale.invoiceId : Boolean(r.sale.invoiceId))) &&
          (values.rep === ALL || (r.salesRepId ?? "none") === values.rep),
      ),
    [rows, from, to, values.customer, values.filter, values.rep],
  );
  const totals = useMemo(() => data.reduce((t, r) => ({ subtotal: t.subtotal + r.sale.subtotal, tax: t.tax + r.tax, total: t.total + r.total, gross: t.gross + r.grossProfit }), { subtotal: 0, tax: 0, total: 0, gross: 0 }), [data]);
  const usedCustomers = useMemo(() => customers.filter((c) => rows.some((r) => r.sale.customerId === c.id)), [customers, rows]);
  const reps = useMemo(() => employees.filter((e) => rows.some((r) => r.salesRepId === e.id)), [employees, rows]);

  const columns: DataTableColumn<SaleRow>[] = [
    { id: "number", header: "売上番号", cell: (r) => <span className="num font-medium">{r.sale.number}</span>, sortValue: (r) => r.sale.number, className: "w-36" },
    { id: "date", header: "売上日", cell: (r) => <span className="num">{formatDate(r.sale.salesDate)}</span>, sortValue: (r) => `${r.sale.salesDate}${r.sale.number}`, csv: (r) => r.sale.salesDate, className: "w-28" },
    { id: "customer", header: "顧客", cell: (r) => <span className="line-clamp-1">{r.customerName}</span>, sortValue: (r) => r.customerName },
    { id: "items", header: "品名", cell: (r) => <span className="line-clamp-1 text-muted-foreground">{r.itemSummary}</span>, sortValue: (r) => r.itemSummary, hideBelow: "xl" },
    { id: "subtotal", header: "税抜金額", align: "right", cell: (r) => formatYen(r.sale.subtotal), sortValue: (r) => r.sale.subtotal },
    { id: "tax", header: "消費税", align: "right", cell: (r) => <span className="text-muted-foreground">{formatYen(r.tax)}</span>, sortValue: (r) => r.tax, hideBelow: "lg" },
    { id: "total", header: "税込金額", align: "right", cell: (r) => formatYen(r.total), sortValue: (r) => r.total, hideBelow: "md" },
    {
      id: "margin",
      header: "粗利",
      align: "right",
      cell: (r) => (
        <div>
          <p className="num">{formatYen(r.grossProfit)}</p>
          <MarginText rate={marginRate(r.sale.subtotal, r.cost)} amount={r.sale.subtotal} className="text-[11px]" />
        </div>
      ),
      sortValue: (r) => r.grossProfit,
      csv: (r) => r.grossProfit,
      hideBelow: "lg",
    },
    {
      id: "billing",
      header: "請求",
      cell: (r) =>
        r.sale.invoiceId ? (
          <Link href={`/invoices/${r.sale.invoiceId}`} className="num text-primary hover:underline">
            {r.invoiceNumber}
          </Link>
        ) : (
          <StatusBadge status={SALE_BILLING.unbilled} />
        ),
      sortValue: (r) => r.invoiceNumber ?? "",
      csv: (r) => r.invoiceNumber ?? "未請求",
    },
  ];

  return (
    <DataTable
      data={data}
      columns={columns}
      getRowId={(r) => r.sale.id}
      searchText={(r) => [r.sale.number, r.customerName, r.orderNumber, r.shipmentNumber, r.itemSummary, r.invoiceNumber].join(" ")}
      searchPlaceholder="売上番号・顧客・受注番号・出荷番号・品名"
      filters={
        <>
          <FilterSelect label="売上日" value={values.period} onChange={(v) => set("period", v)} options={SALES_PERIODS} allLabel="全期間" />
          {values.period === "custom" && (
            <span className="flex items-center gap-1">
              <Input type="date" aria-label="期間の開始日" value={values.from} max={values.to || undefined} onChange={(e) => set("from", e.target.value)} className="h-8 w-36 text-[13px]" />
              <span className="text-xs text-muted-foreground">〜</span>
              <Input type="date" aria-label="期間の終了日" value={values.to} min={values.from || undefined} onChange={(e) => set("to", e.target.value)} className="h-8 w-36 text-[13px]" />
            </span>
          )}
          <FilterSelect label="顧客" value={values.customer} onChange={(v) => set("customer", v)} options={usedCustomers.map((c) => ({ value: c.id, label: c.shortName || c.name }))} />
          <FilterSelect
            label="請求"
            value={values.filter}
            onChange={(v) => set("filter", v)}
            options={[
              { value: "unbilled", label: "未請求" },
              { value: "billed", label: "請求済み" },
            ]}
          />
          <FilterSelect label="担当者" value={values.rep} onChange={(v) => set("rep", v)} options={[...reps.map((e) => ({ value: e.id, label: e.name })), { value: "none", label: "担当者なし" }]} />
        </>
      }
      filtered={filtered}
      onClearFilters={clear}
      initialSort={{ id: "date", desc: true }}
      rowHref={(r) => `/sales/${r.sale.id}`}
      empty={{ title: "売上はまだありません", description: "出荷した後に「売上を確定」すると、ここに売上が載ります。" }}
      footer={
        <div className="flex flex-wrap justify-end gap-x-6 gap-y-1 px-3 py-2 text-xs text-muted-foreground">
          <span>
            税抜 <span className="num font-medium text-foreground">{formatYen(totals.subtotal)}</span>
          </span>
          <span>
            消費税 <span className="num text-foreground">{formatYen(totals.tax)}</span>
          </span>
          <span>
            税込 <span className="num font-medium text-foreground">{formatYen(totals.total)}</span>
          </span>
          <span>
            粗利 <span className="num font-medium text-foreground">{formatYen(totals.gross)}</span>（{formatPercent(marginRate(totals.subtotal, totals.subtotal - totals.gross))}）
          </span>
        </div>
      }
      csv={{
        fileName: "売上一覧",
        extra: [
          { header: "受注番号", value: (r) => r.orderNumber },
          { header: "出荷番号", value: (r) => r.shipmentNumber },
          { header: "原価", value: (r) => r.cost },
          { header: "税率", value: (r) => r.sale.taxRate },
          { header: "担当者", value: (r) => employees.find((e) => e.id === r.salesRepId)?.name ?? "" },
          { header: "登録日時", value: (r) => formatDateTime(r.sale.createdAt) },
        ],
      }}
    />
  );
}

function UnconfirmedTable({ rows }: { rows: ShipmentRow[] }) {
  const run = useRun();
  const confirm = useConfirm();
  const today = useToday();
  const customers = useDb((db) => db.customers);
  const [target, setTarget] = useState<Shipment | null>(null);
  const { values, set, clear, filtered } = useUrlFilters({ ucustomer: ALL });
  const data = useMemo(() => rows.filter((r) => values.ucustomer === ALL || r.shipment.customerId === values.ucustomer), [rows, values.ucustomer]);
  const usedCustomers = useMemo(() => customers.filter((c) => rows.some((r) => r.shipment.customerId === c.id)), [customers, rows]);

  const confirmAll = async (basis: "ship" | "delivery") => {
    const future = basis === "delivery" ? data.filter((r) => (r.shipment.deliveryDate ?? "") > today).length : 0;
    const ok = await confirm({
      title: `表示中の ${data.length}件 の売上をまとめて確定しますか？`,
      description: `売上日は${basis === "ship" ? "出荷日" : "納品日"}にします。合計 ${formatYen(data.reduce((s, r) => s + r.amount, 0))}（税抜）。${future > 0 ? `納品日が明日以降の ${future}件 は確定せずに残します。` : ""}`,
      confirmLabel: "まとめて確定する",
    });
    if (!ok) return;
    const result = run(confirmSales, { shipmentIds: data.map((r) => r.shipment.id), basis });
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    toast.success(`売上を ${result.value.confirmed.length}件 確定しました（税抜 ${formatYen(result.value.subtotal)}）${result.value.skipped > 0 ? `。${result.value.skipped}件 は確定していません` : ""}`);
  };

  const columns: DataTableColumn<ShipmentRow>[] = [
    {
      id: "number",
      header: "出荷番号",
      cell: (r) => (
        <Link href={`/shipments/${r.shipment.id}`} className="num font-medium hover:text-primary hover:underline">
          {r.shipment.number}
        </Link>
      ),
      sortValue: (r) => r.shipment.number,
      className: "w-36",
    },
    { id: "shipDate", header: "出荷日", cell: (r) => <span className="num">{formatDate(r.shipment.shipDate)}</span>, sortValue: (r) => r.shipment.shipDate, className: "w-28" },
    { id: "deliveryDate", header: "納品日", cell: (r) => <span className="num">{formatDate(r.shipment.deliveryDate)}</span>, sortValue: (r) => r.shipment.deliveryDate, hideBelow: "md", className: "w-28" },
    { id: "customer", header: "顧客", cell: (r) => <span className="line-clamp-1">{r.customerName}</span>, sortValue: (r) => r.customerName },
    { id: "items", header: "品名", cell: (r) => <span className="line-clamp-1 text-muted-foreground">{r.itemSummary}</span>, sortValue: (r) => r.itemSummary, hideBelow: "lg" },
    { id: "amount", header: "金額（税抜）", align: "right", cell: (r) => formatYen(r.amount), sortValue: (r) => r.amount },
    {
      id: "action",
      header: "操作",
      headerClassName: "text-right",
      className: "w-32 text-right",
      cell: (r) => (
        <Button type="button" size="xs" onClick={() => setTarget(r.shipment)} aria-label={`${r.shipment.number} の売上を確定する`}>
          <ReceiptJapaneseYen className="size-3.5" />
          売上確定
        </Button>
      ),
    },
  ];

  return (
    <>
      <DataTable
        data={data}
        columns={columns}
        getRowId={(r) => r.shipment.id}
        searchText={(r) => [r.shipment.number, r.orderNumber, r.customerName, r.itemSummary].join(" ")}
        searchPlaceholder="出荷番号・受注番号・顧客・品名"
        filters={<FilterSelect label="顧客" value={values.ucustomer} onChange={(v) => set("ucustomer", v)} options={usedCustomers.map((c) => ({ value: c.id, label: c.shortName || c.name }))} />}
        filtered={filtered}
        onClearFilters={clear}
        actions={
          data.length > 0 ? (
            <>
              <Button type="button" size="sm" variant="outline" onClick={() => void confirmAll("delivery")}>
                納品日でまとめて確定
              </Button>
              <Button type="button" size="sm" onClick={() => void confirmAll("ship")}>
                <CheckCheck className="size-3.5" />
                出荷日でまとめて確定
              </Button>
            </>
          ) : undefined
        }
        initialSort={{ id: "shipDate" }}
        rowHref={(r) => `/shipments/${r.shipment.id}`}
        empty={{ title: "売上未確定の出荷はありません", description: "出荷した出荷は、すべて売上を確定しています。" }}
        csv={{ fileName: "売上未確定の出荷", extra: [{ header: "受注番号", value: (r) => r.orderNumber }] }}
      />
      {target && <ConfirmSaleDialog shipment={target} onClose={() => setTarget(null)} />}
    </>
  );
}
