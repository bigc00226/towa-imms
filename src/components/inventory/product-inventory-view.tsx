"use client";

import { useMemo } from "react";
import Link from "next/link";
import { ArrowLeftRight, ChevronDown, ClipboardCheck, Factory, History, PackageMinus, PackagePlus, SlidersHorizontal, Truck } from "lucide-react";
import { Callout } from "@/components/common/callout";
import { DataTable, type DataTableColumn } from "@/components/common/data-table";
import { ACTIVE_OPTIONS, ALL, FilterSelect, matchActive } from "@/components/common/filter-select";
import { Stat, StatGrid } from "@/components/common/stat";
import { StatusBadge } from "@/components/common/status-badge";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useUrlFilters } from "@/hooks/use-url-filters";
import { formatDate, formatDateTime, formatNumber, formatQty, formatYen } from "@/lib/formatting";
import { PRODUCT_STOCK_STATE } from "@/lib/status";
import { cn } from "@/lib/utils";
import { productInventoryRows, type ProductInventoryRow } from "@/selectors/inventory-views";
import { useDb, useToday } from "@/stores/db-store";
import { ItemStockSheet, operationHref } from "./inventory-parts";

const STATE_ORDER = { short: 0, below_safety: 1, ok: 2, none: 3 } as const;

const CHECK_OPTIONS = [
  { value: "short", label: "受注残に対して不足" },
  { value: "below_safety", label: "安全在庫割れ" },
  { value: "allocated", label: "引当済みの在庫あり" },
  { value: "free", label: "出荷可能な在庫あり" },
  { value: "making", label: "生産中あり" },
  { value: "stock", label: "在庫あり" },
];

function matchCheck(r: ProductInventoryRow, check: string): boolean {
  switch (check) {
    case "short":
      return r.state === "short";
    case "below_safety":
      return r.state === "below_safety";
    case "allocated":
      return r.allocated > 0;
    case "free":
      return r.free > 0;
    case "making":
      return r.inProduction > 0;
    case "stock":
      return r.stock > 0;
    default:
      return true;
  }
}

export function ProductInventoryView() {
  const today = useToday();
  const rows = useDb((db) => productInventoryRows(db));
  const locations = useDb((db) => db.locations);
  const { values, set, clear, filtered } = useUrlFilters({ filter: ALL, category: ALL, location: ALL, status: "active" });
  const focus = useUrlFilters({ focus: "" });

  const data = useMemo(
    () =>
      rows.filter(
        (r) =>
          matchActive(r.product.active, values.status) &&
          matchCheck(r, values.filter) &&
          (values.category === ALL || r.product.category === values.category) &&
          (values.location === ALL || r.locations.some((l) => l.locationId === values.location) || r.product.locationId === values.location),
      ),
    [rows, values],
  );

  const summary = useMemo(() => {
    const active = rows.filter((r) => r.product.active || r.stock !== 0);
    return {
      value: active.reduce((s, r) => s + r.value, 0),
      allocated: active.reduce((s, r) => s + r.allocated * r.product.standardCost, 0),
      short: active.filter((r) => r.state === "short"),
      belowSafety: active.filter((r) => r.state === "below_safety").length,
      inProduction: active.filter((r) => r.inProduction > 0).length,
    };
  }, [rows]);

  const categories = useMemo(() => [...new Set(rows.map((r) => r.product.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, "ja")), [rows]);
  const productLocations = locations.filter((l) => l.kind === "product");
  const locationName = (id: string) => locations.find((l) => l.id === id)?.name ?? "";
  const focused = rows.find((r) => r.product.id === focus.values.focus);

  const columns: DataTableColumn<ProductInventoryRow>[] = [
    { id: "code", header: "品番", cell: (r) => <span className="num font-medium">{r.product.code}</span>, sortValue: (r) => r.product.code, className: "w-32" },
    {
      id: "name",
      header: "製品名",
      cell: (r) => (
        <div className="min-w-0">
          <p className="line-clamp-1 font-medium">
            {r.product.name}
            {!r.product.active && <span className="ml-1.5 rounded bg-muted px-1.5 py-0.5 text-[11px] font-normal text-muted-foreground">無効</span>}
          </p>
          <p className="truncate text-xs text-muted-foreground">{r.product.category}</p>
        </div>
      ),
      sortValue: (r) => r.product.name,
      csv: (r) => r.product.name,
    },
    { id: "stock", header: "在庫", align: "right", cell: (r) => <span className="num font-medium whitespace-nowrap">{formatQty(r.stock, r.unit)}</span>, sortValue: (r) => r.stock, csv: (r) => r.stock },
    {
      id: "allocated",
      header: "引当",
      align: "right",
      cell: (r) => (r.allocated > 0 ? <span className="num whitespace-nowrap">{formatQty(r.allocated, r.unit)}</span> : <span className="text-muted-foreground">—</span>),
      sortValue: (r) => r.allocated,
      csv: (r) => r.allocated,
      hideBelow: "md",
    },
    {
      id: "free",
      header: "出荷可能",
      align: "right",
      cell: (r) => <span className={cn("num whitespace-nowrap", r.free <= 0 && r.backlog > 0 && "text-red-700")}>{formatQty(r.free, r.unit)}</span>,
      sortValue: (r) => r.free,
      csv: (r) => r.free,
    },
    {
      id: "making",
      header: "生産中",
      align: "right",
      cell: (r) => (r.inProduction > 0 ? <span className="num whitespace-nowrap">{formatQty(r.inProduction, r.unit)}</span> : <span className="text-muted-foreground">—</span>),
      sortValue: (r) => r.inProduction,
      csv: (r) => r.inProduction,
      hideBelow: "lg",
    },
    {
      id: "backlog",
      header: "受注残",
      align: "right",
      cell: (r) =>
        r.backlog > 0 ? (
          <div>
            <p className="num whitespace-nowrap">{formatQty(r.backlog, r.unit)}</p>
            {r.nextDue && <p className={cn("num text-[11px]", r.nextDue < today ? "text-red-700" : "text-muted-foreground")}>{r.nextDue < today ? "遅れ " : ""}納期 {formatDate(r.nextDue, "M/d")}</p>}
          </div>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
      sortValue: (r) => r.backlog,
      csv: (r) => r.backlog,
      hideBelow: "lg",
    },
    {
      id: "state",
      header: "状態",
      cell: (r) => (
        <div className="flex flex-col items-start gap-0.5">
          <StatusBadge status={PRODUCT_STOCK_STATE[r.state]} />
          {r.shortage > 0 && <span className="text-[11px] text-red-700">不足 {formatQty(r.shortage, r.unit)}</span>}
        </div>
      ),
      sortValue: (r) => STATE_ORDER[r.state],
      csv: (r) => PRODUCT_STOCK_STATE[r.state].label,
    },
    { id: "value", header: "在庫金額", align: "right", cell: (r) => formatYen(r.value), sortValue: (r) => r.value, hideBelow: "xl" },
    {
      id: "location",
      header: "保管場所",
      cell: (r) => (
        <span className="line-clamp-1 text-muted-foreground">
          {locationName(r.locations[0]?.locationId ?? r.product.locationId)}
          {r.locations.length > 1 && ` ほか${r.locations.length - 1}か所`}
        </span>
      ),
      sortValue: (r) => locationName(r.locations[0]?.locationId ?? r.product.locationId),
      csv: (r) => r.locations.map((l) => `${locationName(l.locationId)} ${l.quantity}`).join("／"),
      hideBelow: "xl",
    },
    {
      id: "action",
      header: "操作",
      headerClassName: "text-right",
      className: "w-24 text-right",
      cell: (r) => (
        <div className="flex justify-end">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" size="xs" variant="ghost" aria-label={`${r.product.name} の操作`}>
                操作
                <ChevronDown className="size-3" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem asChild>
                <Link href={`/production/new?product=${r.product.id}`}>
                  <Factory className="size-4" />
                  生産指示を作成
                </Link>
              </DropdownMenuItem>
              {r.backlog > 0 && (
                <DropdownMenuItem asChild>
                  <Link href={`/shipments?tab=waiting&product=${r.product.id}`}>
                    <Truck className="size-4" />
                    出荷待ちの受注
                  </Link>
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild>
                <Link href={operationHref("inbound", "product", r.product.id)}>
                  <PackagePlus className="size-4" />
                  入庫
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link href={operationHref("issue", "product", r.product.id)}>
                  <PackageMinus className="size-4" />
                  出庫
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link href={operationHref("adjustment", "product", r.product.id)}>
                  <SlidersHorizontal className="size-4" />
                  在庫調整
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link href={operationHref("transfer", "product", r.product.id)}>
                  <ArrowLeftRight className="size-4" />
                  在庫移動
                </Link>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild>
                <Link href={`/inventory/transactions?item=${r.product.id}&period=all`}>
                  <History className="size-4" />
                  入出庫履歴
                </Link>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title="製品在庫"
        description="製品ごとの在庫・受注への引当・出荷可能数と、受注残・生産中の数です。出荷可能 = 在庫 − 引当。行を押すと、保管場所ごとの在庫と操作が出ます。"
        actions={
          <>
            <Button asChild variant="outline" size="sm">
              <Link href="/inventory/stocktaking">
                <ClipboardCheck className="size-3.5" />
                棚卸
              </Link>
            </Button>
            <Button asChild size="sm">
              <Link href="/inventory/operations?type=product">
                <SlidersHorizontal className="size-3.5" />
                在庫処理
              </Link>
            </Button>
          </>
        }
      />
      {summary.short.length > 0 && values.filter !== "short" && (
        <Callout
          tone="danger"
          className="mb-4"
          title={`受注残に対して在庫・生産中の数が足りない製品が ${summary.short.length}品目 あります`}
          action={
            <Button type="button" size="sm" variant="outline" onClick={() => set("filter", "short")}>
              不足している製品を表示
            </Button>
          }
        >
          {summary.short
            .slice(0, 4)
            .map((r) => `${r.product.name}（不足 ${formatQty(r.shortage, r.unit)}）`)
            .join("、")}
          {summary.short.length > 4 && ` ほか${summary.short.length - 4}品目`}。生産指示を追加してください。
        </Callout>
      )}
      <StatGrid className="mb-4">
        <Stat label="製品在庫金額" value={formatYen(summary.value)} note="在庫 × 標準原価" />
        <Stat label="引当済みの在庫" value={formatYen(summary.allocated)} note="受注に確保している分（標準原価）" />
        <Stat label="受注残に不足" value={`${summary.short.length}品目`} tone={summary.short.length > 0 ? "danger" : "default"} note={`安全在庫割れ ${summary.belowSafety}品目`} />
        <Stat label="生産中" value={`${formatNumber(summary.inProduction)}品目`} note="指示済み・作業中で未入庫の製品" />
      </StatGrid>
      <DataTable
        data={data}
        columns={columns}
        getRowId={(r) => r.product.id}
        searchText={(r) => [r.product.code, r.product.name, r.product.category, r.product.drawingNo].join(" ")}
        searchPlaceholder="品番・製品名・分類・図番"
        filters={
          <>
            <FilterSelect label="確認" value={values.filter} onChange={(v) => set("filter", v)} options={CHECK_OPTIONS} />
            <FilterSelect label="分類" value={values.category} onChange={(v) => set("category", v)} options={categories.map((c) => ({ value: c, label: c }))} />
            <FilterSelect label="保管場所" value={values.location} onChange={(v) => set("location", v)} options={productLocations.map((l) => ({ value: l.id, label: l.name }))} />
            <FilterSelect label="状態" value={values.status} onChange={(v) => set("status", v)} options={ACTIVE_OPTIONS} />
          </>
        }
        filtered={filtered}
        onClearFilters={clear}
        initialSort={{ id: "state" }}
        onRowClick={(r) => focus.set("focus", r.product.id)}
        selectedRowId={focus.values.focus || null}
        unit="品目"
        empty={{ title: "製品がありません", description: "製品マスタに製品を登録すると、ここに在庫が出ます。" }}
        footer={
          <div className="flex justify-end gap-6 px-3 py-2 text-xs text-muted-foreground">
            <span>
              表示中の在庫金額 <span className="num font-medium text-foreground">{formatYen(data.reduce((s, r) => s + r.value, 0))}</span>
            </span>
          </div>
        }
        csv={{
          fileName: "製品在庫",
          extra: [
            { header: "分類", value: (r) => r.product.category },
            { header: "単位", value: (r) => r.unit },
            { header: "標準原価", value: (r) => r.product.standardCost },
            { header: "安全在庫", value: (r) => r.product.safetyStock },
            { header: "不足数", value: (r) => r.shortage },
            { header: "直近の納期", value: (r) => r.nextDue ?? "" },
            { header: "最終入出庫", value: (r) => formatDateTime(r.lastMovedAt) },
          ],
        }}
      />
      <ItemStockSheet itemType="product" itemId={focused ? focused.product.id : null} onClose={() => focus.set("focus", "")} />
    </>
  );
}
