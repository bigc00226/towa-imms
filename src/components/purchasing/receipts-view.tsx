"use client";

import { useMemo } from "react";
import Link from "next/link";
import { Undo2 } from "lucide-react";
import { toast } from "sonner";
import { useConfirm } from "@/components/common/confirm-dialog";
import { DataTable, type DataTableColumn } from "@/components/common/data-table";
import { ALL, FilterSelect } from "@/components/common/filter-select";
import { Stat, StatGrid } from "@/components/common/stat";
import { PageHeader } from "@/components/layout/page-header";
import { nameById } from "@/components/masters/options";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useUrlFilters } from "@/hooks/use-url-filters";
import { lineAmount } from "@/lib/calculations/money";
import { addDaysISO } from "@/lib/dates";
import { formatDate, formatDateTime, formatNumber, formatQty, formatYen } from "@/lib/formatting";
import { cn } from "@/lib/utils";
import { monthStart } from "@/selectors/masters";
import { openPurchaseLines } from "@/selectors/purchasing";
import { cancelReceipt } from "@/services/purchasing";
import { useDb, useRun, useToday } from "@/stores/db-store";
import type { Receipt } from "@/types/transactions";
import { OpenLinesTable } from "./open-lines-table";

export function ReceiptsView() {
  const today = useToday();
  const tab = useUrlFilters({ tab: "open" });
  const open = useDb((db) => openPurchaseLines(db, today));
  const receipts = useDb((db) => db.receipts);

  const summary = useMemo(() => {
    const week = addDaysISO(today, 7);
    const month = monthStart(today);
    const thisMonth = receipts.filter((r) => !r.cancelled && r.date >= month && r.date <= today);
    return {
      today: open.filter((r) => r.line.dueDate === today).length,
      overdue: open.filter((r) => r.overdueDays > 0).length,
      week: open.filter((r) => r.line.dueDate > today && r.line.dueDate <= week).length,
      monthCount: thisMonth.length,
      monthAmount: thisMonth.reduce((s, r) => s + lineAmount(r.quantity, r.unitPrice), 0),
    };
  }, [open, receipts, today]);

  return (
    <>
      <PageHeader title="入荷登録" description="仕入先から届いた材料の入荷を登録します。発注残より少ない数を登録すると分納になり、残りは入荷待ちのまま残ります。" />
      <StatGrid className="mb-4">
        <Stat label="今日入荷予定" value={`${formatNumber(summary.today)}行`} note="納入予定日が今日の発注明細" />
        <Stat label="納入遅れ" value={`${formatNumber(summary.overdue)}行`} tone={summary.overdue > 0 ? "danger" : "default"} note="納入予定日を過ぎて入荷していない明細" />
        <Stat label="1週間以内に入荷予定" value={`${formatNumber(summary.week)}行`} note="明日から7日後まで" />
        <Stat label="今月の入荷" value={`${formatNumber(summary.monthCount)}件`} note={`金額 ${formatYen(summary.monthAmount)}（税抜）`} />
      </StatGrid>
      <Tabs value={tab.values.tab} onValueChange={(v) => tab.set("tab", v)} className="gap-3">
        <TabsList>
          <TabsTrigger value="open">入荷待ち（{open.length}）</TabsTrigger>
          <TabsTrigger value="history">入荷履歴</TabsTrigger>
        </TabsList>
        <TabsContent value="open">
          <OpenLinesTable csvName="入荷待ち一覧" />
        </TabsContent>
        <TabsContent value="history">
          <ReceiptHistory />
        </TabsContent>
      </Tabs>
    </>
  );
}

const PERIODS = [
  { value: "month", label: "今月" },
  { value: "last", label: "先月" },
  { value: "90", label: "直近90日" },
];

function ReceiptHistory() {
  const today = useToday();
  const run = useRun();
  const confirm = useConfirm();
  const receipts = useDb((db) => db.receipts);
  const purchaseOrders = useDb((db) => db.purchaseOrders);
  const suppliers = useDb((db) => db.suppliers);
  const materials = useDb((db) => db.materials);
  const units = useDb((db) => db.units);
  const locations = useDb((db) => db.locations);
  const employees = useDb((db) => db.employees);
  const { values, set, clear, filtered } = useUrlFilters({ period: ALL, supplier: ALL, material: ALL, state: "valid" });

  const poById = useMemo(() => new Map(purchaseOrders.map((p) => [p.id, p])), [purchaseOrders]);
  const supplierOf = (r: Receipt) => poById.get(r.purchaseOrderId)?.supplierId;

  const range = useMemo((): [string, string] | null => {
    const month = monthStart(today);
    if (values.period === "month") return [month, today];
    if (values.period === "last") return [monthStart(addDaysISO(month, -1)), addDaysISO(month, -1)];
    if (values.period === "90") return [addDaysISO(today, -89), today];
    return null;
  }, [values.period, today]);

  const data = useMemo(
    () =>
      receipts.filter(
        (r) =>
          (values.state === ALL || (values.state === "valid" ? !r.cancelled : r.cancelled)) &&
          (!range || (r.date >= range[0] && r.date <= range[1])) &&
          (values.supplier === ALL || supplierOf(r) === values.supplier) &&
          (values.material === ALL || r.materialId === values.material),
      ),
    // supplierOf は poById から作る
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [receipts, values, range, poById],
  );

  const unitOf = (r: Receipt) => nameById(units, materials.find((m) => m.id === r.materialId)?.unitId);
  const materialName = (r: Receipt) => nameById(materials, r.materialId);
  const supplierName = (r: Receipt) => nameById(suppliers, supplierOf(r));

  const cancel = async (r: Receipt) => {
    const reason = await confirm({
      title: "入荷を取り消しますか？",
      description: `${r.number}（${materialName(r)} ${formatQty(r.quantity, unitOf(r))}）を取り消します。材料の在庫からこの数量を差し引き、発注残に戻します。`,
      reason: { label: "取消理由", placeholder: "例：数量の入力誤り" },
      confirmLabel: "取り消す",
      destructive: true,
    });
    if (reason === false) return;
    const result = run(cancelReceipt, { id: r.id, reason });
    if (result.ok) toast.success(`入荷 ${r.number} を取り消しました`);
    else toast.error(result.error);
  };

  const columns: DataTableColumn<Receipt>[] = [
    {
      id: "number",
      header: "入荷番号",
      cell: (r) => (
        <span className="num font-medium">
          {r.number}
          {r.cancelled && <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-[11px] font-normal text-muted-foreground">取消</span>}
        </span>
      ),
      sortValue: (r) => r.number,
      className: "w-40",
    },
    { id: "date", header: "入荷日", cell: (r) => <span className="num">{formatDate(r.date)}</span>, sortValue: (r) => r.date, className: "w-28" },
    {
      id: "po",
      header: "発注番号",
      cell: (r) => (
        <Link href={`/purchasing/${r.purchaseOrderId}`} className="num hover:text-primary hover:underline" onClick={(e) => e.stopPropagation()}>
          {poById.get(r.purchaseOrderId)?.number ?? "—"}
        </Link>
      ),
      sortValue: (r) => poById.get(r.purchaseOrderId)?.number,
      hideBelow: "md",
    },
    { id: "supplier", header: "仕入先", cell: (r) => <span className="line-clamp-1">{supplierName(r)}</span>, sortValue: supplierName, hideBelow: "lg" },
    {
      id: "material",
      header: "材料",
      cell: (r) => (
        <div className="min-w-0">
          <p className="line-clamp-1">{materialName(r)}</p>
          {r.note && <p className="line-clamp-1 text-xs text-muted-foreground">{r.note}</p>}
        </div>
      ),
      sortValue: materialName,
    },
    { id: "qty", header: "数量", align: "right", cell: (r) => <span className={cn("num whitespace-nowrap", r.cancelled && "line-through")}>{formatQty(r.quantity, unitOf(r))}</span>, sortValue: (r) => r.quantity },
    {
      id: "amount",
      header: "金額（税抜）",
      align: "right",
      cell: (r) => <span className={cn(r.cancelled && "line-through")}>{formatYen(lineAmount(r.quantity, r.unitPrice))}</span>,
      sortValue: (r) => lineAmount(r.quantity, r.unitPrice),
      hideBelow: "sm",
    },
    { id: "location", header: "入荷場所", cell: (r) => nameById(locations, r.locationId), sortValue: (r) => nameById(locations, r.locationId), hideBelow: "xl" },
    {
      id: "action",
      header: "操作",
      headerClassName: "text-right",
      className: "w-20 text-right",
      cell: (r) =>
        r.cancelled ? null : (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={(e) => {
              e.stopPropagation();
              void cancel(r);
            }}
            aria-label={`入荷 ${r.number} を取り消す`}
          >
            <Undo2 className="size-3.5" />
            取消
          </Button>
        ),
    },
  ];

  const usedSuppliers = useMemo(() => suppliers.filter((s) => purchaseOrders.some((p) => p.supplierId === s.id)), [suppliers, purchaseOrders]);
  const usedMaterials = useMemo(() => materials.filter((m) => receipts.some((r) => r.materialId === m.id)), [materials, receipts]);

  return (
    <DataTable
      data={data}
      columns={columns}
      getRowId={(r) => r.id}
      searchText={(r) => [r.number, poById.get(r.purchaseOrderId)?.number, supplierName(r), materialName(r), r.note].join(" ")}
      searchPlaceholder="入荷番号・発注番号・仕入先・材料"
      filters={
        <>
          <FilterSelect label="期間" value={values.period} onChange={(v) => set("period", v)} options={PERIODS} />
          <FilterSelect label="仕入先" value={values.supplier} onChange={(v) => set("supplier", v)} options={usedSuppliers.map((s) => ({ value: s.id, label: s.name }))} />
          <FilterSelect label="材料" value={values.material} onChange={(v) => set("material", v)} options={usedMaterials.map((m) => ({ value: m.id, label: `${m.name}（${m.code}）`, group: m.grade || "その他" }))} />
          <FilterSelect
            label="状態"
            value={values.state}
            onChange={(v) => set("state", v)}
            options={[
              { value: "valid", label: "有効な入荷" },
              { value: "cancelled", label: "取り消した入荷" },
            ]}
          />
        </>
      }
      filtered={filtered}
      onClearFilters={clear}
      initialSort={{ id: "date", desc: true }}
      rowHref={(r) => `/purchasing/${r.purchaseOrderId}`}
      rowClassName={(r) => (r.cancelled ? "text-muted-foreground" : undefined)}
      empty={{ title: "入荷の記録はありません", description: "「入荷待ち」から入荷を登録すると、ここに記録が残ります。" }}
      csv={{
        fileName: "入荷履歴",
        extra: [
          { header: "単価", value: (r) => r.unitPrice },
          { header: "登録者", value: (r) => nameById(employees, r.receivedBy) },
          { header: "状態", value: (r) => (r.cancelled ? "取消" : "有効") },
          { header: "備考", value: (r) => r.note },
          { header: "登録日時", value: (r) => formatDateTime(r.createdAt) },
          { header: "更新日時", value: (r) => formatDateTime(r.updatedAt) },
        ],
      }}
    />
  );
}
