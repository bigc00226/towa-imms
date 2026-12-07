"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Calculator, Plus, Trash2 } from "lucide-react";
import { useFieldArray, useFormState, useWatch, type Path } from "react-hook-form";
import { ComboboxField, NumberField, SelectField, SwitchField, TextareaField, TextField, type FormControl } from "@/components/forms/form-fields";
import { FormActions, FormSection } from "@/components/forms/form-layout";
import { NumberInput } from "@/components/forms/number-input";
import { Button } from "@/components/ui/button";
import { estimateStandardCost, OVERHEAD_RATE } from "@/lib/calculations/costing";
import { formatNumber, formatPercent, formatYen } from "@/lib/formatting";
import { cn } from "@/lib/utils";
import { productSchema, type ProductInput } from "@/lib/validation/masters";
import { typicalLotSize } from "@/selectors/masters";
import { useDbStore } from "@/stores/db-store";
import type { Database } from "@/types/database";
import type { Product } from "@/types/masters";
import { MASTER_META } from "../master-config";
import { locationOptions, materialOptions, nameById, processOptions, unitOptions } from "../options";
import { useMasterForm } from "../use-master-form";

const META = MASTER_META.products;

export function productToInput(p: Product): ProductInput {
  return {
    code: p.code,
    name: p.name,
    category: p.category,
    drawingNo: p.drawingNo,
    unitId: p.unitId,
    standardPrice: p.standardPrice,
    standardCost: p.standardCost,
    bom: p.bom.map((b) => ({ materialId: b.materialId, quantityPerUnit: b.quantityPerUnit })),
    routing: p.routing.map((r) => ({ processId: r.processId, setupMinutes: r.setupMinutes, minutesPerUnit: r.minutesPerUnit })),
    locationId: p.locationId,
    safetyStock: p.safetyStock,
    leadTimeDays: p.leadTimeDays,
    note: p.note,
    active: p.active,
  };
}

const emptyBomLine = (): ProductInput["bom"][number] => ({ materialId: "", quantityPerUnit: null });
const emptyStep = (): ProductInput["routing"][number] => ({ processId: "", setupMinutes: 0, minutesPerUnit: null });

function emptyInput(db: Database): ProductInput {
  // 単位は、いまの製品で一番多く使われているもの
  const unitCount = new Map<string, number>();
  for (const p of db.products) unitCount.set(p.unitId, (unitCount.get(p.unitId) ?? 0) + 1);
  const commonUnit = [...unitCount.entries()].sort((a, b) => b[1] - a[1]).find(([id]) => db.units.some((u) => u.id === id && u.active))?.[0];
  return {
    code: "",
    name: "",
    category: "",
    drawingNo: "",
    unitId: commonUnit ?? db.units.find((u) => u.active)?.id ?? "",
    standardPrice: null,
    standardCost: null,
    bom: [emptyBomLine()],
    routing: [emptyStep()],
    locationId: db.locations.find((l) => l.active && l.kind === "product")?.id ?? "",
    safetyStock: 0,
    leadTimeDays: 7,
    note: "",
    active: true,
  };
}

/** 既存の製品を元に新しい製品を登録するときの初期値（品番は空にする） */
function copyInput(source: Product): ProductInput {
  return { ...productToInput(source), code: "", name: `${source.name}（複製）`, active: true };
}

export function ProductForm({ product, copyFrom }: { product?: Product; copyFrom?: Product }) {
  const router = useRouter();
  const db = useDbStore((s) => s.db);
  const [defaults] = useState(() => {
    const current = useDbStore.getState().db;
    return product ? productToInput(product) : copyFrom ? copyInput(copyFrom) : emptyInput(current);
  });
  const { form, submit, submitting, dirty } = useMasterForm({
    collection: "products",
    schema: productSchema,
    defaultValues: defaults,
    id: product?.id,
    nameOf: (v) => v.name,
    onSaved: (id) => router.push(`${META.href}/${id}`),
  });
  const control = form.control;
  const unitId = useWatch({ control, name: "unitId" });
  const unit = nameById(db.units, unitId);
  const allowDecimal = db.units.find((u) => u.id === unitId)?.allowDecimal ?? false;
  const categories = [...new Set(db.products.map((p) => p.category).filter(Boolean))].sort();

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <FormSection title="基本情報">
        <TextField control={control} name="code" label="品番" required inputClassName="num uppercase" maxLength={30} description="半角英数字とハイフン。重複はできません" placeholder="例：SS-250" />
        <TextField control={control} name="name" label="品名" required className="lg:col-span-2" placeholder="例：精密シャフト φ25×250" />
        <TextField control={control} name="category" label="分類" list="product-categories" description="候補から選ぶか、新しい分類を入力してください" placeholder="例：シャフト" />
        <datalist id="product-categories">
          {categories.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
        <TextField control={control} name="drawingNo" label="図番" inputClassName="num" placeholder="例：DW-1234 Rev.C" />
        <SelectField control={control} name="unitId" label="単位" required options={unitOptions(db, product?.unitId)} />
        <SwitchField control={control} name="active" label="状態" description="無効にすると、新しい見積・受注・生産指示で選べなくなります" />
      </FormSection>

      <FormSection title="価格・在庫">
        <NumberField control={control} name="standardPrice" label="標準単価" required prefix="¥" suffix={unit ? `/${unit}` : undefined} maxDecimals={2} description="見積・受注で最初に入る販売単価" />
        <NumberField control={control} name="standardCost" label="標準原価" required prefix="¥" suffix={unit ? `/${unit}` : undefined} maxDecimals={2} description="原価計算・粗利の基準。下の「原価の目安」から入れられます" />
        <SelectField control={control} name="locationId" label="保管場所" required options={locationOptions(db, "product", product?.locationId)} description="完成品を入庫する標準の置き場所" />
        <NumberField control={control} name="safetyStock" label="安全在庫" required suffix={unit} maxDecimals={allowDecimal ? 3 : 0} description="0 にすると在庫の不足を通知しません" />
        <NumberField control={control} name="leadTimeDays" label="標準製造日数" required suffix="営業日" maxDecimals={0} description="生産指示の完了予定日の目安" />
        <TextareaField control={control} name="note" label="備考" className="sm:col-span-full" />
      </FormSection>

      <BomEditor control={control} db={db} />
      <RoutingEditor control={control} db={db} />
      <CostEstimatePanel control={control} db={db} productId={product?.id ?? copyFrom?.id} onApply={(total) => form.setValue("standardCost", total, { shouldDirty: true, shouldValidate: true })} />

      <FormActions dirty={dirty} submitting={submitting} cancelHref={product ? `${META.href}/${product.id}` : META.href} submitLabel={product ? "更新する" : "登録する"} />
    </form>
  );
}

/* ───────── 材料構成 ───────── */

function BomEditor({ control, db }: { control: FormControl<ProductInput>; db: Database }) {
  const { fields, append, remove } = useFieldArray({ control, name: "bom" });
  const lines = useWatch({ control, name: "bom" }) ?? [];
  const keep = lines.map((l) => l.materialId);
  const options = materialOptions(db, keep);

  return (
    <FormSection
      title={`材料構成（${fields.length}行）`}
      description="製品1個をつくるのに使う材料と量。購入品だけの製品なら空でもかまいません"
      actions={
        <Button type="button" variant="outline" size="sm" onClick={() => append(emptyBomLine())} disabled={fields.length >= 30}>
          <Plus className="size-3.5" />
          材料を追加
        </Button>
      }
    >
      <div className="col-span-full overflow-x-auto">
        {fields.length === 0 ? (
          <p className="rounded-md border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">材料はまだありません。「材料を追加」で行を足してください。</p>
        ) : (
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th className="w-10 pb-2 font-medium">No.</th>
                <th className="pb-2 font-medium">材料</th>
                <th className="w-44 pb-2 font-medium">1個あたりの使用量</th>
                <th className="w-28 pb-2 text-right font-medium">単価</th>
                <th className="w-28 pb-2 text-right font-medium">材料費/個</th>
                <th className="w-12 pb-2" aria-label="操作" />
              </tr>
            </thead>
            <tbody>
              {fields.map((f, i) => {
                const line = lines[i];
                const material = db.materials.find((m) => m.id === line?.materialId);
                const mUnit = material ? nameById(db.units, material.unitId) : "";
                const cost = material && typeof line?.quantityPerUnit === "number" ? material.unitPrice * line.quantityPerUnit : null;
                return (
                  <tr key={f.id} className="border-b align-top last:border-b-0">
                    <td className="num pt-2.5 text-muted-foreground">{i + 1}</td>
                    <td className="py-1.5 pr-3">
                      <ComboboxField control={control} name={`bom.${i}.materialId` as Path<ProductInput>} label={`材料（${i + 1}行目）`} hideLabel options={options} placeholder="材料を選んでください" />
                    </td>
                    <td className="py-1.5 pr-3">
                      <NumberField control={control} name={`bom.${i}.quantityPerUnit` as Path<ProductInput>} label={`使用量（${i + 1}行目）`} hideLabel suffix={mUnit} maxDecimals={4} />
                    </td>
                    <td className="num pt-2.5 text-right text-muted-foreground">{material ? `${formatYen(material.unitPrice)}/${mUnit}` : "—"}</td>
                    <td className="num pt-2.5 text-right">{cost === null ? "—" : formatYen(Math.round(cost))}</td>
                    <td className="py-1.5 text-right">
                      <Button type="button" variant="ghost" size="icon-sm" onClick={() => remove(i)} aria-label={`${i + 1}行目の材料を削除`}>
                        <Trash2 className="size-3.5" />
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </FormSection>
  );
}

/* ───────── 標準工程 ───────── */

function RoutingEditor({ control, db }: { control: FormControl<ProductInput>; db: Database }) {
  const { fields, append, remove, move } = useFieldArray({ control, name: "routing" });
  const steps = useWatch({ control, name: "routing" }) ?? [];
  const options = processOptions(
    db,
    steps.map((s) => s.processId),
  );
  // 「1つ以上登録してください」など、行ではなく表全体へのエラー
  const { errors } = useFormState({ control, name: "routing" });
  const listError = errors.routing?.root?.message ?? errors.routing?.message;

  return (
    <FormSection
      title={`標準工程（${fields.length}工程）`}
      description="作業する順に並べてください。生産指示をつくると、この順で工程が入ります"
      actions={
        <Button type="button" variant="outline" size="sm" onClick={() => append(emptyStep())} disabled={fields.length >= 20}>
          <Plus className="size-3.5" />
          工程を追加
        </Button>
      }
    >
      <div className="col-span-full overflow-x-auto">
        {listError && (
          <p role="alert" className="mb-2 text-xs text-destructive">
            {String(listError)}
          </p>
        )}
        {fields.length === 0 ? (
          <p className="rounded-md border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">工程がありません。「工程を追加」で行を足してください。</p>
        ) : (
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th className="w-10 pb-2 font-medium">順</th>
                <th className="pb-2 font-medium">工程</th>
                <th className="w-32 pb-2 font-medium">段取時間</th>
                <th className="w-36 pb-2 font-medium">1個あたりの標準時間</th>
                <th className="w-28 pb-2 text-right font-medium">チャージ</th>
                <th className="w-28 pb-2 text-right font-medium">加工費/個</th>
                <th className="w-28 pb-2" aria-label="操作" />
              </tr>
            </thead>
            <tbody>
              {fields.map((f, i) => {
                const step = steps[i];
                const process = db.processes.find((p) => p.id === step?.processId);
                const cost = process && typeof step?.minutesPerUnit === "number" ? (process.chargeRate * step.minutesPerUnit) / 60 : null;
                return (
                  <tr key={f.id} className="border-b align-top last:border-b-0">
                    <td className="num pt-2.5 text-muted-foreground">{i + 1}</td>
                    <td className="py-1.5 pr-3">
                      <SelectField control={control} name={`routing.${i}.processId` as Path<ProductInput>} label={`工程（${i + 1}番目）`} hideLabel options={options} placeholder="工程を選んでください" />
                    </td>
                    <td className="py-1.5 pr-3">
                      <NumberField control={control} name={`routing.${i}.setupMinutes` as Path<ProductInput>} label={`段取時間（${i + 1}番目）`} hideLabel suffix="分" maxDecimals={1} />
                    </td>
                    <td className="py-1.5 pr-3">
                      <NumberField control={control} name={`routing.${i}.minutesPerUnit` as Path<ProductInput>} label={`標準時間（${i + 1}番目）`} hideLabel suffix="分" maxDecimals={2} />
                    </td>
                    <td className="num pt-2.5 text-right text-muted-foreground">{process ? `${formatYen(process.chargeRate)}/時` : "—"}</td>
                    <td className="num pt-2.5 text-right">{cost === null ? "—" : formatYen(Math.round(cost))}</td>
                    <td className="py-1.5">
                      <div className="flex justify-end">
                        <Button type="button" variant="ghost" size="icon-sm" onClick={() => move(i, i - 1)} disabled={i === 0} aria-label={`${i + 1}番目の工程を上へ`}>
                          <ArrowUp className="size-3.5" />
                        </Button>
                        <Button type="button" variant="ghost" size="icon-sm" onClick={() => move(i, i + 1)} disabled={i === fields.length - 1} aria-label={`${i + 1}番目の工程を下へ`}>
                          <ArrowDown className="size-3.5" />
                        </Button>
                        <Button type="button" variant="ghost" size="icon-sm" onClick={() => remove(i)} aria-label={`${i + 1}番目の工程を削除`}>
                          <Trash2 className="size-3.5" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </FormSection>
  );
}

/* ───────── 原価の目安 ───────── */

function CostEstimatePanel({ control, db, productId, onApply }: { control: FormControl<ProductInput>; db: Database; productId?: string; onApply: (total: number) => void }) {
  const [lotSize, setLotSize] = useState<number | null>(() => (productId ? typicalLotSize(db, productId) : 100));
  const bom = useWatch({ control, name: "bom" }) ?? [];
  const routing = useWatch({ control, name: "routing" }) ?? [];
  const price = useWatch({ control, name: "standardPrice" });
  // 入力途中の空欄・読めない値は 1個として扱う
  const lot = typeof lotSize === "number" && Number.isFinite(lotSize) && lotSize >= 1 ? Math.floor(lotSize) : 1;
  const current = useWatch({ control, name: "standardCost" });

  const estimate = estimateStandardCost(
    bom.flatMap((b) => {
      const m = db.materials.find((x) => x.id === b.materialId);
      return m && typeof b.quantityPerUnit === "number" ? [{ unitPrice: m.unitPrice, quantityPerUnit: b.quantityPerUnit }] : [];
    }),
    routing.flatMap((r) => {
      const p = db.processes.find((x) => x.id === r.processId);
      return p && typeof r.minutesPerUnit === "number" ? [{ chargeRate: p.chargeRate, minutesPerUnit: r.minutesPerUnit, setupMinutes: r.setupMinutes ?? 0 }] : [];
    }),
    lot,
  );
  const margin = typeof price === "number" && price > 0 && typeof current === "number" ? (price - current) / price : null;
  const rows = [
    { label: "材料費", value: estimate.material },
    { label: "加工費", value: estimate.processing },
    { label: `段取費（${formatNumber(lot)}個で按分）`, value: estimate.setup },
    { label: `間接費（${formatPercent(OVERHEAD_RATE, 0)}）`, value: estimate.overhead },
  ];

  return (
    <FormSection
      title="原価の目安"
      description="材料の単価と工程のチャージから計算した1個あたりの原価です。標準原価を決めるときの参考にしてください"
      columns={2}
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <label htmlFor="cost-lot" className="text-[13px] font-medium">
            段取費を按分するロット数
          </label>
          <NumberInput id="cost-lot" value={lotSize} onChange={setLotSize} suffix="個" maxDecimals={0} className="w-32" />
        </div>
        <dl className="divide-y rounded-md border text-sm">
          {rows.map((r) => (
            <div key={r.label} className="flex justify-between px-3 py-1.5">
              <dt className="text-muted-foreground">{r.label}</dt>
              <dd className="num">{formatYen(Math.round(r.value))}</dd>
            </div>
          ))}
          <div className="flex justify-between bg-muted/40 px-3 py-2 font-semibold">
            <dt>原価の目安（10円単位）</dt>
            <dd className="num">{formatYen(estimate.total)}</dd>
          </div>
        </dl>
      </div>
      <div className="flex flex-col justify-between gap-3 rounded-md border bg-muted/20 p-3 text-sm">
        <dl className="space-y-1.5">
          <div className="flex justify-between">
            <dt className="text-muted-foreground">いまの標準原価</dt>
            <dd className="num">{typeof current === "number" ? formatYen(current) : "—"}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-muted-foreground">目安との差</dt>
            <dd className={cn("num", typeof current === "number" && Math.abs(current - estimate.total) > estimate.total * 0.1 && "font-medium text-amber-700")}>
              {typeof current === "number" ? `${current - estimate.total >= 0 ? "+" : ""}${formatYen(current - estimate.total)}` : "—"}
            </dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-muted-foreground">標準単価に対する粗利率</dt>
            <dd className={cn("num", margin !== null && margin < 0 && "font-medium text-red-700")}>{margin === null ? "—" : formatPercent(margin)}</dd>
          </div>
        </dl>
        {margin !== null && margin < 0 && <p className="text-xs text-red-700">標準原価が標準単価を上回っています。単価か原価を見直してください。</p>}
        <Button type="button" variant="outline" size="sm" className="self-start" disabled={estimate.total <= 0} onClick={() => onApply(estimate.total)}>
          <Calculator className="size-3.5" />
          目安を標準原価に入れる
        </Button>
      </div>
    </FormSection>
  );
}
