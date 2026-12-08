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
import { formatDate, formatDateTime, formatNumber, formatYen } from "@/lib/formatting";
import { PURCHASE_ORDER_STATUS } from "@/lib/status";
import { cn } from "@/lib/utils";
import { monthStart } from "@/selectors/masters";
import { purchaseOrderRows, type PurchaseOrderRow } from "@/selectors/purchasing";
import { useDb, useToday } from "@/stores/db-store";
import type { PurchaseOrderStatus } from "@/types/transactions";

const STATUSES = Object.keys(PURCHASE_ORDER_STATUS) as PurchaseOrderStatus[];
const OPEN = "open";
const isOpen = (s: PurchaseOrderStatus) => s === "ordered" || s === "partially_received";

/** 納入予定日（過ぎたら赤、3日以内は黄色。文字でも示す） */
export function PoDueDate({ row, today }: { row: PurchaseOrderRow; today: string }) {
  if (!row.nextDue || row.status === "cancelled" || row.status === "received") return <span className="text-muted-foreground">—</span>;
  const days = daysBetween(today, row.nextDue);
  const open = isOpen(row.status);
  return (
    <span className={cn("num whitespace-nowrap", row.overdue && "font-medium text-red-700", open && !row.overdue && days <= 3 && "font-medium text-amber-700")}>
      {formatDate(row.nextDue)}
      {row.overdue ? <span className="ml-1 text-[11px]">遅れ</span> : open && days <= 3 && <span className="ml-1 text-[11px]">{days === 0 ? "今日" : `あと${days}日`}</span>}
    </span>
  );
}

export function PurchaseOrderList() {
  const today = useToday();
  const rows = useDb((db) => purchaseOrderRows(db, today));
  const suppliers = useDb((db) => db.suppliers);
  const materials = useDb((db) => db.materials);
  const employees = useDb((db) => db.employees);
  const locations = useDb((db) => db.locations);
  const { values, set, clear, filtered } = useUrlFilters({ status: ALL, supplier: ALL, material: ALL, buyer: ALL, filter: ALL });

  const data = useMemo(
    () =>
      rows.filter(
        (r) =>
          (values.status === ALL || (values.status === OPEN ? isOpen(r.status) : r.status === values.status)) &&
          (values.supplier === ALL || r.po.supplierId === values.supplier) &&
          (values.material === ALL || r.po.lines.some((l) => l.materialId === values.material)) &&
          (values.buyer === ALL || r.po.buyerId === values.buyer) &&
          (values.filter === ALL ||
            (values.filter === "overdue" && r.overdue) ||
            (values.filter === "due3" && isOpen(r.status) && !r.overdue && !!r.nextDue && r.nextDue <= addDaysISO(today, 3))),
      ),
    [rows, values, today],
  );

  const summary = useMemo(() => {
    const open = rows.filter((r) => isOpen(r.status));
    const month = monthStart(today);
    const thisMonth = rows.filter((r) => r.po.state !== "cancelled" && r.po.state !== "draft" && r.po.orderDate >= month && r.po.orderDate <= today);
    return {
      open: open.length,
      openAmount: open.reduce((s, r) => s + r.openAmount, 0),
      month: thisMonth.length,
      monthAmount: thisMonth.reduce((s, r) => s + r.amount, 0),
      overdue: rows.filter((r) => r.overdue).length,
      draft: rows.filter((r) => r.status === "draft").length,
    };
  }, [rows, today]);

  const supplierName = (r: PurchaseOrderRow) => nameById(suppliers, r.po.supplierId);
  const items = (r: PurchaseOrderRow) => r.po.lines.map((l) => nameById(materials, l.materialId)).join("、");

  const columns: DataTableColumn<PurchaseOrderRow>[] = [
    {
      id: "number",
      header: "発注番号",
      cell: (r) => (
        <Link href={`/purchasing/${r.po.id}`} className="num font-medium hover:text-primary hover:underline" onClick={(e) => e.stopPropagation()}>
          {r.po.number}
        </Link>
      ),
      sortValue: (r) => r.po.number,
      className: "w-32",
    },
    { id: "orderDate", header: "発注日", cell: (r) => <span className="num">{formatDate(r.po.orderDate)}</span>, sortValue: (r) => r.po.orderDate, className: "w-28", hideBelow: "sm" },
    {
      id: "supplier",
      header: "仕入先・材料",
      cell: (r) => (
        <div className="min-w-0">
          <p className="line-clamp-1 font-medium">{supplierName(r)}</p>
          <p className="line-clamp-1 text-xs text-muted-foreground">
            {nameById(materials, r.po.lines[0]?.materialId)}
            {r.po.lines.length > 1 && ` ほか${r.po.lines.length - 1}件`}
          </p>
        </div>
      ),
      sortValue: supplierName,
      csvHeader: "仕入先",
      csv: supplierName,
    },
    { id: "buyer", header: "購買担当", cell: (r) => nameById(employees, r.po.buyerId) || "—", sortValue: (r) => nameById(employees, r.po.buyerId), hideBelow: "lg" },
    { id: "amount", header: "金額（税抜）", align: "right", cell: (r) => formatYen(r.amount), sortValue: (r) => r.amount },
    {
      id: "open",
      header: "発注残",
      align: "right",
      cell: (r) => <span className={cn("num", r.openAmount === 0 && "text-muted-foreground")}>{r.openAmount ? formatYen(r.openAmount) : "—"}</span>,
      sortValue: (r) => r.openAmount,
      hideBelow: "xl",
      csvHeader: "発注残（税抜）",
    },
    { id: "due", header: "次の納入予定", cell: (r) => <PoDueDate row={r} today={today} />, sortValue: (r) => r.nextDue, hideBelow: "md", csv: (r) => r.nextDue ?? "" },
    {
      id: "lines",
      header: "入荷",
      align: "right",
      cell: (r) => (
        <span className="num text-xs text-muted-foreground">
          {r.receivedLines}／{r.orderedQtyLines}行
        </span>
      ),
      sortValue: (r) => r.receivedLines / Math.max(1, r.orderedQtyLines),
      hideBelow: "lg",
      csvHeader: "入荷済の明細数",
      csv: (r) => r.receivedLines,
    },
    { id: "status", header: "状態", cell: (r) => <StatusBadge status={PURCHASE_ORDER_STATUS[r.status]} />, sortValue: (r) => STATUSES.indexOf(r.status), csv: (r) => PURCHASE_ORDER_STATUS[r.status].label },
  ];

  const usedSuppliers = useMemo(() => suppliers.filter((s) => rows.some((r) => r.po.supplierId === s.id)), [suppliers, rows]);
  const usedMaterials = useMemo(() => materials.filter((m) => rows.some((r) => r.po.lines.some((l) => l.materialId === m.id))), [materials, rows]);
  const usedBuyers = useMemo(() => employees.filter((e) => rows.some((r) => r.po.buyerId === e.id)), [employees, rows]);

  const newHref = (() => {
    if (values.material !== ALL) return `/purchasing/new?items=${values.material}:0`;
    if (values.supplier !== ALL) return `/purchasing/new?supplier=${values.supplier}`;
    return "/purchasing/new";
  })();

  return (
    <>
      <PageHeader
        title="発注管理"
        description="材料の発注を登録・管理します。入荷は発注の詳細画面か「入荷登録」から登録します。"
        actions={
          <Button asChild size="sm">
            <Link href={newHref}>
              <Plus className="size-4" />
              新規登録
            </Link>
          </Button>
        }
      />
      <StatGrid className="mb-4">
        <Stat label="入荷待ちの発注" value={`${formatNumber(summary.open)}件`} note={`発注残 ${formatYen(summary.openAmount)}（税抜）`} />
        <Stat label="今月の発注" value={`${formatNumber(summary.month)}件`} note={`金額 ${formatYen(summary.monthAmount)}（税抜）`} />
        <Stat label="納入遅れ" value={`${formatNumber(summary.overdue)}件`} tone={summary.overdue > 0 ? "danger" : "default"} note="納入予定日を過ぎて入荷が終わっていない発注" />
        <Stat label="作成中" value={`${formatNumber(summary.draft)}件`} tone={summary.draft > 0 ? "warning" : "default"} note="まだ仕入先に発注していないもの" />
      </StatGrid>
      <DataTable
        data={data}
        columns={columns}
        getRowId={(r) => r.po.id}
        searchText={(r) => [r.po.number, supplierName(r), items(r), r.po.note, nameById(employees, r.po.buyerId)].join(" ")}
        searchPlaceholder="発注番号・仕入先・材料"
        filters={
          <>
            <FilterSelect
              label="状態"
              value={values.status}
              onChange={(v) => set("status", v)}
              options={[{ value: OPEN, label: "入荷待ち（発注済み・一部入荷）" }, ...STATUSES.map((s) => ({ value: s, label: PURCHASE_ORDER_STATUS[s].label }))]}
            />
            <FilterSelect
              label="納入予定"
              value={values.filter}
              onChange={(v) => set("filter", v)}
              options={[
                { value: "overdue", label: "遅れている" },
                { value: "due3", label: "3日以内" },
              ]}
            />
            <FilterSelect label="仕入先" value={values.supplier} onChange={(v) => set("supplier", v)} options={usedSuppliers.map((s) => ({ value: s.id, label: s.name }))} />
            <FilterSelect label="材料" value={values.material} onChange={(v) => set("material", v)} options={usedMaterials.map((m) => ({ value: m.id, label: `${m.name}（${m.code}）`, group: m.grade || "その他" }))} />
            <FilterSelect label="購買担当" value={values.buyer} onChange={(v) => set("buyer", v)} options={usedBuyers.map((e) => ({ value: e.id, label: e.name }))} />
          </>
        }
        filtered={filtered}
        onClearFilters={clear}
        initialSort={{ id: "number", desc: true }}
        rowHref={(r) => `/purchasing/${r.po.id}`}
        rowClassName={(r) => (r.status === "cancelled" ? "text-muted-foreground" : r.overdue ? "bg-red-50/40" : undefined)}
        empty={{
          title: "発注はまだありません",
          description: "「新規登録」から材料の発注を登録してください。",
          action: (
            <Button asChild size="sm">
              <Link href="/purchasing/new">発注を登録する</Link>
            </Button>
          ),
        }}
        csv={{
          fileName: "発注一覧",
          extra: [
            { header: "材料", value: items },
            { header: "納入場所", value: (r) => nameById(locations, r.po.deliveryLocationId) },
            { header: "備考", value: (r) => r.po.note },
            { header: "登録日時", value: (r) => formatDateTime(r.po.createdAt) },
            { header: "更新日時", value: (r) => formatDateTime(r.po.updatedAt) },
          ],
        }}
      />
    </>
  );
}
