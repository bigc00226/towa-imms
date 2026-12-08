"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { PackageCheck } from "lucide-react";
import { DataTable, type DataTableColumn } from "@/components/common/data-table";
import { ALL, FilterSelect } from "@/components/common/filter-select";
import { nameById } from "@/components/masters/options";
import { Button } from "@/components/ui/button";
import { useUrlFilters } from "@/hooks/use-url-filters";
import { addDaysISO, daysBetween } from "@/lib/dates";
import { formatDate, formatQty, formatYen } from "@/lib/formatting";
import { cn } from "@/lib/utils";
import { openPurchaseLines, type OpenPurchaseLine } from "@/selectors/purchasing";
import { useDb, useToday } from "@/stores/db-store";
import { ReceiveDialog } from "./receive-dialog";

/** 納入予定日の絞り込み */
export function dueMatches(row: OpenPurchaseLine, due: string, today: string): boolean {
  if (due === ALL) return true;
  if (due === "overdue") return row.overdueDays > 0;
  if (due === "today") return row.line.dueDate <= today;
  if (due === "week") return row.line.dueDate <= addDaysISO(today, 7);
  return true;
}

export function OpenDue({ row, today }: { row: OpenPurchaseLine; today: string }) {
  const days = daysBetween(today, row.line.dueDate);
  return (
    <span className={cn("num whitespace-nowrap", row.overdueDays > 0 && "font-medium text-red-700", row.overdueDays === 0 && days <= 3 && "font-medium text-amber-700")}>
      {formatDate(row.line.dueDate)}
      {row.overdueDays > 0 ? <span className="ml-1 text-[11px]">{row.overdueDays}日遅れ</span> : days <= 3 && <span className="ml-1 text-[11px]">{days === 0 ? "今日" : `あと${days}日`}</span>}
    </span>
  );
}

/**
 * 発注残（発注済みで入荷していない明細）の一覧。入荷登録画面と発注残一覧で使う。
 * 行の「入荷」から、その明細の入荷を登録できる。
 */
export function OpenLinesTable({ csvName, defaultDue = ALL }: { csvName: string; defaultDue?: string }) {
  const today = useToday();
  const rows = useDb((db) => openPurchaseLines(db, today));
  const suppliers = useDb((db) => db.suppliers);
  const materials = useDb((db) => db.materials);
  const units = useDb((db) => db.units);
  const { values, set, clear, filtered } = useUrlFilters({ supplier: ALL, material: ALL, due: defaultDue });
  const [receiving, setReceiving] = useState<OpenPurchaseLine | null>(null);

  const data = useMemo(
    () =>
      rows.filter(
        (r) =>
          (values.supplier === ALL || r.po.supplierId === values.supplier) &&
          (values.material === ALL || r.line.materialId === values.material) &&
          dueMatches(r, values.due, today),
      ),
    [rows, values, today],
  );

  const unitOf = (r: OpenPurchaseLine) => nameById(units, materials.find((m) => m.id === r.line.materialId)?.unitId);
  const supplierName = (r: OpenPurchaseLine) => nameById(suppliers, r.po.supplierId);
  const materialName = (r: OpenPurchaseLine) => nameById(materials, r.line.materialId);

  const columns: DataTableColumn<OpenPurchaseLine>[] = [
    { id: "due", header: "納入予定日", cell: (r) => <OpenDue row={r} today={today} />, sortValue: (r) => r.line.dueDate, csv: (r) => r.line.dueDate, className: "w-36" },
    {
      id: "po",
      header: "発注番号",
      cell: (r) => (
        <Link href={`/purchasing/${r.po.id}`} className="num font-medium whitespace-nowrap hover:text-primary hover:underline" onClick={(e) => e.stopPropagation()}>
          {r.po.number}
        </Link>
      ),
      sortValue: (r) => r.po.number,
      csv: (r) => r.po.number,
      className: "w-32",
      hideBelow: "sm",
    },
    { id: "supplier", header: "仕入先", cell: (r) => <span className="line-clamp-1">{supplierName(r)}</span>, sortValue: supplierName, csv: supplierName, hideBelow: "md" },
    {
      id: "material",
      header: "材料",
      cell: (r) => (
        <div className="min-w-0">
          <p className="line-clamp-1">{materialName(r)}</p>
          <p className="num text-xs text-muted-foreground">{materials.find((m) => m.id === r.line.materialId)?.code}</p>
        </div>
      ),
      sortValue: materialName,
      csv: materialName,
    },
    { id: "ordered", header: "発注数", align: "right", cell: (r) => <span className="num whitespace-nowrap">{formatQty(r.line.quantity, unitOf(r))}</span>, sortValue: (r) => r.line.quantity, csv: (r) => r.line.quantity, hideBelow: "lg" },
    {
      id: "received",
      header: "入荷済",
      align: "right",
      cell: (r) => <span className="num whitespace-nowrap text-muted-foreground">{r.received ? formatQty(r.received, unitOf(r)) : "—"}</span>,
      sortValue: (r) => r.received,
      csv: (r) => r.received,
      hideBelow: "lg",
    },
    { id: "remaining", header: "発注残", align: "right", cell: (r) => <span className="num font-medium whitespace-nowrap">{formatQty(r.remaining, unitOf(r))}</span>, sortValue: (r) => r.remaining, csv: (r) => r.remaining },
    { id: "amount", header: "残金額（税抜）", align: "right", cell: (r) => formatYen(r.remainingAmount), sortValue: (r) => r.remainingAmount, csv: (r) => r.remainingAmount, hideBelow: "sm" },
    {
      id: "action",
      header: "操作",
      headerClassName: "text-right",
      cell: (r) => (
        <Button
          type="button"
          size="xs"
          variant="outline"
          onClick={(e) => {
            e.stopPropagation();
            setReceiving(r);
          }}
          aria-label={`${r.po.number} ${materialName(r)} の入荷を登録`}
        >
          <PackageCheck className="size-3.5" />
          入荷
        </Button>
      ),
      className: "w-20 text-right",
    },
  ];

  const usedSuppliers = useMemo(() => suppliers.filter((s) => rows.some((r) => r.po.supplierId === s.id)), [suppliers, rows]);
  const usedMaterials = useMemo(() => materials.filter((m) => rows.some((r) => r.line.materialId === m.id)), [materials, rows]);

  return (
    <>
      <DataTable
        data={data}
        columns={columns}
        getRowId={(r) => r.line.id}
        searchText={(r) => [r.po.number, supplierName(r), materialName(r), materials.find((m) => m.id === r.line.materialId)?.code, r.line.note].join(" ")}
        searchPlaceholder="発注番号・仕入先・材料"
        filters={
          <>
            <FilterSelect
              label="納入予定"
              value={values.due}
              onChange={(v) => set("due", v)}
              options={[
                { value: "overdue", label: "遅れている" },
                { value: "today", label: "今日まで（遅れを含む）" },
                { value: "week", label: "1週間以内（遅れを含む）" },
              ]}
            />
            <FilterSelect label="仕入先" value={values.supplier} onChange={(v) => set("supplier", v)} options={usedSuppliers.map((s) => ({ value: s.id, label: s.name }))} />
            <FilterSelect label="材料" value={values.material} onChange={(v) => set("material", v)} options={usedMaterials.map((m) => ({ value: m.id, label: `${m.name}（${m.code}）`, group: m.grade || "その他" }))} />
          </>
        }
        filtered={filtered}
        onClearFilters={clear}
        initialSort={{ id: "due", desc: false }}
        rowHref={(r) => `/purchasing/${r.po.id}`}
        rowClassName={(r) => (r.overdueDays > 0 ? "bg-red-50/40" : undefined)}
        empty={{ title: "入荷待ちの発注はありません", description: "発注済みの材料はすべて入荷しています。" }}
        csv={{ fileName: csvName, extra: [{ header: "発注日", value: (r) => r.po.orderDate }, { header: "単価", value: (r) => r.line.unitPrice }, { header: "遅れ日数", value: (r) => r.overdueDays }] }}
      />
      {receiving && <ReceiveDialog po={receiving.po} line={receiving.line} onClose={() => setReceiving(null)} />}
    </>
  );
}
