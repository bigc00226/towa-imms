"use client";

import { useMemo } from "react";
import Link from "next/link";
import { Plus, Truck } from "lucide-react";
import { DataTable, type DataTableColumn } from "@/components/common/data-table";
import { ALL, FilterSelect } from "@/components/common/filter-select";
import { Stat, StatGrid } from "@/components/common/stat";
import { StatusBadge } from "@/components/common/status-badge";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useUrlFilters } from "@/hooks/use-url-filters";
import { addDaysISO } from "@/lib/dates";
import { formatDate, formatDateTime, formatQty, formatYen } from "@/lib/formatting";
import { SHIPMENT_STATUS } from "@/lib/status";
import { cn } from "@/lib/utils";
import { monthStart } from "@/selectors/masters";
import { shipmentRows, shipWaitingRows, type ShipmentRow, type ShipWaitingRow } from "@/selectors/shipping-views";
import { useDb, useToday } from "@/stores/db-store";

const PERIODS = [
  { value: "today", label: "今日" },
  { value: "week", label: "今日から7日間" },
  { value: "month", label: "今月" },
  { value: "last", label: "先月" },
  { value: "90", label: "直近90日" },
];

const STATE_OPTIONS = [
  { value: "open", label: "出荷予定（未出荷）" },
  { value: "shipped", label: "出荷済み" },
  { value: "unconfirmed", label: "出荷済み・売上未確定" },
  { value: "cancelled", label: "取消" },
];

function dateOf(r: ShipmentRow): string {
  return r.shipment.shipDate ?? r.shipment.plannedDate;
}

function inPeriod(date: string, period: string, today: string): boolean {
  const month = monthStart(today);
  switch (period) {
    case "today":
      return date === today;
    case "week":
      return date >= today && date <= addDaysISO(today, 6);
    case "month":
      return date >= month && date <= addDaysISO(monthStart(addDaysISO(month, 32)), -1);
    case "last":
      return date >= monthStart(addDaysISO(month, -1)) && date < month;
    case "90":
      return date >= addDaysISO(today, -89) && date <= today;
    default:
      return true;
  }
}

export function ShipmentList() {
  const today = useToday();
  const rows = useDb((db) => shipmentRows(db, today));
  const waiting = useDb((db) => shipWaitingRows(db, today));
  const tab = useUrlFilters({ tab: "list" });

  const summary = useMemo(() => {
    const month = monthStart(today);
    const open = rows.filter((r) => r.shipment.state === "planned");
    const shippedThisMonth = rows.filter((r) => r.shipment.state === "shipped" && (r.shipment.shipDate ?? "") >= month && (r.shipment.shipDate ?? "") <= today);
    const unconfirmed = rows.filter((r) => r.unconfirmed);
    return {
      today: open.filter((r) => r.shipment.plannedDate === today),
      delayed: open.filter((r) => r.delayed),
      notReady: open.filter((r) => !r.stockReady),
      monthCount: shippedThisMonth.length,
      monthAmount: shippedThisMonth.reduce((s, r) => s + r.amount, 0),
      unconfirmed: unconfirmed.length,
      unconfirmedAmount: unconfirmed.reduce((s, r) => s + r.amount, 0),
    };
  }, [rows, today]);

  return (
    <>
      <PageHeader
        title="出荷管理"
        description="受注の製品の出荷予定を作り、出荷すると在庫から出庫して受注の引当を消し込みます。出荷した後に売上を確定し、納品書を印刷できます。"
        actions={
          <Button asChild size="sm">
            <Link href="/shipments/new">
              <Plus className="size-3.5" />
              出荷予定を登録
            </Link>
          </Button>
        }
      />
      <StatGrid className="mb-4">
        <Stat label="今日の出荷予定" value={`${summary.today.length}件`} note={summary.notReady.length > 0 ? `出荷元の在庫が足りない予定 ${summary.notReady.length}件` : "出荷元の在庫はそろっています"} tone={summary.notReady.length > 0 ? "warning" : "default"} />
        <Stat label="出荷遅れ" value={`${summary.delayed.length}件`} tone={summary.delayed.length > 0 ? "danger" : "default"} note="出荷予定日を過ぎて未出荷" />
        <Stat label="今月の出荷" value={`${summary.monthCount}件`} note={`金額 ${formatYen(summary.monthAmount)}（税抜）`} />
        <Stat label="売上未確定" value={`${summary.unconfirmed}件`} tone={summary.unconfirmed > 0 ? "warning" : "default"} note={`金額 ${formatYen(summary.unconfirmedAmount)}（税抜）`} />
      </StatGrid>
      <Tabs value={tab.values.tab} onValueChange={(v) => tab.set("tab", v)} className="gap-3">
        <TabsList>
          <TabsTrigger value="list">出荷伝票</TabsTrigger>
          <TabsTrigger value="waiting">出荷待ちの受注（{waiting.length}）</TabsTrigger>
        </TabsList>
        <TabsContent value="list">
          <ShipmentTable rows={rows} />
        </TabsContent>
        <TabsContent value="waiting">
          <WaitingTable rows={waiting} />
        </TabsContent>
      </Tabs>
    </>
  );
}

function ShipmentTable({ rows }: { rows: ShipmentRow[] }) {
  const today = useToday();
  const customers = useDb((db) => db.customers);
  const employees = useDb((db) => db.employees);
  const { values, set, clear, filtered } = useUrlFilters({ state: "open", period: ALL, customer: ALL, check: ALL });

  const data = useMemo(
    () =>
      rows.filter((r) => {
        const s = r.shipment;
        if (values.state === "open" && s.state !== "planned") return false;
        if (values.state === "shipped" && s.state !== "shipped") return false;
        if (values.state === "unconfirmed" && !r.unconfirmed) return false;
        if (values.state === "cancelled" && s.state !== "cancelled") return false;
        if (values.period !== ALL && !inPeriod(dateOf(r), values.period, today)) return false;
        if (values.customer !== ALL && s.customerId !== values.customer) return false;
        if (values.check === "delayed" && !r.delayed) return false;
        if (values.check === "stock" && (s.state !== "planned" || r.stockReady)) return false;
        return true;
      }),
    [rows, values, today],
  );
  const usedCustomers = useMemo(() => customers.filter((c) => rows.some((r) => r.shipment.customerId === c.id)), [customers, rows]);

  const columns: DataTableColumn<ShipmentRow>[] = [
    { id: "number", header: "出荷番号", cell: (r) => <span className="num font-medium">{r.shipment.number}</span>, sortValue: (r) => r.shipment.number, className: "w-36" },
    {
      id: "date",
      header: "出荷日",
      cell: (r) => (
        <div>
          <p className={cn("num", r.delayed && "font-medium text-red-700")}>{formatDate(dateOf(r))}</p>
          <p className="text-[11px] text-muted-foreground">{r.shipment.shipDate ? "出荷済み" : r.delayed ? "予定日を過ぎています" : "予定"}</p>
        </div>
      ),
      sortValue: dateOf,
      csv: dateOf,
      className: "w-32",
    },
    { id: "customer", header: "顧客", cell: (r) => <span className="line-clamp-1">{r.customerName}</span>, sortValue: (r) => r.customerName },
    {
      id: "order",
      header: "受注番号",
      cell: (r) => (
        <Link href={`/orders/${r.shipment.salesOrderId}`} className="num hover:text-primary hover:underline">
          {r.orderNumber}
        </Link>
      ),
      sortValue: (r) => r.orderNumber,
      hideBelow: "lg",
    },
    { id: "items", header: "品名", cell: (r) => <span className="line-clamp-1">{r.itemSummary}</span>, sortValue: (r) => r.itemSummary, hideBelow: "md" },
    { id: "qty", header: "数量", align: "right", cell: (r) => <span className="num">{r.quantity.toLocaleString("ja-JP")}</span>, sortValue: (r) => r.quantity, hideBelow: "xl" },
    { id: "amount", header: "金額（税抜）", align: "right", cell: (r) => <span className={cn(r.shipment.state === "cancelled" && "line-through")}>{formatYen(r.amount)}</span>, sortValue: (r) => r.amount },
    { id: "location", header: "出荷元", cell: (r) => <span className="whitespace-nowrap text-muted-foreground">{r.locationName}</span>, sortValue: (r) => r.locationName, hideBelow: "xl" },
    {
      id: "state",
      header: "状態",
      cell: (r) => (
        <div className="flex flex-col items-start gap-0.5">
          <StatusBadge status={SHIPMENT_STATUS[r.shipment.state]} />
          {r.shipment.state === "planned" && !r.stockReady && <span className="text-[11px] text-amber-800">出荷元の在庫不足</span>}
        </div>
      ),
      sortValue: (r) => r.shipment.state,
      csv: (r) => SHIPMENT_STATUS[r.shipment.state].label,
    },
    {
      id: "sale",
      header: "売上",
      cell: (r) =>
        r.saleNumber ? (
          <Link href={`/sales/${r.shipment.saleId}`} className="num text-primary hover:underline">
            {r.saleNumber}
          </Link>
        ) : r.unconfirmed ? (
          <span className="text-xs font-medium text-amber-800">未確定</span>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
      sortValue: (r) => r.saleNumber ?? (r.unconfirmed ? "未確定" : ""),
      hideBelow: "lg",
    },
  ];

  return (
    <DataTable
      data={data}
      columns={columns}
      getRowId={(r) => r.shipment.id}
      searchText={(r) => [r.shipment.number, r.orderNumber, r.customerName, r.itemSummary, r.shipment.carrier, r.shipment.deliveryPlace, r.saleNumber].join(" ")}
      searchPlaceholder="出荷番号・受注番号・顧客・品名"
      filters={
        <>
          <FilterSelect label="状態" value={values.state} onChange={(v) => set("state", v)} options={STATE_OPTIONS} />
          <FilterSelect label="出荷日" value={values.period} onChange={(v) => set("period", v)} options={PERIODS} allLabel="全期間" />
          <FilterSelect label="顧客" value={values.customer} onChange={(v) => set("customer", v)} options={usedCustomers.map((c) => ({ value: c.id, label: c.shortName || c.name }))} />
          <FilterSelect
            label="確認"
            value={values.check}
            onChange={(v) => set("check", v)}
            options={[
              { value: "delayed", label: "出荷遅れ" },
              { value: "stock", label: "出荷元の在庫不足" },
            ]}
          />
        </>
      }
      filtered={filtered}
      onClearFilters={clear}
      initialSort={{ id: "date", desc: values.state !== "open" }}
      rowHref={(r) => `/shipments/${r.shipment.id}`}
      rowClassName={(r) => (r.shipment.state === "cancelled" ? "text-muted-foreground" : undefined)}
      empty={{
        title: "出荷の記録はありません",
        description: "受注の製品がそろったら、出荷予定を登録します。",
        action: (
          <Button asChild size="sm">
            <Link href="/shipments/new">
              <Plus className="size-3.5" />
              出荷予定を登録
            </Link>
          </Button>
        ),
      }}
      footer={
        <div className="flex justify-end px-3 py-2 text-xs text-muted-foreground">
          表示中の金額（税抜）<span className="num ml-2 font-medium text-foreground">{formatYen(data.filter((r) => r.shipment.state !== "cancelled").reduce((s, r) => s + r.amount, 0))}</span>
        </div>
      }
      csv={{
        fileName: "出荷一覧",
        extra: [
          { header: "出荷予定日", value: (r) => r.shipment.plannedDate },
          { header: "出荷日", value: (r) => r.shipment.shipDate ?? "" },
          { header: "納品日", value: (r) => r.shipment.deliveryDate ?? "" },
          { header: "納品先", value: (r) => r.shipment.deliveryPlace },
          { header: "運送会社", value: (r) => r.shipment.carrier },
          { header: "備考", value: (r) => r.shipment.note },
          { header: "登録者", value: (r) => employees.find((e) => e.id === r.shipment.createdBy)?.name ?? "" },
          { header: "登録日時", value: (r) => formatDateTime(r.shipment.createdAt) },
          { header: "更新日時", value: (r) => formatDateTime(r.shipment.updatedAt) },
        ],
      }}
    />
  );
}

function WaitingTable({ rows }: { rows: ShipWaitingRow[] }) {
  const customers = useDb((db) => db.customers);
  const products = useDb((db) => db.products);
  const { values, set, clear, filtered } = useUrlFilters({ wcustomer: ALL, product: ALL, wcheck: ALL });

  const data = useMemo(
    () =>
      rows.filter(
        (r) =>
          (values.wcustomer === ALL || r.order.customerId === values.wcustomer) &&
          (values.product === ALL || r.line.productId === values.product) &&
          (values.wcheck !== "ready" || r.ready > 0) &&
          (values.wcheck !== "delayed" || r.delayed),
      ),
    [rows, values],
  );
  const usedCustomers = useMemo(() => customers.filter((c) => rows.some((r) => r.order.customerId === c.id)), [customers, rows]);
  const usedProducts = useMemo(() => products.filter((p) => rows.some((r) => r.line.productId === p.id)), [products, rows]);

  const columns: DataTableColumn<ShipWaitingRow>[] = [
    { id: "due", header: "納期", cell: (r) => <span className={cn("num", r.delayed && "font-medium text-red-700")}>{formatDate(r.line.confirmedDate)}</span>, sortValue: (r) => r.line.confirmedDate, className: "w-28" },
    {
      id: "order",
      header: "受注番号",
      cell: (r) => (
        <Link href={`/orders/${r.order.id}`} className="num hover:text-primary hover:underline">
          {r.order.number}
        </Link>
      ),
      sortValue: (r) => r.order.number,
      className: "w-36",
    },
    { id: "customer", header: "顧客", cell: (r) => <span className="line-clamp-1">{r.customerName}</span>, sortValue: (r) => r.customerName },
    { id: "item", header: "品名", cell: (r) => <span className="line-clamp-1">{r.line.itemName}</span>, sortValue: (r) => r.line.itemName },
    { id: "remaining", header: "出荷待ち", align: "right", cell: (r) => <span className="num font-medium whitespace-nowrap">{formatQty(r.remaining, r.unit)}</span>, sortValue: (r) => r.remaining, csv: (r) => r.remaining },
    {
      id: "ready",
      header: "すぐ出荷できる数",
      align: "right",
      cell: (r) => (r.ready > 0 ? <span className="num whitespace-nowrap text-emerald-700">{formatQty(r.ready, r.unit)}</span> : <span className="text-xs text-muted-foreground">引当なし</span>),
      sortValue: (r) => r.ready,
      csv: (r) => r.ready,
      hideBelow: "md",
    },
    {
      id: "action",
      header: "操作",
      headerClassName: "text-right",
      className: "w-36 text-right",
      cell: (r) => (
        <Button asChild size="xs" variant={r.ready > 0 ? "default" : "outline"}>
          <Link href={`/shipments/new?order=${r.order.id}`} aria-label={`${r.order.number} の出荷予定を作る`}>
            <Truck className="size-3.5" />
            出荷予定を作る
          </Link>
        </Button>
      ),
    },
  ];

  return (
    <DataTable
      data={data}
      columns={columns}
      getRowId={(r) => r.line.id}
      searchText={(r) => [r.order.number, r.customerName, r.line.itemName, r.order.customerPoNumber].join(" ")}
      searchPlaceholder="受注番号・顧客・品名・客先注文番号"
      filters={
        <>
          <FilterSelect label="顧客" value={values.wcustomer} onChange={(v) => set("wcustomer", v)} options={usedCustomers.map((c) => ({ value: c.id, label: c.shortName || c.name }))} />
          <FilterSelect label="製品" value={values.product} onChange={(v) => set("product", v)} options={usedProducts.map((p) => ({ value: p.id, label: `${p.name}（${p.code}）` }))} />
          <FilterSelect
            label="確認"
            value={values.wcheck}
            onChange={(v) => set("wcheck", v)}
            options={[
              { value: "ready", label: "すぐ出荷できる（引当済み）" },
              { value: "delayed", label: "納期遅れ" },
            ]}
          />
        </>
      }
      filtered={filtered}
      onClearFilters={clear}
      initialSort={{ id: "due" }}
      rowHref={(r) => `/orders/${r.order.id}`}
      empty={{ title: "出荷待ちの受注はありません", description: "受注の明細はすべて出荷済みか、出荷予定を登録済みです。" }}
      csv={{ fileName: "出荷待ちの受注", extra: [{ header: "引当済", value: (r) => r.allocated }, { header: "客先注文番号", value: (r) => r.order.customerPoNumber }] }}
    />
  );
}
