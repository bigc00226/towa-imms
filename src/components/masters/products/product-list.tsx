"use client";

import { useMemo } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import { DataTable, type DataTableColumn } from "@/components/common/data-table";
import { ACTIVE_OPTIONS, ALL, FilterSelect, matchActive } from "@/components/common/filter-select";
import { StatusBadge } from "@/components/common/status-badge";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { useUrlFilters } from "@/hooks/use-url-filters";
import { formatDateTime, formatNumber, formatPercent, formatYen } from "@/lib/formatting";
import { activeStatus } from "@/lib/status";
import { cn } from "@/lib/utils";
import { productStockRows, type ProductStockRow } from "@/selectors/masters";
import { useDb } from "@/stores/db-store";
import type { Product } from "@/types/masters";
import { MASTER_META } from "../master-config";
import { nameById } from "../options";

const META = MASTER_META.products;

type StockState = "short" | "none" | "ok";
const STOCK_STATE_LABEL: Record<StockState, string> = { short: "安全在庫割れ", none: "在庫なし", ok: "在庫あり" };

function stockState(p: Product, s: ProductStockRow | undefined): StockState {
  const stock = s?.stock ?? 0;
  if (stock <= 0) return "none";
  if (p.safetyStock > 0 && (s?.free ?? 0) < p.safetyStock) return "short";
  return "ok";
}

const marginOf = (p: Product) => (p.standardPrice > 0 ? (p.standardPrice - p.standardCost) / p.standardPrice : null);

export function ProductList() {
  const products = useDb((db) => db.products);
  const units = useDb((db) => db.units);
  const locations = useDb((db) => db.locations);
  const stock = useDb((db) => productStockRows(db));
  const { values, set, clear, filtered } = useUrlFilters({ status: ALL, category: ALL, stock: ALL });

  const categories = useMemo(() => [...new Set(products.map((p) => p.category).filter(Boolean))].sort(), [products]);
  const rows = useMemo(
    () =>
      products.filter(
        (p) =>
          matchActive(p.active, values.status) &&
          (values.category === ALL || p.category === values.category) &&
          (values.stock === ALL || stockState(p, stock.get(p.id)) === values.stock),
      ),
    [products, values, stock],
  );
  const unit = (p: Product) => nameById(units, p.unitId);

  const columns: DataTableColumn<Product>[] = [
    { id: "code", header: "品番", cell: (p) => <span className="num font-medium">{p.code}</span>, sortValue: (p) => p.code, className: "w-28" },
    {
      id: "name",
      header: "品名",
      cell: (p) => (
        <div className="min-w-0">
          <Link href={`${META.href}/${p.id}`} className="font-medium hover:text-primary hover:underline" onClick={(e) => e.stopPropagation()}>
            {p.name}
          </Link>
          <p className="truncate text-xs text-muted-foreground">{[p.category, p.drawingNo && `図番 ${p.drawingNo}`].filter(Boolean).join("・")}</p>
        </div>
      ),
      sortValue: (p) => p.name,
      csv: (p) => p.name,
    },
    { id: "price", header: "標準単価", align: "right", cell: (p) => formatYen(p.standardPrice), sortValue: (p) => p.standardPrice, hideBelow: "md", csvHeader: "標準単価（円）", csv: (p) => p.standardPrice },
    { id: "cost", header: "標準原価", align: "right", cell: (p) => formatYen(p.standardCost), sortValue: (p) => p.standardCost, hideBelow: "lg", csvHeader: "標準原価（円）", csv: (p) => p.standardCost },
    {
      id: "margin",
      header: "粗利率",
      align: "right",
      cell: (p) => {
        const m = marginOf(p);
        return <span className={cn(m !== null && m < 0.15 && "text-amber-700", m !== null && m < 0 && "font-medium text-red-700")}>{formatPercent(m)}</span>;
      },
      sortValue: (p) => marginOf(p) ?? -Infinity,
      hideBelow: "xl",
      csv: (p) => {
        const m = marginOf(p);
        return m === null ? "" : Math.round(m * 1000) / 10;
      },
      csvHeader: "粗利率（%）",
    },
    {
      id: "stock",
      header: "在庫",
      align: "right",
      cell: (p) => {
        const s = stock.get(p.id);
        return (
          <span className={cn(stockState(p, s) === "short" && "font-medium text-red-700")}>
            {formatNumber(s?.stock ?? 0, 3)}
            <span className="ml-0.5 text-xs text-muted-foreground">{unit(p)}</span>
          </span>
        );
      },
      sortValue: (p) => stock.get(p.id)?.stock ?? 0,
    },
    { id: "allocated", header: "引当済", align: "right", cell: (p) => formatNumber(stock.get(p.id)?.allocated ?? 0, 3), sortValue: (p) => stock.get(p.id)?.allocated ?? 0, hideBelow: "lg" },
    { id: "free", header: "引当可能", align: "right", cell: (p) => formatNumber(stock.get(p.id)?.free ?? 0, 3), sortValue: (p) => stock.get(p.id)?.free ?? 0, hideBelow: "lg" },
    {
      id: "inProduction",
      header: "生産中",
      align: "right",
      cell: (p) => (stock.get(p.id)?.inProduction ? formatNumber(stock.get(p.id)!.inProduction, 3) : "—"),
      sortValue: (p) => stock.get(p.id)?.inProduction ?? 0,
      hideBelow: "xl",
    },
    { id: "status", header: "状態", cell: (p) => <StatusBadge status={activeStatus(p.active)} />, sortValue: (p) => (p.active ? 0 : 1), hideBelow: "md", csv: (p) => (p.active ? "有効" : "無効") },
  ];

  return (
    <>
      <PageHeader
        title={META.title}
        description={META.description}
        actions={
          <Button asChild size="sm">
            <Link href={`${META.href}/new`}>
              <Plus className="size-4" />
              新規登録
            </Link>
          </Button>
        }
      />
      <DataTable
        data={rows}
        columns={columns}
        getRowId={(p) => p.id}
        searchText={(p) => [p.code, p.name, p.category, p.drawingNo].join(" ")}
        searchPlaceholder="品番・品名・分類・図番"
        filters={
          <>
            <FilterSelect label="状態" value={values.status} onChange={(v) => set("status", v)} options={ACTIVE_OPTIONS} />
            <FilterSelect label="分類" value={values.category} onChange={(v) => set("category", v)} options={categories.map((c) => ({ value: c, label: c }))} />
            <FilterSelect
              label="在庫"
              value={values.stock}
              onChange={(v) => set("stock", v)}
              options={(["short", "none", "ok"] as const).map((k) => ({ value: k, label: STOCK_STATE_LABEL[k] }))}
            />
          </>
        }
        filtered={filtered}
        onClearFilters={clear}
        initialSort={{ id: "code" }}
        rowHref={(p) => `${META.href}/${p.id}`}
        rowClassName={(p) => (p.active ? undefined : "text-muted-foreground")}
        unit="品目"
        empty={{
          title: "製品が登録されていません",
          action: (
            <Button asChild size="sm">
              <Link href={`${META.href}/new`}>製品を登録する</Link>
            </Button>
          ),
        }}
        csv={{
          fileName: "製品マスタ",
          extra: [
            { header: "分類", value: (p) => p.category },
            { header: "図番", value: (p) => p.drawingNo },
            { header: "単位", value: (p) => unit(p) },
            { header: "保管場所", value: (p) => nameById(locations, p.locationId) },
            { header: "安全在庫", value: (p) => p.safetyStock },
            { header: "標準製造日数", value: (p) => p.leadTimeDays },
            { header: "材料数", value: (p) => p.bom.length },
            { header: "工程数", value: (p) => p.routing.length },
            { header: "備考", value: (p) => p.note },
            { header: "登録日時", value: (p) => formatDateTime(p.createdAt) },
            { header: "更新日時", value: (p) => formatDateTime(p.updatedAt) },
          ],
        }}
      />
    </>
  );
}
