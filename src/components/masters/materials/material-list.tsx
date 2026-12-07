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
import { formatDateTime, formatNumber, formatYen } from "@/lib/formatting";
import { activeStatus, MATERIAL_STOCK_LEVEL } from "@/lib/status";
import { cn } from "@/lib/utils";
import { materialStockRows } from "@/selectors/masters";
import { useDb } from "@/stores/db-store";
import type { Material } from "@/types/masters";
import { MASTER_META } from "../master-config";
import { nameById } from "../options";

const META = MASTER_META.materials;
const LEVEL_ORDER = { shortage: 0, reorder: 1, ok: 2 } as const;

export function MaterialList() {
  const materials = useDb((db) => db.materials);
  const suppliers = useDb((db) => db.suppliers);
  const units = useDb((db) => db.units);
  const locations = useDb((db) => db.locations);
  const stock = useDb((db) => materialStockRows(db));
  const { values, set, clear, filtered } = useUrlFilters({ status: ALL, level: ALL, supplier: ALL, grade: ALL });

  const grades = useMemo(() => [...new Set(materials.map((m) => m.grade).filter(Boolean))].sort(), [materials]);
  const rows = useMemo(
    () =>
      materials.filter(
        (m) =>
          matchActive(m.active, values.status) &&
          (values.level === ALL || stock.get(m.id)?.level === values.level) &&
          (values.supplier === ALL || m.supplierId === values.supplier) &&
          (values.grade === ALL || m.grade === values.grade),
      ),
    [materials, values, stock],
  );
  const unit = (m: Material) => nameById(units, m.unitId);

  const columns: DataTableColumn<Material>[] = [
    { id: "code", header: "材料コード", cell: (m) => <span className="num font-medium">{m.code}</span>, sortValue: (m) => m.code, className: "w-24" },
    {
      id: "name",
      header: "材料名",
      cell: (m) => (
        <div className="min-w-0">
          <Link href={`${META.href}/${m.id}`} className="font-medium hover:text-primary hover:underline" onClick={(e) => e.stopPropagation()}>
            {m.name}
          </Link>
          <p className="truncate text-xs text-muted-foreground">{[m.grade, m.spec].filter(Boolean).join("・")}</p>
        </div>
      ),
      sortValue: (m) => m.name,
      csv: (m) => m.name,
    },
    { id: "supplier", header: "主仕入先", cell: (m) => <span className="text-xs">{nameById(suppliers, m.supplierId)}</span>, sortValue: (m) => nameById(suppliers, m.supplierId), hideBelow: "lg" },
    { id: "price", header: "単価", align: "right", cell: (m) => `${formatYen(m.unitPrice)}/${unit(m)}`, sortValue: (m) => m.unitPrice, hideBelow: "md", csvHeader: "単価（円）", csv: (m) => m.unitPrice },
    {
      id: "stock",
      header: "在庫",
      align: "right",
      cell: (m) => {
        const s = stock.get(m.id);
        return (
          <span className={cn(s?.level === "shortage" && "font-medium text-red-700")}>
            {formatNumber(s?.stock ?? 0, 2)}
            <span className="ml-0.5 text-xs text-muted-foreground">{unit(m)}</span>
          </span>
        );
      },
      sortValue: (m) => stock.get(m.id)?.stock ?? 0,
    },
    { id: "reorder", header: "発注点", align: "right", cell: (m) => formatNumber(m.reorderPoint, 2), sortValue: (m) => m.reorderPoint, hideBelow: "xl" },
    { id: "safety", header: "安全在庫", align: "right", cell: (m) => formatNumber(m.safetyStock, 2), sortValue: (m) => m.safetyStock, hideBelow: "xl" },
    { id: "onOrder", header: "発注残", align: "right", cell: (m) => (stock.get(m.id)?.onOrder ? formatNumber(stock.get(m.id)!.onOrder, 2) : "—"), sortValue: (m) => stock.get(m.id)?.onOrder ?? 0, hideBelow: "lg" },
    {
      id: "level",
      header: "在庫状態",
      cell: (m) => <StatusBadge status={MATERIAL_STOCK_LEVEL[stock.get(m.id)?.level ?? "ok"]} />,
      sortValue: (m) => LEVEL_ORDER[stock.get(m.id)?.level ?? "ok"],
      csv: (m) => MATERIAL_STOCK_LEVEL[stock.get(m.id)?.level ?? "ok"].label,
    },
    { id: "status", header: "状態", cell: (m) => <StatusBadge status={activeStatus(m.active)} />, sortValue: (m) => (m.active ? 0 : 1), hideBelow: "md", csv: (m) => (m.active ? "有効" : "無効") },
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
        getRowId={(m) => m.id}
        searchText={(m) => [m.code, m.name, m.grade, m.spec, nameById(suppliers, m.supplierId)].join(" ")}
        searchPlaceholder="材料コード・材料名・材質・規格"
        filters={
          <>
            <FilterSelect label="状態" value={values.status} onChange={(v) => set("status", v)} options={ACTIVE_OPTIONS} />
            <FilterSelect
              label="在庫状態"
              value={values.level}
              onChange={(v) => set("level", v)}
              options={(["shortage", "reorder", "ok"] as const).map((k) => ({ value: k, label: MATERIAL_STOCK_LEVEL[k].label }))}
            />
            <FilterSelect label="材質" value={values.grade} onChange={(v) => set("grade", v)} options={grades.map((g) => ({ value: g, label: g }))} />
            <FilterSelect label="主仕入先" value={values.supplier} onChange={(v) => set("supplier", v)} options={suppliers.map((s) => ({ value: s.id, label: s.shortName || s.name }))} />
          </>
        }
        filtered={filtered}
        onClearFilters={clear}
        initialSort={{ id: "code" }}
        rowHref={(m) => `${META.href}/${m.id}`}
        rowClassName={(m) => (m.active ? undefined : "text-muted-foreground")}
        unit="品目"
        empty={{
          title: "材料が登録されていません",
          action: (
            <Button asChild size="sm">
              <Link href={`${META.href}/new`}>材料を登録する</Link>
            </Button>
          ),
        }}
        csv={{
          fileName: "材料マスタ",
          extra: [
            { header: "材質", value: (m) => m.grade },
            { header: "規格", value: (m) => m.spec },
            { header: "単位", value: (m) => unit(m) },
            { header: "標準発注量", value: (m) => m.reorderQty },
            { header: "主仕入先", value: (m) => nameById(suppliers, m.supplierId) },
            { header: "保管場所", value: (m) => nameById(locations, m.locationId) },
            { header: "備考", value: (m) => m.note },
            { header: "登録日時", value: (m) => formatDateTime(m.createdAt) },
            { header: "更新日時", value: (m) => formatDateTime(m.updatedAt) },
          ],
        }}
      />
    </>
  );
}
