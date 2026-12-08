"use client";

import { useMemo } from "react";
import Link from "next/link";
import { X } from "lucide-react";
import { DataTable, type DataTableColumn } from "@/components/common/data-table";
import { ALL, FilterSelect } from "@/components/common/filter-select";
import { Stat, StatGrid } from "@/components/common/stat";
import { StatusBadge } from "@/components/common/status-badge";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useUrlFilters } from "@/hooks/use-url-filters";
import { addDaysISO } from "@/lib/dates";
import { formatDateTime, formatQty, formatYen } from "@/lib/formatting";
import { INVENTORY_TX_TYPE, type StatusTone } from "@/lib/status";
import { cn } from "@/lib/utils";
import { itemLedgerSummary, transactionRows, type TransactionRow } from "@/selectors/inventory-views";
import { monthStart } from "@/selectors/masters";
import { useDb, useDbStore, useToday } from "@/stores/db-store";
import type { ItemType } from "@/types/transactions";
import { ITEM_TYPE_LABEL, SignedQty } from "./inventory-parts";

const PERIODS = [
  { value: "today", label: "今日" },
  { value: "7", label: "直近7日" },
  { value: "month", label: "今月" },
  { value: "last", label: "先月" },
  { value: "90", label: "直近90日" },
  { value: "custom", label: "期間を指定" },
];

const TYPE_GROUPS: { value: string; label: string; types: string[] }[] = [
  { value: "receipt", label: "入荷・入荷取消", types: ["receipt", "receipt_cancel"] },
  { value: "production", label: "材料消費・完成入庫", types: ["consumption", "completion"] },
  { value: "shipment", label: "出荷・出荷取消", types: ["shipment", "shipment_cancel"] },
  { value: "manual", label: "入庫・出庫・在庫調整", types: ["inbound", "issue", "adjustment"] },
  { value: "transfer", label: "在庫移動", types: ["transfer_out", "transfer_in"] },
  { value: "stocktake", label: "棚卸差異", types: ["stocktake"] },
  { value: "reversal", label: "処理の取消", types: ["reversal"] },
  { value: "opening", label: "期首在庫", types: ["opening"] },
];

function toneOf(row: TransactionRow): StatusTone {
  if (row.tx.type === "reversal") return "muted";
  const dir = INVENTORY_TX_TYPE[row.tx.type].direction;
  if (dir === "in") return "success";
  if (dir === "out") return "warning";
  return "neutral";
}

export function periodBounds(period: string, today: string, from: string, to: string): [string | null, string | null] {
  const month = monthStart(today);
  switch (period) {
    case "today":
      return [today, today];
    case "7":
      return [addDaysISO(today, -6), today];
    case "month":
      return [month, today];
    case "last":
      return [monthStart(addDaysISO(month, -1)), addDaysISO(month, -1)];
    case "90":
      return [addDaysISO(today, -89), today];
    case "custom":
      return [from || null, to || null];
    default:
      return [null, null];
  }
}

export function TransactionsView() {
  const today = useToday();
  const db = useDbStore((s) => s.db);
  const all = useDb((d) => transactionRows(d));
  const { values, set, clear, filtered } = useUrlFilters({ period: "month", from: "", to: "", item: "", itemType: ALL, location: ALL, kind: ALL });
  const [from, to] = periodBounds(values.period, today, values.from, values.to);

  // ?item= は材料・製品のどちらの ID でもよい
  const item = useMemo(() => {
    if (!values.item) return null;
    const m = db.materials.find((x) => x.id === values.item);
    if (m) return { itemType: "material" as ItemType, id: m.id, name: m.name, code: m.code, unit: db.units.find((u) => u.id === m.unitId)?.name ?? "", href: `/masters/materials/${m.id}` };
    const p = db.products.find((x) => x.id === values.item);
    if (p) return { itemType: "product" as ItemType, id: p.id, name: p.name, code: p.code, unit: db.units.find((u) => u.id === p.unitId)?.name ?? "", href: `/masters/products/${p.id}` };
    return null;
  }, [db, values.item]);

  const rows = useMemo(() => {
    const kinds = values.kind === ALL ? null : new Set(TYPE_GROUPS.find((g) => g.value === values.kind)?.types ?? []);
    return all.filter((r) => {
      const date = r.tx.datetime.slice(0, 10);
      if (from && date < from) return false;
      if (to && date > to) return false;
      if (item && (r.tx.itemType !== item.itemType || r.tx.itemId !== item.id)) return false;
      if (values.itemType !== ALL && r.tx.itemType !== values.itemType) return false;
      if (values.location !== ALL && r.tx.locationId !== values.location) return false;
      if (kinds && !kinds.has(r.tx.type)) return false;
      return true;
    });
  }, [all, from, to, item, values.itemType, values.location, values.kind]);

  // 品目を絞り込んだときは、日時順の残高を出す（保管場所も絞り込んでいればその場所の残高）
  const balances = useMemo(() => {
    if (!item) return null;
    const location = values.location === ALL ? undefined : values.location;
    const summary = itemLedgerSummary(db, item.itemType, item.id, from, to, location);
    const sorted = rows.slice().sort((a, b) => a.tx.datetime.localeCompare(b.tx.datetime) || a.tx.number.localeCompare(b.tx.number));
    const map = new Map<string, number>();
    let balance = summary.opening;
    // 種類で絞り込んでいるときは残高が合わないので出さない
    if (values.kind === ALL) {
      for (const r of sorted) {
        balance = Math.round((balance + r.tx.quantity) * 1000) / 1000;
        map.set(r.tx.id, balance);
      }
    }
    return { summary, map };
  }, [db, item, rows, from, to, values.location, values.kind]);

  const totals = useMemo(() => {
    let inAmount = 0;
    let outAmount = 0;
    for (const r of rows) {
      if (r.amount > 0) inAmount += r.amount;
      else outAmount -= r.amount;
    }
    return { count: rows.length, inAmount, outAmount };
  }, [rows]);

  const columns: DataTableColumn<TransactionRow>[] = [
    { id: "datetime", header: "日時", cell: (r) => <span className="num">{formatDateTime(r.tx.datetime)}</span>, sortValue: (r) => `${r.tx.datetime}${r.tx.number}`, csv: (r) => formatDateTime(r.tx.datetime), className: "w-36" },
    { id: "number", header: "番号", cell: (r) => <span className="num">{r.tx.number}</span>, sortValue: (r) => r.tx.number, hideBelow: "xl", className: "w-32" },
    {
      id: "type",
      header: "種類",
      cell: (r) => <StatusBadge status={{ label: INVENTORY_TX_TYPE[r.tx.type].label, tone: toneOf(r) }} />,
      sortValue: (r) => INVENTORY_TX_TYPE[r.tx.type].label,
    },
    {
      id: "item",
      header: "品目",
      cell: (r) => (
        <div className="min-w-0">
          <p className="line-clamp-1">{r.itemName}</p>
          <p className="num text-xs text-muted-foreground">
            {ITEM_TYPE_LABEL[r.tx.itemType]}・{r.itemCode}
          </p>
        </div>
      ),
      sortValue: (r) => r.itemName,
      csv: (r) => r.itemName,
    },
    { id: "location", header: "保管場所", cell: (r) => r.locationName, sortValue: (r) => r.locationName, hideBelow: "md" },
    { id: "qty", header: "増減", align: "right", cell: (r) => <SignedQty value={r.tx.quantity} unit={r.unit} />, sortValue: (r) => r.tx.quantity, csv: (r) => r.tx.quantity },
    ...(balances && balances.map.size > 0
      ? [
          {
            id: "balance",
            header: "残高",
            align: "right" as const,
            cell: (r: TransactionRow) => <span className="num font-medium whitespace-nowrap">{formatQty(balances.map.get(r.tx.id) ?? 0, r.unit)}</span>,
            csv: (r: TransactionRow) => balances.map.get(r.tx.id) ?? 0,
          },
        ]
      : []),
    { id: "amount", header: "金額", align: "right", cell: (r) => <span className={cn(r.amount < 0 && "text-red-700")}>{formatYen(r.amount)}</span>, sortValue: (r) => r.amount, hideBelow: "lg" },
    {
      id: "ref",
      header: "元の伝票・理由",
      cell: (r) => (
        <div className="min-w-0">
          {r.ref.href ? (
            <Link href={r.ref.href} className="num text-primary hover:underline" onClick={(e) => e.stopPropagation()}>
              {r.ref.label}
            </Link>
          ) : (
            <span className="text-muted-foreground">{r.ref.label}</span>
          )}
          {r.tx.reason && <p className="line-clamp-1 text-xs text-muted-foreground">{r.tx.reason}</p>}
        </div>
      ),
      sortValue: (r) => r.ref.label,
      csv: (r) => r.ref.label,
      hideBelow: "lg",
    },
    { id: "employee", header: "担当者", cell: (r) => <span className="whitespace-nowrap">{r.employeeName}</span>, sortValue: (r) => r.employeeName, csv: (r) => r.employeeName, hideBelow: "xl" },
  ];

  const locations = db.locations.filter((l) => l.active || all.some((r) => r.tx.locationId === l.id));

  return (
    <>
      <PageHeader title="入出庫履歴" description="材料・製品の在庫の増減をすべて記録しています。品目を選ぶと、期間の前の残高から日時順の残高を確かめられます。" />
      {item ? (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border bg-card px-3 py-2 text-sm">
          <span className="text-muted-foreground">品目：</span>
          <Link href={item.href} className="font-medium hover:text-primary hover:underline">
            {item.name}
          </Link>
          <span className="num text-xs text-muted-foreground">
            {ITEM_TYPE_LABEL[item.itemType]}・{item.code}
          </span>
          <Button type="button" variant="ghost" size="xs" className="ml-auto" onClick={() => set("item", "")} aria-label="品目の絞り込みを解除">
            <X className="size-3.5" />
            解除
          </Button>
        </div>
      ) : (
        values.item && <p className="mb-3 text-sm text-muted-foreground">指定された品目が見つかりません。すべての品目を表示しています。</p>
      )}
      {item && balances ? (
        <StatGrid className="mb-4">
          <Stat label="期間の前の残高" value={formatQty(balances.summary.opening, item.unit)} note={from ? `${from.replaceAll("-", "/")} より前` : "期間の指定なし"} />
          <Stat label="入庫" value={formatQty(balances.summary.inQty, item.unit)} note="期間中に増えた数" />
          <Stat label="出庫" value={formatQty(balances.summary.outQty, item.unit)} note="期間中に減った数" />
          <Stat label="期間末の残高" value={formatQty(balances.summary.closing, item.unit)} note={values.location === ALL ? "すべての保管場所" : "選んだ保管場所"} />
        </StatGrid>
      ) : (
        <StatGrid className="mb-4">
          <Stat label="件数" value={`${totals.count.toLocaleString("ja-JP")}件`} note="絞り込みの結果" />
          <Stat label="入庫の金額" value={formatYen(totals.inAmount)} note="在庫が増えた分（単価 × 数量）" />
          <Stat label="出庫の金額" value={formatYen(totals.outAmount)} note="在庫が減った分（単価 × 数量）" />
          <Stat label="差引" value={formatYen(totals.inAmount - totals.outAmount)} tone={totals.inAmount - totals.outAmount < 0 ? "warning" : "default"} note="入庫 − 出庫" />
        </StatGrid>
      )}
      <DataTable
        data={rows}
        columns={columns}
        getRowId={(r) => r.tx.id}
        searchText={(r) => [r.tx.number, r.itemName, r.itemCode, r.locationName, r.ref.label, r.tx.reason, r.employeeName].join(" ")}
        searchPlaceholder="番号・品目・伝票番号・理由"
        filters={
          <>
            <FilterSelect label="期間" value={values.period} onChange={(v) => set("period", v)} options={PERIODS} allLabel="全期間" />
            {values.period === "custom" && (
              <span className="flex items-center gap-1">
                <Input type="date" aria-label="期間の開始日" value={values.from} max={values.to || undefined} onChange={(e) => set("from", e.target.value)} className="h-8 w-36 text-[13px]" />
                <span className="text-xs text-muted-foreground">〜</span>
                <Input type="date" aria-label="期間の終了日" value={values.to} min={values.from || undefined} onChange={(e) => set("to", e.target.value)} className="h-8 w-36 text-[13px]" />
              </span>
            )}
            {!item && (
              <FilterSelect
                label="品目"
                value={values.itemType}
                onChange={(v) => set("itemType", v)}
                options={[
                  { value: "material", label: "材料" },
                  { value: "product", label: "製品" },
                ]}
              />
            )}
            <FilterSelect label="保管場所" value={values.location} onChange={(v) => set("location", v)} options={locations.map((l) => ({ value: l.id, label: l.name }))} />
            <FilterSelect label="種類" value={values.kind} onChange={(v) => set("kind", v)} options={TYPE_GROUPS.map((g) => ({ value: g.value, label: g.label }))} />
          </>
        }
        filtered={filtered}
        onClearFilters={clear}
        initialSort={{ id: "datetime", desc: true }}
        empty={{ title: "入出庫の記録はありません", description: "入荷・材料出庫・完成入庫・出荷・在庫処理を登録すると、ここに記録が残ります。" }}
        footer={
          balances && values.kind !== ALL ? <p className="px-3 py-2 text-xs text-muted-foreground">種類で絞り込んでいるため、残高の列は出していません。</p> : undefined
        }
        csv={{
          fileName: item ? `入出庫履歴_${item.code}` : "入出庫履歴",
          extra: [
            { header: "品目の種類", value: (r) => ITEM_TYPE_LABEL[r.tx.itemType] },
            { header: "品目コード", value: (r) => r.itemCode },
            { header: "単位", value: (r) => r.unit },
            { header: "単価", value: (r) => r.tx.unitPrice },
            { header: "理由", value: (r) => r.tx.reason },
          ],
        }}
      />
    </>
  );
}
