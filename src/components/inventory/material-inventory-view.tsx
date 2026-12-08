"use client";

import { useMemo } from "react";
import Link from "next/link";
import { ArrowLeftRight, ChevronDown, ClipboardCheck, History, PackageMinus, PackagePlus, ShoppingCart, SlidersHorizontal } from "lucide-react";
import { Callout } from "@/components/common/callout";
import { DataTable, type DataTableColumn } from "@/components/common/data-table";
import { ACTIVE_OPTIONS, ALL, FilterSelect, matchActive } from "@/components/common/filter-select";
import { Stat, StatGrid } from "@/components/common/stat";
import { StatusBadge } from "@/components/common/status-badge";
import { PageHeader } from "@/components/layout/page-header";
import { purchaseHref } from "@/components/purchasing/material-needs";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useUrlFilters } from "@/hooks/use-url-filters";
import { formatDate, formatDateTime, formatNumber, formatQty, formatYen } from "@/lib/formatting";
import { MATERIAL_STOCK_LEVEL } from "@/lib/status";
import { cn } from "@/lib/utils";
import { materialInventoryRows, type MaterialInventoryRow } from "@/selectors/inventory-views";
import { useDb, useToday } from "@/stores/db-store";
import { ItemStockSheet, operationHref } from "./inventory-parts";

const LEVEL_ORDER = { shortage: 0, reorder: 1, ok: 2 } as const;

const CHECK_OPTIONS = [
  { value: "alert", label: "在庫不足・発注点以下" },
  { value: "order", label: "発注が必要（見込み在庫が発注点以下）" },
  { value: "shortage", label: "在庫不足（安全在庫を下回る）" },
  { value: "incoming", label: "発注残あり" },
  { value: "planned", label: "使用予定あり" },
];

function matchCheck(r: MaterialInventoryRow, check: string): boolean {
  switch (check) {
    case "alert":
      return r.level !== "ok";
    case "order":
      return r.needsOrder;
    case "shortage":
      return r.level === "shortage";
    case "incoming":
      return r.onOrder > 0;
    case "planned":
      return r.required > 0;
    default:
      return true;
  }
}

export function MaterialInventoryView() {
  const today = useToday();
  const rows = useDb((db) => materialInventoryRows(db));
  const locations = useDb((db) => db.locations);
  const suppliers = useDb((db) => db.suppliers);
  // ダッシュボード・通知からは ?filter=alert、?focus=材料ID で開く
  const { values, set, clear, filtered } = useUrlFilters({ filter: ALL, grade: ALL, supplier: ALL, location: ALL, status: "active" });
  const focus = useUrlFilters({ focus: "" });

  const data = useMemo(
    () =>
      rows.filter(
        (r) =>
          matchActive(r.material.active, values.status) &&
          matchCheck(r, values.filter) &&
          (values.grade === ALL || r.material.grade === values.grade) &&
          (values.supplier === ALL || r.material.supplierId === values.supplier) &&
          (values.location === ALL || r.locations.some((l) => l.locationId === values.location) || r.material.locationId === values.location),
      ),
    [rows, values],
  );

  const summary = useMemo(() => {
    const active = rows.filter((r) => r.material.active);
    return {
      value: active.reduce((s, r) => s + r.value, 0),
      shortage: active.filter((r) => r.level === "shortage"),
      reorder: active.filter((r) => r.level === "reorder").length,
      order: active.filter((r) => r.needsOrder),
      incoming: active.filter((r) => r.onOrder > 0).length,
    };
  }, [rows]);

  const grades = useMemo(() => [...new Set(rows.map((r) => r.material.grade).filter(Boolean))].sort(), [rows]);
  const usedSuppliers = useMemo(() => suppliers.filter((s) => rows.some((r) => r.material.supplierId === s.id)), [suppliers, rows]);
  const materialLocations = locations.filter((l) => l.kind === "material");
  const locationName = (id: string) => locations.find((l) => l.id === id)?.name ?? "";
  const focused = rows.find((r) => r.material.id === focus.values.focus);

  const columns: DataTableColumn<MaterialInventoryRow>[] = [
    { id: "code", header: "材料コード", cell: (r) => <span className="num font-medium">{r.material.code}</span>, sortValue: (r) => r.material.code, className: "w-24" },
    {
      id: "name",
      header: "材料名",
      cell: (r) => (
        <div className="min-w-0">
          <p className="line-clamp-1 font-medium">
            {r.material.name}
            {!r.material.active && <span className="ml-1.5 rounded bg-muted px-1.5 py-0.5 text-[11px] font-normal text-muted-foreground">無効</span>}
          </p>
          <p className="truncate text-xs text-muted-foreground">{[r.material.grade, r.material.spec].filter(Boolean).join("・")}</p>
        </div>
      ),
      sortValue: (r) => r.material.name,
      csv: (r) => r.material.name,
    },
    {
      id: "stock",
      header: "在庫",
      align: "right",
      cell: (r) => <span className={cn("num font-medium whitespace-nowrap", r.level === "shortage" && "text-red-700")}>{formatQty(r.stock, r.unit)}</span>,
      sortValue: (r) => r.stock,
      csv: (r) => r.stock,
    },
    {
      id: "required",
      header: "使用予定",
      align: "right",
      cell: (r) => (r.required > 0 ? <span className="num whitespace-nowrap">{formatQty(r.required, r.unit)}</span> : <span className="text-muted-foreground">—</span>),
      sortValue: (r) => r.required,
      csv: (r) => r.required,
      hideBelow: "lg",
    },
    {
      id: "onOrder",
      header: "発注残",
      align: "right",
      cell: (r) =>
        r.onOrder > 0 ? (
          <div>
            <p className="num whitespace-nowrap">{formatQty(r.onOrder, r.unit)}</p>
            {r.nextReceipt && <p className={cn("num text-[11px]", r.nextReceipt < today ? "text-red-700" : "text-muted-foreground")}>{r.nextReceipt < today ? "遅れ " : ""}{formatDate(r.nextReceipt, "M/d")} 入荷予定</p>}
          </div>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
      sortValue: (r) => r.onOrder,
      csv: (r) => r.onOrder,
      hideBelow: "md",
    },
    {
      id: "projected",
      header: "見込み在庫",
      align: "right",
      cell: (r) => <span className={cn("num whitespace-nowrap", r.needsOrder && "font-medium text-amber-800")}>{formatQty(r.projected, r.unit)}</span>,
      sortValue: (r) => r.projected,
      csv: (r) => r.projected,
      hideBelow: "xl",
    },
    {
      id: "points",
      header: "安全在庫／発注点",
      align: "right",
      cell: (r) => (
        <span className="num whitespace-nowrap text-muted-foreground">
          {formatNumber(r.material.safetyStock, 3)}／{formatNumber(r.material.reorderPoint, 3)}
        </span>
      ),
      sortValue: (r) => r.material.reorderPoint,
      csv: (r) => `${r.material.safetyStock}／${r.material.reorderPoint}`,
      hideBelow: "xl",
    },
    {
      id: "level",
      header: "状態",
      cell: (r) => (
        <div className="flex flex-col items-start gap-0.5">
          <StatusBadge status={MATERIAL_STOCK_LEVEL[r.level]} />
          {r.needsOrder && <span className="text-[11px] text-amber-800">要発注 {formatQty(r.suggestedQty, r.unit)}</span>}
        </div>
      ),
      sortValue: (r) => LEVEL_ORDER[r.level] * 10 + (r.needsOrder ? 0 : 1),
      csv: (r) => MATERIAL_STOCK_LEVEL[r.level].label,
    },
    { id: "value", header: "在庫金額", align: "right", cell: (r) => formatYen(r.value), sortValue: (r) => r.value, hideBelow: "lg" },
    {
      id: "location",
      header: "保管場所",
      cell: (r) => (
        <span className="line-clamp-1 text-muted-foreground">
          {locationName(r.locations[0]?.locationId ?? r.material.locationId)}
          {r.locations.length > 1 && ` ほか${r.locations.length - 1}か所`}
        </span>
      ),
      sortValue: (r) => locationName(r.locations[0]?.locationId ?? r.material.locationId),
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
              <Button type="button" size="xs" variant="ghost" aria-label={`${r.material.name} の操作`}>
                操作
                <ChevronDown className="size-3" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuItem asChild>
                <Link href={purchaseHref([{ materialId: r.material.id, quantity: r.suggestedQty || r.material.reorderQty }])}>
                  <ShoppingCart className="size-4" />
                  発注する
                </Link>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild>
                <Link href={operationHref("inbound", "material", r.material.id)}>
                  <PackagePlus className="size-4" />
                  入庫
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link href={operationHref("issue", "material", r.material.id)}>
                  <PackageMinus className="size-4" />
                  出庫
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link href={operationHref("adjustment", "material", r.material.id)}>
                  <SlidersHorizontal className="size-4" />
                  在庫調整
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link href={operationHref("transfer", "material", r.material.id)}>
                  <ArrowLeftRight className="size-4" />
                  在庫移動
                </Link>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild>
                <Link href={`/inventory/transactions?item=${r.material.id}&period=all`}>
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
        title="材料在庫"
        description="材料ごとの在庫・使用予定・発注残と、安全在庫・発注点に対する状態です。行を押すと、保管場所ごとの在庫と操作が出ます。"
        actions={
          <>
            <Button asChild variant="outline" size="sm">
              <Link href="/inventory/stocktaking">
                <ClipboardCheck className="size-3.5" />
                棚卸
              </Link>
            </Button>
            <Button asChild size="sm">
              <Link href="/inventory/operations?type=material">
                <SlidersHorizontal className="size-3.5" />
                在庫処理
              </Link>
            </Button>
          </>
        }
      />
      {summary.shortage.length > 0 && values.filter !== "shortage" && (
        <Callout
          tone="danger"
          className="mb-4"
          title={`安全在庫を下回っている材料が ${summary.shortage.length}品目 あります`}
          action={
            <Button type="button" size="sm" variant="outline" onClick={() => set("filter", "shortage")}>
              在庫不足の材料を表示
            </Button>
          }
        >
          {summary.shortage
            .slice(0, 4)
            .map((r) => `${r.material.name}（在庫 ${formatQty(r.stock, r.unit)}／安全在庫 ${formatQty(r.material.safetyStock, r.unit)}）`)
            .join("、")}
          {summary.shortage.length > 4 && ` ほか${summary.shortage.length - 4}品目`}
        </Callout>
      )}
      <StatGrid className="mb-4">
        <Stat label="在庫金額" value={formatYen(summary.value)} note="在庫 × 単価（有効な材料）" />
        <Stat label="在庫不足" value={`${summary.shortage.length}品目`} tone={summary.shortage.length > 0 ? "danger" : "default"} note={`発注点以下は ${summary.reorder}品目`} />
        <Stat label="発注が必要" value={`${summary.order.length}品目`} tone={summary.order.length > 0 ? "warning" : "default"} note="見込み在庫（在庫＋発注残−使用予定）が発注点以下" />
        <Stat label="入荷待ち" value={`${summary.incoming}品目`} note="発注残がある材料" />
      </StatGrid>
      <DataTable
        data={data}
        columns={columns}
        getRowId={(r) => r.material.id}
        searchText={(r) => [r.material.code, r.material.name, r.material.grade, r.material.spec, r.supplierName].join(" ")}
        searchPlaceholder="材料コード・材料名・材質・規格・仕入先"
        filters={
          <>
            <FilterSelect label="確認" value={values.filter} onChange={(v) => set("filter", v)} options={CHECK_OPTIONS} />
            <FilterSelect label="材質" value={values.grade} onChange={(v) => set("grade", v)} options={grades.map((g) => ({ value: g, label: g }))} />
            <FilterSelect label="仕入先" value={values.supplier} onChange={(v) => set("supplier", v)} options={usedSuppliers.map((s) => ({ value: s.id, label: s.shortName || s.name }))} />
            <FilterSelect label="保管場所" value={values.location} onChange={(v) => set("location", v)} options={materialLocations.map((l) => ({ value: l.id, label: l.name }))} />
            <FilterSelect label="状態" value={values.status} onChange={(v) => set("status", v)} options={ACTIVE_OPTIONS} />
          </>
        }
        filtered={filtered}
        onClearFilters={clear}
        initialSort={{ id: "level" }}
        onRowClick={(r) => focus.set("focus", r.material.id)}
        selectedRowId={focus.values.focus || null}
        unit="品目"
        empty={{ title: "材料がありません", description: "材料マスタに材料を登録すると、ここに在庫が出ます。" }}
        footer={
          <div className="flex justify-end gap-6 px-3 py-2 text-xs text-muted-foreground">
            <span>
              表示中の在庫金額 <span className="num font-medium text-foreground">{formatYen(data.reduce((s, r) => s + r.value, 0))}</span>
            </span>
          </div>
        }
        csv={{
          fileName: "材料在庫",
          extra: [
            { header: "材質", value: (r) => r.material.grade },
            { header: "規格", value: (r) => r.material.spec },
            { header: "単位", value: (r) => r.unit },
            { header: "単価", value: (r) => r.material.unitPrice },
            { header: "標準発注量", value: (r) => r.material.reorderQty },
            { header: "発注の目安", value: (r) => r.suggestedQty },
            { header: "入荷予定日", value: (r) => r.nextReceipt ?? "" },
            { header: "主仕入先", value: (r) => r.supplierName },
            { header: "最終入出庫", value: (r) => formatDateTime(r.lastMovedAt) },
          ],
        }}
      />
      <ItemStockSheet itemType="material" itemId={focused ? focused.material.id : null} suggestedQty={focused?.suggestedQty} onClose={() => focus.set("focus", "")} />
    </>
  );
}
