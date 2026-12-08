"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowRight, Undo2 } from "lucide-react";
import { useWatch } from "react-hook-form";
import { toast } from "sonner";
import { useConfirm } from "@/components/common/confirm-dialog";
import { DataTable, type DataTableColumn } from "@/components/common/data-table";
import { ALL, FilterSelect } from "@/components/common/filter-select";
import { StatusBadge } from "@/components/common/status-badge";
import { Panel } from "@/components/dashboard/panel";
import { ComboboxField, DateField, NumberField, SelectField, TextField } from "@/components/forms/form-fields";
import { applyRunResult } from "@/components/forms/form-layout";
import { useDocumentForm } from "@/components/forms/use-document-form";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useUrlFilters } from "@/hooks/use-url-filters";
import { roundQty } from "@/lib/calculations/money";
import { formatDateTime, formatQty } from "@/lib/formatting";
import { INVENTORY_TX_TYPE, type StatusDef } from "@/lib/status";
import { cn } from "@/lib/utils";
import {
  MOVEMENT_LABEL,
  MOVEMENT_QTY_LABEL,
  movementSchema,
  transferSchema,
  type MovementFormValues,
  type MovementKind,
  type TransferFormValues,
} from "@/lib/validation/inventory";
import { stockOf } from "@/selectors/inventory";
import { transactionRows, type TransactionRow } from "@/selectors/inventory-views";
import { registerManualMovement, reversalBlocker, reverseMovement, transferInventory } from "@/services/inventory";
import { useDb, useDbStore, useRun, useToday } from "@/stores/db-store";
import type { ID } from "@/types/common";
import type { Database } from "@/types/database";
import type { ItemType } from "@/types/transactions";
import { ITEM_TYPE_LABEL, ItemStockPanel, SignedQty, itemOf, itemOptions, itemUnit, stockLocationOptions } from "./inventory-parts";

type OperationKind = MovementKind | "transfer";

const KINDS: { value: OperationKind; label: string; description: string }[] = [
  { value: "inbound", label: "入庫", description: "発注によらない受け入れ（端材の戻し入れ・支給品など）を在庫に加えます。発注した材料の入荷は「入荷登録」で登録してください。" },
  { value: "issue", label: "出庫", description: "生産指示によらない払い出し（消耗品・試作・廃棄など）を在庫から差し引きます。生産で使う材料は生産指示の「材料出庫」で出庫してください。" },
  { value: "adjustment", label: "在庫調整", description: "破損・数え直しなどで在庫数を直します。増やすときは正の数、減らすときは −3 のようにマイナスを付けて入力します。" },
  { value: "transfer", label: "在庫移動", description: "保管場所の間で在庫を動かします。合計の在庫数と受注の引当は変わりません。" },
];

const REASONS: Record<OperationKind, string[]> = {
  inbound: ["加工後の端材を在庫に戻し入れ", "客先支給品の受け入れ", "返品の戻し入れ"],
  issue: ["消耗品として使用", "試作・試験に使用", "不良による廃棄"],
  adjustment: ["破損による廃棄", "数え直しによる修正", "記録漏れの修正"],
  transfer: ["出荷準備（出荷場へ移動）", "保管場所の整理"],
};

function isItemType(v: string | null): v is ItemType {
  return v === "material" || v === "product";
}

/** 品目を選んだときの保管場所の初期値（標準の保管場所。出庫・移動元は在庫のある場所を優先） */
function defaultLocation(db: Database, itemType: ItemType, itemId: ID, needStock: boolean): ID {
  const item = itemOf(db, itemType, itemId);
  const home = item && db.locations.some((l) => l.id === item.locationId && l.active && l.kind === itemType) ? item.locationId : "";
  if (!needStock) return home;
  if (home && stockOf(db, itemType, itemId, home) > 0) return home;
  const withStock = db.locations.find((l) => l.kind === itemType && l.active && stockOf(db, itemType, itemId, l.id) > 0);
  return withStock?.id ?? home;
}

export function InventoryOperationsView() {
  const { values, set } = useUrlFilters({ kind: "inbound" });
  const searchParams = useSearchParams();
  const kind = (KINDS.some((k) => k.value === values.kind) ? values.kind : "inbound") as OperationKind;
  const meta = KINDS.find((k) => k.value === kind)!;
  const db = useDbStore((s) => s.db);
  const [preset] = useState(() => {
    const type = searchParams.get("type");
    const itemType: ItemType = isItemType(type) ? type : "material";
    const item = itemOf(db, itemType, searchParams.get("item"));
    const location = searchParams.get("location");
    return { itemType, itemId: item?.id ?? "", locationId: location && db.locations.some((l) => l.id === location && l.kind === itemType) ? location : "" };
  });

  return (
    <>
      <PageHeader
        title="在庫処理"
        description="入庫・出庫・在庫調整・在庫移動を登録します。登録した処理は入出庫履歴に残り、誤りは下の一覧から取り消せます。"
        actions={
          <Button asChild variant="outline" size="sm">
            <Link href="/inventory/transactions">入出庫履歴</Link>
          </Button>
        }
      />
      <Tabs value={kind} onValueChange={(v) => set("kind", v)} className="mb-3">
        <TabsList aria-label="処理の種類">
          {KINDS.map((k) => (
            <TabsTrigger key={k.value} value={k.value}>
              {k.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <p className="mb-3 text-sm text-muted-foreground">{meta.description}</p>
      {kind === "transfer" ? <TransferForm key="transfer" preset={preset} /> : <MovementForm key={kind} kind={kind} preset={preset} />}
      <RecentOperations />
    </>
  );
}

interface Preset {
  itemType: ItemType;
  itemId: ID;
  locationId: ID;
}

/** 品目の種類（材料・製品）の切り替え */
function ItemTypeToggle({ value, onChange }: { value: ItemType; onChange: (v: ItemType) => void }) {
  return (
    <div className="sm:col-span-2">
      <p id="item-type-label" className="mb-1.5 text-sm font-medium">
        品目の種類
      </p>
      <div role="radiogroup" aria-labelledby="item-type-label" className="inline-flex rounded-lg border bg-muted/40 p-0.5">
        {(["material", "product"] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="radio"
            aria-checked={value === t}
            onClick={() => onChange(t)}
            className={cn("rounded-md px-4 py-1 text-sm", value === t ? "bg-card font-medium shadow-sm" : "text-muted-foreground hover:text-foreground")}
          >
            {ITEM_TYPE_LABEL[t]}
          </button>
        ))}
      </div>
    </div>
  );
}

function ReasonChips({ kind, onPick }: { kind: OperationKind; onPick: (reason: string) => void }) {
  return (
    <div className="-mt-2 flex flex-wrap gap-1.5 sm:col-span-2" aria-label="よく使う理由">
      {REASONS[kind].map((r) => (
        <button key={r} type="button" onClick={() => onPick(r)} className="rounded-full border bg-card px-2.5 py-0.5 text-xs text-muted-foreground hover:border-primary/40 hover:text-foreground">
          {r}
        </button>
      ))}
    </div>
  );
}

function MovementForm({ kind, preset }: { kind: MovementKind; preset: Preset }) {
  const run = useRun();
  const today = useToday();
  const db = useDbStore((s) => s.db);
  const [defaults] = useState<MovementFormValues>(() => ({
    kind,
    itemType: preset.itemType,
    itemId: preset.itemId,
    locationId: preset.locationId || (preset.itemId ? defaultLocation(useDbStore.getState().db, preset.itemType, preset.itemId, kind !== "inbound") : ""),
    quantity: null,
    date: today,
    reason: "",
  }));
  const { form, dirty, submitting, handle } = useDocumentForm({ schema: movementSchema, defaultValues: defaults });
  const itemType = useWatch({ control: form.control, name: "itemType" }) as ItemType;
  const itemId = useWatch({ control: form.control, name: "itemId" });
  const locationId = useWatch({ control: form.control, name: "locationId" });
  const quantity = useWatch({ control: form.control, name: "quantity" });
  const unit = itemUnit(db, itemType, itemId);
  const items = useMemo(() => itemOptions(db, itemType, kind === "inbound" ? [] : [itemId]), [db, itemType, kind, itemId]);
  const locations = useMemo(() => stockLocationOptions(db, itemType, itemId, { onlyWithStock: kind === "issue", keep: locationId }), [db, itemType, itemId, kind, locationId]);
  const current = itemId && locationId ? stockOf(db, itemType, itemId, locationId) : null;
  const delta = typeof quantity === "number" && Number.isFinite(quantity) ? (kind === "issue" ? -quantity : quantity) : null;

  const submit = handle((values) => {
    const result = run(registerManualMovement, values);
    if (!applyRunResult(form, result)) return false;
    const item = itemOf(useDbStore.getState().db, values.itemType, values.itemId);
    const qty = formatQty(Math.abs(values.quantity), unit.name);
    toast.success(
      kind === "adjustment"
        ? `${item?.name} の在庫を ${values.quantity > 0 ? "+" : "−"}${qty} 調整しました（${result.value.number}）`
        : `${item?.name} を ${qty} ${MOVEMENT_LABEL[kind]}しました（${result.value.number}）`,
    );
    // 同じ品目を続けて登録できるよう、品目・保管場所・日付は残す
    form.reset({ ...values, quantity: null, reason: "" });
    return false;
  });

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
      <form onSubmit={submit} noValidate className="rounded-lg border bg-card p-4" aria-label={`${MOVEMENT_LABEL[kind]}の登録`}>
        <div className="grid gap-4 sm:grid-cols-2">
          <ItemTypeToggle
            value={itemType}
            onChange={(t) => {
              if (t === itemType) return;
              form.setValue("itemType", t, { shouldDirty: true });
              form.setValue("itemId", "", { shouldDirty: true });
              form.setValue("locationId", "", { shouldDirty: true });
            }}
          />
          <ComboboxField
            control={form.control}
            name="itemId"
            label={itemType === "material" ? "材料" : "製品"}
            required
            options={items}
            placeholder="名前・コードで探す"
            onValueChange={(value) => form.setValue("locationId", value ? defaultLocation(db, itemType, value, kind !== "inbound") : "", { shouldDirty: true })}
          />
          <SelectField control={form.control} name="locationId" label="保管場所" required options={locations} placeholder={itemId ? "選んでください" : "先に品目を選んでください"} />
          <NumberField
            control={form.control}
            name="quantity"
            label={MOVEMENT_QTY_LABEL[kind]}
            required
            suffix={unit.name}
            maxDecimals={unit.allowDecimal ? 3 : 0}
            description={
              current !== null && delta !== null ? (
                <span className="num">
                  この場所の在庫 {formatQty(current, unit.name)} <ArrowRight className="inline size-3" aria-label="から" /> {formatQty(roundQty(current + delta), unit.name)}
                </span>
              ) : kind === "adjustment" ? (
                "減らすときは −3 のようにマイナスを付けます"
              ) : undefined
            }
          />
          <DateField control={form.control} name="date" label="処理日" required max={today} />
          <TextField control={form.control} name="reason" label="理由" required maxLength={100} placeholder="例：加工後の端材を在庫に戻し入れ" className="sm:col-span-2" />
          <ReasonChips kind={kind} onPick={(r) => form.setValue("reason", r, { shouldDirty: true, shouldValidate: true })} />
        </div>
        <div className="mt-4 flex items-center justify-end gap-2 border-t pt-3">
          <span className="mr-auto text-xs text-muted-foreground">{dirty ? "未登録の入力があります" : ""}</span>
          <Button type="button" variant="outline" onClick={() => form.reset(defaults)} disabled={submitting || !dirty}>
            入力をクリア
          </Button>
          <Button type="submit" disabled={submitting}>
            {MOVEMENT_LABEL[kind]}を登録する
          </Button>
        </div>
      </form>
      <Panel title="選んだ品目の在庫">
        <ItemStockPanel itemType={itemType} itemId={itemId} />
      </Panel>
    </div>
  );
}

function TransferForm({ preset }: { preset: Preset }) {
  const run = useRun();
  const today = useToday();
  const db = useDbStore((s) => s.db);
  const [defaults] = useState<TransferFormValues>(() => ({
    itemType: preset.itemType,
    itemId: preset.itemId,
    fromLocationId: preset.locationId || (preset.itemId ? defaultLocation(useDbStore.getState().db, preset.itemType, preset.itemId, true) : ""),
    toLocationId: "",
    quantity: null,
    date: today,
    reason: "",
  }));
  const { form, dirty, submitting, handle } = useDocumentForm({ schema: transferSchema, defaultValues: defaults });
  const itemType = useWatch({ control: form.control, name: "itemType" }) as ItemType;
  const itemId = useWatch({ control: form.control, name: "itemId" });
  const fromId = useWatch({ control: form.control, name: "fromLocationId" });
  const unit = itemUnit(db, itemType, itemId);
  const items = useMemo(() => itemOptions(db, itemType, [itemId]), [db, itemType, itemId]);
  const fromOptions = useMemo(() => stockLocationOptions(db, itemType, itemId, { onlyWithStock: true, keep: fromId }), [db, itemType, itemId, fromId]);
  const toOptions = useMemo(() => stockLocationOptions(db, itemType, itemId).filter((o) => o.value !== fromId), [db, itemType, itemId, fromId]);
  const available = itemId && fromId ? stockOf(db, itemType, itemId, fromId) : null;

  const submit = handle((values) => {
    const result = run(transferInventory, values);
    if (!applyRunResult(form, result)) return false;
    const current = useDbStore.getState().db;
    const item = itemOf(current, values.itemType, values.itemId);
    const name = (id: ID) => current.locations.find((l) => l.id === id)?.name ?? "";
    toast.success(`${item?.name} を ${formatQty(values.quantity, unit.name)} 移動しました（${name(values.fromLocationId)} → ${name(values.toLocationId)}）`);
    form.reset({ ...values, quantity: null, reason: "" });
    return false;
  });

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
      <form onSubmit={submit} noValidate className="rounded-lg border bg-card p-4" aria-label="在庫移動の登録">
        <div className="grid gap-4 sm:grid-cols-2">
          <ItemTypeToggle
            value={itemType}
            onChange={(t) => {
              if (t === itemType) return;
              form.setValue("itemType", t, { shouldDirty: true });
              form.setValue("itemId", "", { shouldDirty: true });
              form.setValue("fromLocationId", "", { shouldDirty: true });
              form.setValue("toLocationId", "", { shouldDirty: true });
            }}
          />
          <ComboboxField
            control={form.control}
            name="itemId"
            label={itemType === "material" ? "材料" : "製品"}
            required
            options={items}
            placeholder="名前・コードで探す"
            onValueChange={(value) => {
              form.setValue("fromLocationId", value ? defaultLocation(db, itemType, value, true) : "", { shouldDirty: true });
              form.setValue("toLocationId", "", { shouldDirty: true });
            }}
          />
          <SelectField control={form.control} name="fromLocationId" label="移動元" required options={fromOptions} placeholder={itemId ? "在庫のある場所を選んでください" : "先に品目を選んでください"} />
          <SelectField control={form.control} name="toLocationId" label="移動先" required options={toOptions} placeholder={itemId ? "選んでください" : "先に品目を選んでください"} />
          <NumberField
            control={form.control}
            name="quantity"
            label="移動数"
            required
            suffix={unit.name}
            maxDecimals={unit.allowDecimal ? 3 : 0}
            description={available !== null ? `移動元の在庫 ${formatQty(available, unit.name)} まで` : undefined}
          />
          <DateField control={form.control} name="date" label="処理日" required max={today} />
          <TextField control={form.control} name="reason" label="理由" maxLength={100} placeholder="例：出荷準備（出荷場へ移動）" className="sm:col-span-2" />
          <ReasonChips kind="transfer" onPick={(r) => form.setValue("reason", r, { shouldDirty: true })} />
        </div>
        <div className="mt-4 flex items-center justify-end gap-2 border-t pt-3">
          <span className="mr-auto text-xs text-muted-foreground">{dirty ? "未登録の入力があります" : ""}</span>
          <Button type="button" variant="outline" onClick={() => form.reset(defaults)} disabled={submitting || !dirty}>
            入力をクリア
          </Button>
          <Button type="submit" disabled={submitting}>
            在庫移動を登録する
          </Button>
        </div>
      </form>
      <Panel title="選んだ品目の在庫">
        <ItemStockPanel itemType={itemType} itemId={itemId} />
      </Panel>
    </div>
  );
}

/* ───────── 最近の在庫処理 ───────── */

interface OperationRow extends TransactionRow {
  /** 在庫移動の移動先（出の行にまとめて出す） */
  toLocationName: string | null;
}

const KIND_FILTER = [
  { value: "inbound", label: "入庫" },
  { value: "issue", label: "出庫" },
  { value: "adjustment", label: "在庫調整" },
  { value: "transfer", label: "在庫移動" },
  { value: "reversal", label: "処理の取消" },
];

function kindStatus(row: OperationRow): StatusDef {
  if (row.tx.type === "transfer_out") return { label: "在庫移動", tone: "info" };
  const tone = row.tx.type === "reversal" ? "muted" : row.tx.type === "inbound" ? "success" : row.tx.type === "issue" ? "warning" : "neutral";
  return { label: INVENTORY_TX_TYPE[row.tx.type].label, tone };
}

function RecentOperations() {
  const run = useRun();
  const confirm = useConfirm();
  const all = useDb((db) => transactionRows(db));
  const txs = useDb((db) => db.inventoryTransactions);
  const { values, set, clear, filtered } = useUrlFilters({ op: ALL, itemType: ALL });

  const rows = useMemo((): OperationRow[] => {
    const locationOfIn = new Map<string, string>();
    for (const r of all) if (r.tx.type === "transfer_in" && r.tx.transferId) locationOfIn.set(r.tx.transferId, r.locationName);
    return all
      .filter((r) => r.tx.refType === "manual" && r.tx.type !== "transfer_in")
      .filter((r) => values.op === ALL || (values.op === "transfer" ? r.tx.type === "transfer_out" : r.tx.type === values.op))
      .filter((r) => values.itemType === ALL || r.tx.itemType === values.itemType)
      .map((r) => ({ ...r, toLocationName: r.tx.transferId ? (locationOfIn.get(r.tx.transferId) ?? null) : null }));
  }, [all, values]);

  const reverse = async (row: OperationRow) => {
    const what = row.tx.type === "transfer_out" ? `在庫移動（${row.locationName} → ${row.toLocationName}・${formatQty(-row.tx.quantity, row.unit)}）` : `${INVENTORY_TX_TYPE[row.tx.type].label}（${formatQty(row.tx.quantity, row.unit)}）`;
    const reason = await confirm({
      title: "在庫処理を取り消しますか？",
      description: `${row.tx.number}：${row.itemName} の${what}を取り消します。元の記録は残し、逆の数量の記録を追加して在庫を元に戻します。`,
      reason: { label: "取消理由", placeholder: "例：品目の選び間違い" },
      confirmLabel: "取り消す",
      destructive: true,
    });
    if (reason === false) return;
    const result = run(reverseMovement, { id: row.tx.id, reason });
    if (result.ok) toast.success(`${row.tx.number} を取り消しました`);
    else toast.error(result.error);
  };

  const columns: DataTableColumn<OperationRow>[] = [
    { id: "datetime", header: "処理日時", cell: (r) => <span className="num">{formatDateTime(r.tx.datetime)}</span>, sortValue: (r) => r.tx.datetime, className: "w-36" },
    { id: "number", header: "番号", cell: (r) => <span className="num">{r.tx.number}</span>, sortValue: (r) => r.tx.number, hideBelow: "lg", className: "w-32" },
    { id: "kind", header: "種類", cell: (r) => <StatusBadge status={kindStatus(r)} />, sortValue: (r) => r.tx.type, csv: (r) => kindStatus(r).label },
    {
      id: "item",
      header: "品目",
      cell: (r) => (
        <div className="min-w-0">
          <p className={cn("line-clamp-1", r.reversed && "line-through")}>{r.itemName}</p>
          <p className="num text-xs text-muted-foreground">
            {ITEM_TYPE_LABEL[r.tx.itemType]}・{r.itemCode}
          </p>
        </div>
      ),
      sortValue: (r) => r.itemName,
      csv: (r) => r.itemName,
    },
    {
      id: "location",
      header: "保管場所",
      cell: (r) => (r.toLocationName ? `${r.locationName} → ${r.toLocationName}` : r.locationName),
      sortValue: (r) => r.locationName,
      hideBelow: "md",
    },
    {
      id: "qty",
      header: "数量",
      align: "right",
      cell: (r) => (r.tx.type === "transfer_out" ? <span className={cn("num whitespace-nowrap", r.reversed && "line-through")}>{formatQty(-r.tx.quantity, r.unit)}</span> : <SignedQty value={r.tx.quantity} unit={r.unit} strike={r.reversed} />),
      sortValue: (r) => r.tx.quantity,
      csv: (r) => r.tx.quantity,
    },
    {
      id: "reason",
      header: "理由",
      cell: (r) => (
        <span className="line-clamp-1 text-muted-foreground">
          {r.reversed && <span className="mr-1 rounded bg-muted px-1.5 py-0.5 text-[11px]">取消済み</span>}
          {r.tx.reason}
        </span>
      ),
      sortValue: (r) => r.tx.reason,
      csv: (r) => r.tx.reason,
      hideBelow: "lg",
    },
    { id: "employee", header: "担当者", cell: (r) => <span className="whitespace-nowrap">{r.employeeName}</span>, sortValue: (r) => r.employeeName, csv: (r) => r.employeeName, hideBelow: "xl" },
    {
      id: "action",
      header: "操作",
      headerClassName: "text-right",
      className: "w-20 text-right",
      cell: (r) =>
        reversalBlocker({ inventoryTransactions: txs }, r.tx) ? null : (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={(e) => {
              e.stopPropagation();
              void reverse(r);
            }}
            aria-label={`${r.tx.number} を取り消す`}
          >
            <Undo2 className="size-3.5" />
            取消
          </Button>
        ),
    },
  ];

  return (
    <section className="mt-6" aria-label="最近の在庫処理">
      <h2 className="mb-2 text-sm font-semibold">最近の在庫処理</h2>
      <DataTable
        data={rows}
        columns={columns}
        getRowId={(r) => r.tx.id}
        searchText={(r) => [r.tx.number, r.itemName, r.itemCode, r.locationName, r.toLocationName, r.tx.reason, r.employeeName].join(" ")}
        searchPlaceholder="番号・品目・保管場所・理由"
        filters={
          <>
            <FilterSelect label="種類" value={values.op} onChange={(v) => set("op", v)} options={KIND_FILTER} />
            <FilterSelect
              label="品目"
              value={values.itemType}
              onChange={(v) => set("itemType", v)}
              options={[
                { value: "material", label: "材料" },
                { value: "product", label: "製品" },
              ]}
            />
          </>
        }
        filtered={filtered}
        onClearFilters={clear}
        initialSort={{ id: "datetime", desc: true }}
        pageSize={10}
        rowClassName={(r) => (r.reversed || r.tx.type === "reversal" ? "text-muted-foreground" : undefined)}
        empty={{ title: "在庫処理の記録はありません", description: "上のフォームで入庫・出庫・在庫調整・在庫移動を登録すると、ここに出ます。" }}
        csv={{
          fileName: "在庫処理一覧",
          extra: [
            { header: "番号", value: (r) => r.tx.number },
            { header: "品目の種類", value: (r) => ITEM_TYPE_LABEL[r.tx.itemType] },
            { header: "品目コード", value: (r) => r.itemCode },
            { header: "単位", value: (r) => r.unit },
            { header: "金額", value: (r) => r.amount },
            { header: "取消済み", value: (r) => (r.reversed ? "取消済み" : "") },
          ],
        }}
      />
    </section>
  );
}
