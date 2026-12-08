"use client";

import { useMemo, useState } from "react";
import { ArrowLeft, Ban, ClipboardCheck, ClipboardList, Copy, Plus, Save } from "lucide-react";
import { toast } from "sonner";
import { Callout } from "@/components/common/callout";
import { useConfirm } from "@/components/common/confirm-dialog";
import { DataTable, type DataTableColumn } from "@/components/common/data-table";
import { ALL, FilterSelect } from "@/components/common/filter-select";
import { ProgressBar } from "@/components/common/progress-bar";
import { RecordTabs } from "@/components/common/record-tabs";
import { Stat, StatGrid } from "@/components/common/stat";
import { StatusBadge } from "@/components/common/status-badge";
import { FormDialog } from "@/components/forms/form-dialog";
import { DateField, SelectField, TextField } from "@/components/forms/form-fields";
import { applyRunResult, useUnsavedChangesWarning } from "@/components/forms/form-layout";
import { NumberInput } from "@/components/forms/number-input";
import { useDocumentForm } from "@/components/forms/use-document-form";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useBreadcrumbLabel } from "@/hooks/use-breadcrumb-label";
import { useUrlFilters } from "@/hooks/use-url-filters";
import { formatDate, formatDateTime, formatNumber, formatQty, formatYen } from "@/lib/formatting";
import { STOCKTAKE_STATUS } from "@/lib/status";
import { cn } from "@/lib/utils";
import { stocktakeSchema, type StocktakeFormValues } from "@/lib/validation/inventory";
import { stocktakeLines, stocktakeSummary, type StocktakeLineView } from "@/selectors/inventory-views";
import { cancelStocktake, confirmStocktake, createStocktake, saveStocktakeCounts } from "@/services/inventory";
import { useDb, useDbStore, useRun, useToday } from "@/stores/db-store";
import type { Database } from "@/types/database";
import type { Stocktake } from "@/types/transactions";
import { ITEM_TYPE_LABEL, SignedQty } from "./inventory-parts";

function targetLabel(db: Database, st: Stocktake): string {
  const location = st.locationId ? (db.locations.find((l) => l.id === st.locationId)?.name ?? "") : "すべての保管場所";
  const kinds = new Set(st.lines.map((l) => l.itemType));
  const items = kinds.size === 2 ? "材料・製品" : kinds.has("material") ? "材料" : "製品";
  return `${location}（${items}）`;
}

export function StocktakingView() {
  const { values, set } = useUrlFilters({ id: "" });
  const stocktake = useDb((db) => db.stocktakes.find((s) => s.id === values.id));
  if (values.id && stocktake) return <StocktakeDetail stocktake={stocktake} onBack={() => set("id", "")} />;
  return <StocktakeList onOpen={(id) => set("id", id)} missing={Boolean(values.id)} />;
}

/* ───────── 一覧 ───────── */

interface StocktakeRow {
  stocktake: Stocktake;
  target: string;
  lines: number;
  counted: number;
  diffLines: number;
  diffAmount: number;
}

function StocktakeList({ onOpen, missing }: { onOpen: (id: string) => void; missing: boolean }) {
  const db = useDbStore((s) => s.db);
  const stocktakes = useDb((d) => d.stocktakes);
  const [creating, setCreating] = useState(false);
  const { values, set, clear, filtered } = useUrlFilters({ status: ALL });

  const rows = useMemo(
    (): StocktakeRow[] =>
      stocktakes
        .filter((s) => values.status === ALL || s.status === values.status)
        .map((s) => ({ stocktake: s, target: targetLabel(db, s), ...stocktakeSummary(db, s) })),
    [db, stocktakes, values.status],
  );
  const counting = stocktakes.filter((s) => s.status === "counting");
  const lastConfirmed = stocktakes
    .filter((s) => s.status === "confirmed")
    .slice()
    .sort((a, b) => b.date.localeCompare(a.date))[0];
  const lastSummary = lastConfirmed ? stocktakeSummary(db, lastConfirmed) : null;

  const columns: DataTableColumn<StocktakeRow>[] = [
    { id: "number", header: "棚卸番号", cell: (r) => <span className="num font-medium">{r.stocktake.number}</span>, sortValue: (r) => r.stocktake.number, className: "w-36" },
    { id: "date", header: "棚卸日", cell: (r) => <span className="num">{formatDate(r.stocktake.date)}</span>, sortValue: (r) => r.stocktake.date, className: "w-28" },
    {
      id: "target",
      header: "対象",
      cell: (r) => (
        <div className="min-w-0">
          <p className="line-clamp-1">{r.target}</p>
          {r.stocktake.note && <p className="line-clamp-1 text-xs text-muted-foreground">{r.stocktake.note.split("\n")[0]}</p>}
        </div>
      ),
      sortValue: (r) => r.target,
    },
    { id: "status", header: "状態", cell: (r) => <StatusBadge status={STOCKTAKE_STATUS[r.stocktake.status]} />, sortValue: (r) => r.stocktake.status, csv: (r) => STOCKTAKE_STATUS[r.stocktake.status].label },
    {
      id: "progress",
      header: "入力済み",
      cell: (r) => <ProgressBar value={r.lines ? r.counted / r.lines : 0} label={`${r.counted}／${r.lines}品目`} className="w-36" />,
      sortValue: (r) => (r.lines ? r.counted / r.lines : 0),
      csv: (r) => `${r.counted}/${r.lines}`,
      hideBelow: "md",
    },
    { id: "diffLines", header: "差異", align: "right", cell: (r) => `${formatNumber(r.diffLines)}品目`, sortValue: (r) => r.diffLines, hideBelow: "lg" },
    {
      id: "diffAmount",
      header: "差異金額",
      align: "right",
      cell: (r) => <span className={cn(r.diffAmount < 0 && "text-red-700")}>{formatYen(r.diffAmount)}</span>,
      sortValue: (r) => r.diffAmount,
      hideBelow: "lg",
    },
    { id: "confirmedAt", header: "確定日時", cell: (r) => <span className="num text-muted-foreground">{formatDateTime(r.stocktake.confirmedAt)}</span>, sortValue: (r) => r.stocktake.confirmedAt, hideBelow: "xl" },
  ];

  return (
    <>
      <PageHeader
        title="棚卸"
        description="保管場所の実在庫を数えて入力し、帳簿の在庫との差異を確定します。確定すると差異を在庫に反映し、入出庫履歴に「棚卸差異」として残ります。"
        actions={
          <Button size="sm" onClick={() => setCreating(true)}>
            <Plus className="size-3.5" />
            棚卸を始める
          </Button>
        }
      />
      {missing && <Callout tone="muted" className="mb-4" title="指定された棚卸が見つかりません。一覧から選んでください" />}
      {counting.length > 0 && (
        <Callout
          tone="info"
          className="mb-4"
          title={`実施中の棚卸が ${counting.length}件 あります`}
          action={
            <Button size="sm" variant="outline" onClick={() => onOpen(counting[0]!.id)}>
              {counting[0]!.number} を開く
            </Button>
          }
        >
          実棚数をすべて入力したら確定してください。実施中の棚卸と同じ保管場所では、新しい棚卸を始められません。
        </Callout>
      )}
      <StatGrid className="mb-4">
        <Stat label="実施中" value={`${counting.length}件`} note="実棚数の入力中" />
        <Stat label="直近の確定" value={lastConfirmed ? formatDate(lastConfirmed.date) : "—"} note={lastConfirmed ? lastConfirmed.number : "確定した棚卸はありません"} />
        <Stat label="直近の差異" value={lastSummary ? `${lastSummary.diffLines}品目` : "—"} note={lastSummary ? `差異金額 ${formatYen(lastSummary.diffAmount)}` : undefined} tone={lastSummary && lastSummary.diffAmount < 0 ? "warning" : "default"} />
        <Stat label="棚卸の回数" value={`${stocktakes.filter((s) => s.status === "confirmed").length}回`} note="確定した棚卸の数" />
      </StatGrid>
      <DataTable
        data={rows}
        columns={columns}
        getRowId={(r) => r.stocktake.id}
        searchText={(r) => [r.stocktake.number, r.target, r.stocktake.note].join(" ")}
        searchPlaceholder="棚卸番号・対象・メモ"
        filters={
          <FilterSelect
            label="状態"
            value={values.status}
            onChange={(v) => set("status", v)}
            options={(Object.keys(STOCKTAKE_STATUS) as (keyof typeof STOCKTAKE_STATUS)[]).map((k) => ({ value: k, label: STOCKTAKE_STATUS[k].label }))}
          />
        }
        filtered={filtered}
        onClearFilters={clear}
        initialSort={{ id: "date", desc: true }}
        onRowClick={(r) => onOpen(r.stocktake.id)}
        empty={{
          title: "棚卸の記録はありません",
          description: "「棚卸を始める」で対象の保管場所を選ぶと、帳簿の在庫が入った棚卸表ができます。",
          action: (
            <Button size="sm" onClick={() => setCreating(true)}>
              <Plus className="size-3.5" />
              棚卸を始める
            </Button>
          ),
        }}
        csv={{ fileName: "棚卸一覧", extra: [{ header: "メモ", value: (r) => r.stocktake.note }] }}
      />
      {creating && <CreateStocktakeDialog onClose={() => setCreating(false)} onCreated={onOpen} />}
    </>
  );
}

function CreateStocktakeDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const run = useRun();
  const today = useToday();
  const db = useDbStore((s) => s.db);
  const [defaults] = useState<StocktakeFormValues>(() => ({ date: today, locationId: null, itemType: "all", note: "" }));
  const { form, dirty, submitting, handle } = useDocumentForm({ schema: stocktakeSchema, defaultValues: defaults, warnUnsaved: false });
  const locations = useMemo(
    () => db.locations.filter((l) => l.active && l.kind !== "wip").map((l) => ({ value: l.id, label: l.name, group: l.kind === "material" ? "材料の保管場所" : "製品の保管場所" })),
    [db.locations],
  );

  const submit = handle((values) => {
    const result = run(createStocktake, values);
    if (!applyRunResult(form, result)) return false;
    const st = useDbStore.getState().db.stocktakes.find((s) => s.id === result.value);
    toast.success(`棚卸 ${st?.number ?? ""} を始めました（${st?.lines.length ?? 0}品目）`);
    onClose();
    onCreated(result.value);
    return true;
  });

  return (
    <FormDialog
      open
      onClose={onClose}
      title="棚卸を始める"
      description="選んだ保管場所にいま在庫がある品目と、そこが標準の保管場所の品目で棚卸表を作ります。帳簿の在庫数はこの時点の数です。"
      dirty={dirty}
      submitting={submitting}
      onSubmit={submit}
      submitLabel="棚卸表を作る"
    >
      <DateField control={form.control} name="date" label="棚卸日" required max={today} />
      <SelectField
        control={form.control}
        name="itemType"
        label="対象の品目"
        required
        options={[
          { value: "all", label: "材料と製品" },
          { value: "material", label: "材料だけ" },
          { value: "product", label: "製品だけ" },
        ]}
      />
      <SelectField control={form.control} name="locationId" label="保管場所" options={locations} nullable noneLabel="すべての保管場所" className="sm:col-span-2" />
      <TextField control={form.control} name="note" label="メモ" maxLength={200} placeholder="例：材料棚A の月次棚卸" className="sm:col-span-2" />
    </FormDialog>
  );
}

/* ───────── 棚卸表（実棚数の入力・確定） ───────── */

function validateCount(line: StocktakeLineView, value: number | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  if (Number.isNaN(value)) return "数値で入力してください";
  if (value < 0) return "0以上の数を入力してください";
  if (!line.allowDecimal && !Number.isInteger(value)) return `整数で入力してください（単位：${line.unit}）`;
  if (Math.abs(value * 1000 - Math.round(value * 1000)) > 1e-6) return "小数第3位までで入力してください";
  return null;
}

function StocktakeDetail({ stocktake: st, onBack }: { stocktake: Stocktake; onBack: () => void }) {
  useBreadcrumbLabel(st.number);
  const run = useRun();
  const confirm = useConfirm();
  const db = useDbStore((s) => s.db);
  const lines = useMemo(() => stocktakeLines(db, st), [db, st]);
  const editable = st.status === "counting";
  const [edits, setEdits] = useState<Record<string, number | null>>({});
  const [view, setView] = useState<string>(ALL);
  const [location, setLocation] = useState<string>(ALL);
  const [query, setQuery] = useState("");
  const dirty = Object.keys(edits).length > 0;
  useUnsavedChangesWarning(dirty);

  const valueOf = (l: StocktakeLineView) => (l.id in edits ? edits[l.id] : l.countedQty);
  const errors = new Map(lines.map((l) => [l.id, validateCount(l, valueOf(l))]).filter((e): e is [string, string] => e[1] !== null));
  const counted = lines.filter((l) => {
    const v = valueOf(l);
    return v !== null && v !== undefined && !Number.isNaN(v);
  });
  const diffOf = (l: StocktakeLineView) => {
    const v = valueOf(l);
    return v === null || v === undefined || Number.isNaN(v) ? null : Math.round((v - l.currentQty) * 1000) / 1000;
  };
  const diffLines = lines.filter((l) => (diffOf(l) ?? 0) !== 0);
  const diffAmount = Math.round(diffLines.reduce((s, l) => s + (diffOf(l) ?? 0) * l.unitPrice, 0));
  const moved = editable ? lines.filter((l) => l.currentQty !== l.systemQty) : [];
  const locations = [...new Map(lines.map((l) => [l.locationId, l.locationName])).entries()];

  const shown = lines.filter((l) => {
    if (location !== ALL && l.locationId !== location) return false;
    if (view === "uncounted" && counted.includes(l)) return false;
    if (view === "diff" && (diffOf(l) ?? 0) === 0) return false;
    if (query && !`${l.itemName} ${l.itemCode}`.toLowerCase().includes(query.toLowerCase())) return false;
    return true;
  });

  const save = (): boolean => {
    if (errors.size > 0) {
      toast.error(`実棚数の入力に誤りが ${errors.size}件 あります。赤く表示された欄を確認してください`);
      return false;
    }
    if (!dirty) return true;
    const counts = Object.entries(edits).map(([lineId, countedQty]) => ({ lineId, countedQty: countedQty ?? null }));
    const result = run(saveStocktakeCounts, { id: st.id, counts });
    if (!result.ok) {
      toast.error(result.error);
      return false;
    }
    setEdits({});
    return true;
  };

  const onSave = () => {
    if (save()) toast.success(`実棚数を保存しました（入力済み ${counted.length}／${lines.length}品目）`);
  };

  const fillBook = () => {
    const next = { ...edits };
    let n = 0;
    for (const l of shown) {
      const v = valueOf(l);
      if (v === null || v === undefined) {
        next[l.id] = l.currentQty;
        n += 1;
      }
    }
    setEdits(next);
    toast.info(n > 0 ? `未入力の ${n}品目 に帳簿数を入れました。数えた数と違う品目は直してから保存してください` : "表示中の品目に未入力はありません");
  };

  const onConfirm = async () => {
    const uncounted = lines.length - counted.length;
    if (uncounted > 0) {
      toast.error(`実棚数が未入力の品目が ${uncounted}件 あります。すべて入力してから確定してください`);
      setView("uncounted");
      return;
    }
    const ok = await confirm({
      title: "棚卸を確定しますか？",
      description: (
        <div className="space-y-1">
          <p>
            差異のある {diffLines.length}品目（差異金額 {formatYen(diffAmount)}）を在庫に反映します。確定した棚卸は変更・取消できません。
          </p>
          {diffLines.length > 0 && <p className="text-xs">製品の在庫が受注の引当数を下回る場合は、納期の遅い受注から引当を外します。</p>}
        </div>
      ),
      confirmLabel: "確定する",
    });
    if (!ok || !save()) return;
    const result = run(confirmStocktake, { id: st.id });
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    toast.success(
      `棚卸 ${st.number} を確定しました（差異 ${result.value.adjusted}件・${formatYen(result.value.amount)}）${result.value.released.length > 0 ? `。引当を外した受注：${result.value.released.join("、")}` : ""}`,
    );
  };

  const onCancel = async () => {
    const reason = await confirm({
      title: "棚卸を取り消しますか？",
      description: `${st.number} を取り消します。入力した実棚数は在庫に反映しません。`,
      reason: { label: "取消理由", placeholder: "例：対象の保管場所の誤り", required: false },
      confirmLabel: "取り消す",
      destructive: true,
    });
    if (reason === false) return;
    const result = run(cancelStocktake, { id: st.id, reason });
    if (result.ok) {
      setEdits({});
      toast.success(`棚卸 ${st.number} を取り消しました`);
    } else toast.error(result.error);
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="num">{st.number}</span>
            <StatusBadge status={STOCKTAKE_STATUS[st.status]} />
          </span>
        }
        description={`${formatDate(st.date)}・${targetLabel(db, st)}`}
        actions={
          <>
            <Button variant="outline" size="sm" onClick={onBack}>
              <ArrowLeft className="size-3.5" />
              棚卸の一覧へ
            </Button>
            {editable && (
              <>
                <Button variant="outline" size="sm" onClick={() => void onCancel()}>
                  <Ban className="size-3.5" />
                  取り消す
                </Button>
                <Button variant="outline" size="sm" onClick={onSave} disabled={!dirty}>
                  <Save className="size-3.5" />
                  保存する
                </Button>
                <Button size="sm" onClick={() => void onConfirm()}>
                  <ClipboardCheck className="size-3.5" />
                  確定する
                </Button>
              </>
            )}
          </>
        }
      />
      {editable ? (
        <Callout tone="info" title="実棚数を入力してください">
          数えた数を「実棚数」に入力して保存します（途中で保存して続きから入力できます）。すべて入力したら「確定する」で差異を在庫に反映します。
        </Callout>
      ) : st.status === "confirmed" ? (
        <Callout tone="success" title={`${formatDateTime(st.confirmedAt)} に確定しました`}>
          差異は入出庫履歴に「棚卸差異」として記録しています。
        </Callout>
      ) : (
        <Callout tone="muted" title="取り消した棚卸です">
          {st.note.split("\n").find((l) => l.startsWith("【取消】"))?.slice(4) || "入力した実棚数は在庫に反映していません。"}
        </Callout>
      )}
      {moved.length > 0 && (
        <Callout tone="warning" title={`棚卸を始めた後に入出庫があった品目が ${moved.length}件 あります`}>
          差異は「いまの帳簿数」との差で計算します（{moved.slice(0, 3).map((l) => l.itemName).join("、")}
          {moved.length > 3 ? ` ほか${moved.length - 3}件` : ""}）。
        </Callout>
      )}
      <StatGrid>
        <Stat label="対象" value={`${lines.length}品目`} note={targetLabel(db, st)} />
        <Stat label="入力済み" value={`${counted.length}／${lines.length}`} note={<ProgressBar value={lines.length ? counted.length / lines.length : 0} label="入力の進み具合" showValue={false} />} />
        <Stat label="差異あり" value={`${diffLines.length}品目`} tone={diffLines.length > 0 ? "warning" : "default"} note="実棚数 − 帳簿数 が 0 でない品目" />
        <Stat label="差異金額" value={formatYen(diffAmount)} tone={diffAmount < 0 ? "danger" : "default"} note="差異 × 単価（材料は仕入単価、製品は標準原価）" />
      </StatGrid>
      <RecordTabs
        tabs={[
          {
            value: "sheet",
            label: `棚卸表（${lines.length}）`,
            content: (
              <section className="rounded-lg border bg-card" aria-label="棚卸表">
                <div className="flex flex-wrap items-center gap-2 border-b p-3">
                  <Input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="品目名・コードで探す" aria-label="品目を探す" className="h-8 w-56 text-[13px]" />
                  <FilterSelect
                    label="表示"
                    value={view}
                    onChange={setView}
                    options={[
                      { value: "uncounted", label: "未入力だけ" },
                      { value: "diff", label: "差異ありだけ" },
                    ]}
                  />
                  <FilterSelect label="保管場所" value={location} onChange={setLocation} options={locations.map(([value, label]) => ({ value, label }))} />
                  {editable && (
                    <Button type="button" variant="outline" size="sm" className="ml-auto" onClick={fillBook}>
                      <Copy className="size-3.5" />
                      未入力に帳簿数を入れる
                    </Button>
                  )}
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[860px] text-sm">
                    <thead className="bg-muted/60 text-xs text-muted-foreground">
                      <tr>
                        <th className="px-3 py-2 text-left font-medium">保管場所</th>
                        <th className="px-3 py-2 text-left font-medium">品目</th>
                        <th className="px-3 py-2 text-right font-medium">帳簿数（開始時）</th>
                        <th className="px-3 py-2 text-right font-medium">いまの帳簿数</th>
                        <th className="w-44 px-3 py-2 text-right font-medium">実棚数</th>
                        <th className="px-3 py-2 text-right font-medium">差異</th>
                        <th className="px-3 py-2 text-right font-medium">差異金額</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {shown.length === 0 && (
                        <tr>
                          <td colSpan={7} className="px-3 py-8 text-center text-sm text-muted-foreground">
                            条件に合う品目はありません
                          </td>
                        </tr>
                      )}
                      {shown.map((l) => {
                        const value = valueOf(l);
                        const error = errors.get(l.id);
                        const diff = diffOf(l);
                        return (
                          <tr key={l.id} className={cn(l.id in edits && "bg-amber-50/40")}>
                            <td className="px-3 py-1.5 text-muted-foreground">{l.locationName}</td>
                            <td className="px-3 py-1.5">
                              <p className="line-clamp-1">{l.itemName}</p>
                              <p className="num text-xs text-muted-foreground">
                                {ITEM_TYPE_LABEL[l.itemType]}・{l.itemCode}
                              </p>
                            </td>
                            <td className="num px-3 py-1.5 text-right text-muted-foreground">{formatQty(l.systemQty, l.unit)}</td>
                            <td className={cn("num px-3 py-1.5 text-right", l.currentQty !== l.systemQty && editable && "font-medium text-amber-800")}>{formatQty(l.currentQty, l.unit)}</td>
                            <td className="px-3 py-1.5">
                              {editable ? (
                                <div>
                                  <NumberInput
                                    value={value ?? null}
                                    onChange={(v) => setEdits((e) => ({ ...e, [l.id]: v }))}
                                    suffix={l.unit}
                                    maxDecimals={l.allowDecimal ? 3 : 0}
                                    aria-label={`${l.itemName}（${l.locationName}）の実棚数`}
                                    aria-invalid={error ? true : undefined}
                                    placeholder="未入力"
                                  />
                                  {error && <p className="mt-0.5 text-right text-[11px] text-destructive">{error}</p>}
                                </div>
                              ) : (
                                <p className="num text-right">{formatQty(l.countedQty, l.unit)}</p>
                              )}
                            </td>
                            <td className="px-3 py-1.5 text-right">{diff === null ? <span className="text-muted-foreground">—</span> : diff === 0 ? <span className="num text-muted-foreground">0</span> : <SignedQty value={diff} unit={l.unit} />}</td>
                            <td className={cn("num px-3 py-1.5 text-right", diff !== null && diff < 0 && "text-red-700")}>{diff ? formatYen(Math.round(diff * l.unitPrice)) : ""}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <p className="flex items-center gap-1.5 border-t px-3 py-2 text-xs text-muted-foreground">
                  <ClipboardList className="size-3.5" aria-hidden />
                  {shown.length}品目を表示中。{dirty && <span className="font-medium text-amber-800">保存していない入力が {Object.keys(edits).length}件 あります。</span>}
                </p>
              </section>
            ),
          },
        ]}
        history={{ entityType: "stocktake", entityId: st.id }}
      />
    </div>
  );
}
