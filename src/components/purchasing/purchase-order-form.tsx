"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Plus, Send, Trash2 } from "lucide-react";
import { useFieldArray, useFormState, useWatch, type UseFormReturn } from "react-hook-form";
import { toast } from "sonner";
import { Callout } from "@/components/common/callout";
import { ComboboxField, DateField, NumberField, SelectField, TextareaField, TextField, type SelectOption } from "@/components/forms/form-fields";
import { applyRunResult, FormActions, FormSection } from "@/components/forms/form-layout";
import { useDocumentForm } from "@/components/forms/use-document-form";
import { employeeOptions, locationOptions, materialOptionsForSupplier, nameById, paymentTermHint, supplierOptions } from "@/components/masters/options";
import { TotalsSummary, num } from "@/components/sales/sales-parts";
import { Button } from "@/components/ui/button";
import { calcDocumentTotals } from "@/lib/calculations/documents";
import { lineAmount, roundQty } from "@/lib/calculations/money";
import { addBusinessDays, parseDate, toISODate } from "@/lib/dates";
import { formatNumber, formatQty, formatYen } from "@/lib/formatting";
import { MAX_DOCUMENT_LINES } from "@/lib/validation/sales";
import { purchaseOrderSchema, type PurchaseOrderFormValues, type PurchaseOrderInput } from "@/lib/validation/purchasing";
import { materialStockRows } from "@/selectors/masters";
import { receivedQtyOfLine } from "@/selectors/purchasing";
import { createPurchaseOrder, issuePurchaseOrder, updatePurchaseOrder } from "@/services/purchasing";
import { useDb, useDbStore, useRun, useToday } from "@/stores/db-store";
import type { ID, ISODate } from "@/types/common";
import type { Database } from "@/types/database";
import type { PurchaseOrder } from "@/types/transactions";

type LineValues = PurchaseOrderFormValues["lines"][number];
type PoForm = UseFormReturn<PurchaseOrderFormValues, unknown, PurchaseOrderInput>;

/** 新規登録画面に URL で渡す初期値（材料の所要量・発注残・マスタ画面から） */
export interface PurchaseOrderPreset {
  supplierId?: ID | null;
  /** 材料と数量 */
  items?: { materialId: ID; quantity: number }[];
  productionOrderId?: ID | null;
  /** 数量が「所要量 − 在庫 − 発注残」の不足分（材料の所要量の画面から開いたとき） */
  fromShortage?: boolean;
}

const emptyLine = (): LineValues => ({ materialId: "", quantity: null, unitPrice: null, dueDate: "", note: "" });

/** 発注日から、仕入先の標準リードタイム（営業日）後の日付 */
function defaultDueDate(db: Database, supplierId: ID | null | undefined, orderDate: ISODate): ISODate {
  const supplier = db.suppliers.find((s) => s.id === supplierId);
  const holidays = new Set(db.settings.companyHolidays);
  return toISODate(addBusinessDays(parseDate(orderDate), Math.max(1, supplier?.leadTimeDays ?? 7), holidays));
}

function poToValues(po: PurchaseOrder): PurchaseOrderFormValues {
  return {
    supplierId: po.supplierId,
    orderDate: po.orderDate,
    deliveryLocationId: po.deliveryLocationId,
    buyerId: po.buyerId,
    productionOrderId: po.productionOrderId,
    lines: po.lines.map((l) => ({ id: l.id, materialId: l.materialId, quantity: l.quantity, unitPrice: l.unitPrice, dueDate: l.dueDate, note: l.note })),
    note: po.note,
  };
}

function defaultBuyer(db: Database): ID | null {
  const me = db.employees.find((e) => e.id === db.settings.currentUserId && e.active);
  return me ? me.id : null;
}

function defaultLocation(db: Database, materialId: ID | undefined): ID {
  const material = db.materials.find((m) => m.id === materialId);
  const own = db.locations.find((l) => l.id === material?.locationId && l.active && l.kind === "material");
  return own?.id ?? db.locations.find((l) => l.active && l.kind === "material")?.id ?? "";
}

function newValues(db: Database, today: ISODate, preset: PurchaseOrderPreset): PurchaseOrderFormValues {
  const items = (preset.items ?? []).filter((i) => db.materials.some((m) => m.id === i.materialId && m.active)).slice(0, MAX_DOCUMENT_LINES);
  const firstMaterial = db.materials.find((m) => m.id === items[0]?.materialId);
  const supplier = db.suppliers.find((s) => s.active && s.id === (preset.supplierId ?? firstMaterial?.supplierId));
  const production = db.productionOrders.find((p) => p.id === preset.productionOrderId && p.status !== "cancelled" && p.status !== "completed");
  const due = defaultDueDate(db, supplier?.id, today);
  return {
    supplierId: supplier?.id ?? "",
    orderDate: today,
    deliveryLocationId: defaultLocation(db, firstMaterial?.id),
    buyerId: defaultBuyer(db),
    productionOrderId: production?.id ?? null,
    lines: items.length
      ? items.map((i) => {
          const m = db.materials.find((x) => x.id === i.materialId)!;
          return { materialId: m.id, quantity: i.quantity > 0 ? roundQty(i.quantity) : null, unitPrice: m.unitPrice, dueDate: due, note: "" };
        })
      : [emptyLine()],
    note: "",
  };
}

function copyValues(db: Database, source: PurchaseOrder, today: ISODate): PurchaseOrderFormValues {
  const supplier = db.suppliers.find((s) => s.id === source.supplierId && s.active);
  const due = defaultDueDate(db, supplier?.id, today);
  const location = db.locations.find((l) => l.id === source.deliveryLocationId && l.active && l.kind === "material");
  return {
    supplierId: supplier?.id ?? "",
    orderDate: today,
    deliveryLocationId: location?.id ?? defaultLocation(db, source.lines[0]?.materialId),
    buyerId: defaultBuyer(db) ?? source.buyerId,
    productionOrderId: null,
    lines: source.lines
      .filter((l) => db.materials.some((m) => m.id === l.materialId && m.active))
      .map((l) => ({ materialId: l.materialId, quantity: l.quantity, unitPrice: l.unitPrice, dueDate: due, note: l.note })),
    note: source.note,
  };
}

export function PurchaseOrderForm({ po, copyFrom, preset = {} }: { po?: PurchaseOrder; copyFrom?: PurchaseOrder; preset?: PurchaseOrderPreset }) {
  const router = useRouter();
  const run = useRun();
  const today = useToday();
  const db = useDbStore((s) => s.db);
  const [defaults] = useState<PurchaseOrderFormValues>(() => {
    const current = useDbStore.getState().db;
    if (po) return poToValues(po);
    if (copyFrom) {
      const values = copyValues(current, copyFrom, today);
      return values.lines.length ? values : { ...values, lines: [emptyLine()] };
    }
    return newValues(current, today, preset);
  });
  const { form, dirty, submitting, handle } = useDocumentForm({ schema: purchaseOrderSchema, defaultValues: defaults });
  const control = form.control;

  // 入荷済みの明細（材料・単価を変えられない、行を消せない、数量の下限）
  const received = useMemo(() => {
    const map = new Map<ID, number>();
    for (const l of po?.lines ?? []) {
      const got = receivedQtyOfLine(db, l.id);
      if (got > 0) map.set(l.id, got);
    }
    return map;
  }, [db, po]);
  const hasReceipts = received.size > 0;

  const supplierId = useWatch({ control, name: "supplierId" });
  const supplier = db.suppliers.find((s) => s.id === supplierId);

  const onSupplierChange = (value: string | null, previous: string | null) => {
    if (!value) return;
    const orderDate = form.getValues("orderDate");
    if (!orderDate) return;
    // 納入予定日が前の仕入先の標準のままなら、新しい仕入先のリードタイムで入れ直す
    const before = defaultDueDate(db, previous, orderDate);
    const after = defaultDueDate(db, value, orderDate);
    form.getValues("lines").forEach((l, i) => {
      if (!l.dueDate || l.dueDate === before) form.setValue(`lines.${i}.dueDate`, after, { shouldDirty: true, shouldValidate: form.formState.isSubmitted });
    });
  };

  const productionOptions: SelectOption[] = useMemo(
    () =>
      db.productionOrders
        .filter((p) => (p.status !== "cancelled" && p.status !== "completed") || p.id === po?.productionOrderId)
        .sort((a, b) => b.number.localeCompare(a.number))
        .map((p) => ({ value: p.id, label: `${p.number}　${nameById(db.products, p.productId)}` })),
    [db.productionOrders, db.products, po?.productionOrderId],
  );

  // 押したボタン：「発注する」「保存して発注する」なら intent は "issue"
  const submit = handle((values, intent) => {
    const issue = intent === "issue";
    if (po) {
      const result = run(updatePurchaseOrder, { ...values, id: po.id });
      if (!applyRunResult(form, result)) return false;
      if (issue) {
        const issued = run(issuePurchaseOrder, { id: po.id });
        if (!issued.ok) {
          toast.error(`変更は保存しましたが、発注済みにできませんでした：${issued.error}`);
          router.push(`/purchasing/${po.id}`);
          return true;
        }
        toast.success(`発注 ${po.number} を保存し、発注済みにしました`);
      } else {
        toast.success(`発注 ${po.number} を保存しました`);
      }
      router.push(`/purchasing/${po.id}`);
      return true;
    }
    const result = run(createPurchaseOrder, { ...values, issue, copiedFromId: copyFrom?.id ?? null });
    if (!applyRunResult(form, result)) return false;
    const number = useDbStore.getState().db.purchaseOrders.find((p) => p.id === result.value)?.number ?? "";
    toast.success(issue ? `発注 ${number} を登録し、発注済みにしました` : `発注 ${number} を作成中として保存しました`);
    router.push(`/purchasing/${result.value}`);
    return true;
  });

  const isDraft = !po || po.state === "draft";
  const terms = supplier ? [supplier.leadTimeDays ? `標準リードタイム ${supplier.leadTimeDays}日` : "", paymentTermHint(db, supplier.paymentTermId) ?? "", supplier.tradeTerms].filter(Boolean).join("・") : undefined;

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      {preset.fromShortage && preset.items && preset.items.length > 0 && !po && (
        <Callout tone="info" title="不足している材料と数量を入れてあります">
          数量は「所要量 − 在庫 − 発注残」で計算した不足分です。仕入先の最低発注量や標準発注量に合わせて調整してください。
        </Callout>
      )}
      <FormSection title="発注の内容">
        <ComboboxField
          control={control}
          name="supplierId"
          label="仕入先"
          required
          options={supplierOptions(db, po?.supplierId)}
          placeholder="仕入先を選んでください"
          onValueChange={onSupplierChange}
          disabled={hasReceipts}
          description={hasReceipts ? "入荷済みの発注は仕入先を変更できません" : terms}
        />
        <DateField control={control} name="orderDate" label="発注日" required />
        <SelectField control={control} name="deliveryLocationId" label="納入場所" required options={locationOptions(db, "material", po?.deliveryLocationId)} placeholder="選んでください" />
        <ComboboxField control={control} name="buyerId" label="購買担当" options={employeeOptions(db, po?.buyerId)} clearable placeholder="選んでください" />
        <SelectField
          control={control}
          name="productionOrderId"
          label="手配元の生産指示"
          options={productionOptions}
          nullable
          noneLabel="指定しない（在庫の補充など）"
          description="生産指示のための材料なら選んでください"
          className="lg:col-span-2"
        />
      </FormSection>

      <PurchaseLines form={form} db={db} received={received} />

      <div className="grid gap-4 lg:grid-cols-3">
        <FormSection title="備考" columns={2} className="lg:col-span-2 lg:self-start">
          <TextareaField control={control} name="note" label="備考（注文書に載ります）" className="sm:col-span-2" rows={4} placeholder="例：ミルシート添付をお願いします" />
        </FormSection>
        <PurchaseTotals form={form} taxRate={po?.taxRate ?? db.settings.taxRate} />
      </div>

      <FormActions
        dirty={dirty}
        submitting={submitting}
        cancelHref={po ? `/purchasing/${po.id}` : "/purchasing"}
        submitLabel={po ? "変更を保存する" : "作成中として保存"}
        submitVariant={po ? "default" : "outline"}
        extra={
          isDraft ? (
            <Button type="submit" variant={po ? "outline" : "default"} disabled={submitting} data-intent="issue" className={po ? undefined : "order-last"}>
              <Send className="size-4" />
              {po ? "保存して発注する" : "発注する"}
            </Button>
          ) : undefined
        }
      />
    </form>
  );
}

function PurchaseTotals({ form, taxRate }: { form: PoForm; taxRate: number }) {
  const rounding = useDbStore((s) => s.db.settings.taxRounding);
  const lines = useWatch({ control: form.control, name: "lines" }) ?? [];
  const totals = calcDocumentTotals(
    lines.map((l) => ({ quantity: num(l?.quantity), unitPrice: num(l?.unitPrice), unitCost: 0 })),
    taxRate,
    rounding,
  );
  return <TotalsSummary totals={totals} taxRate={taxRate} showCost={false} className="lg:self-start" />;
}

/* ───────── 明細 ───────── */

function PurchaseLines({ form, db, received }: { form: PoForm; db: Database; received: Map<ID, number> }) {
  const control = form.control;
  const { fields, append, remove, move } = useFieldArray({ control, name: "lines" });
  const lines = useWatch({ control, name: "lines" }) ?? [];
  const supplierId = useWatch({ control, name: "supplierId" });
  const orderDate = useWatch({ control, name: "orderDate" });
  const stock = useDb((d) => materialStockRows(d));
  const options = materialOptionsForSupplier(
    db,
    supplierId,
    lines.map((l) => l?.materialId),
  );
  const { errors } = useFormState({ control, name: "lines" });
  const listError = errors.lines?.root?.message ?? errors.lines?.message;

  /** 材料を選んだら、単価（最終仕入単価）・数量（標準発注量）・納入予定日・納入場所を入れる */
  const onMaterialChange = (index: number, materialId: string | null, previousId: string | null) => {
    const material = db.materials.find((m) => m.id === materialId);
    if (!material) return;
    const prev = db.materials.find((m) => m.id === previousId);
    const line = form.getValues(`lines.${index}`);
    const opts = { shouldDirty: true, shouldValidate: form.formState.isSubmitted };
    if (line.unitPrice === null || (prev && line.unitPrice === prev.unitPrice)) form.setValue(`lines.${index}.unitPrice`, material.unitPrice, opts);
    if (line.quantity === null || (prev && line.quantity === prev.reorderQty)) form.setValue(`lines.${index}.quantity`, material.reorderQty || null, opts);
    if (!line.dueDate && orderDate) form.setValue(`lines.${index}.dueDate`, defaultDueDate(db, supplierId, orderDate), opts);
    if (!form.getValues("deliveryLocationId")) form.setValue("deliveryLocationId", defaultLocation(db, material.id), opts);
  };

  return (
    <FormSection
      title={`明細（${fields.length}行）`}
      description="材料を選ぶと、単価（最終仕入単価）・数量（標準発注量）と、仕入先の標準リードタイムから求めた納入予定日が入ります"
      actions={
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => append({ ...emptyLine(), dueDate: orderDate ? defaultDueDate(db, supplierId, orderDate) : "" })}
          disabled={fields.length >= MAX_DOCUMENT_LINES}
        >
          <Plus className="size-3.5" />
          行を追加
        </Button>
      }
    >
      <div className="col-span-full overflow-x-auto">
        {listError && (
          <p role="alert" className="mb-2 text-xs text-destructive">
            {String(listError)}
          </p>
        )}
        <table className="w-full min-w-[1000px] text-sm">
          <thead>
            <tr className="border-b text-left text-xs text-muted-foreground">
              <th className="w-9 pb-2 font-medium">No.</th>
              <th className="pb-2 font-medium">材料</th>
              <th className="w-40 pb-2 font-medium">発注数量</th>
              <th className="w-36 pb-2 font-medium">発注単価</th>
              <th className="w-28 pr-4 pb-2 text-right font-medium">金額</th>
              <th className="w-40 pb-2 font-medium">納入予定日</th>
              <th className="w-40 pb-2 font-medium">摘要</th>
              <th className="w-24 pb-2" aria-label="操作" />
            </tr>
          </thead>
          <tbody>
            {fields.map((f, i) => {
              const line = lines[i];
              const material = db.materials.find((m) => m.id === line?.materialId);
              const unit = material ? nameById(db.units, material.unitId) : "";
              const allowDecimal = material ? (db.units.find((u) => u.id === material.unitId)?.allowDecimal ?? false) : true;
              const got = line?.id ? (received.get(line.id) ?? 0) : 0;
              const locked = got > 0;
              const s = material ? stock.get(material.id) : undefined;
              const n = i + 1;
              const otherSupplier = material && supplierId && material.supplierId !== supplierId ? nameById(db.suppliers, material.supplierId) : "";
              return (
                <tr key={f.id} className="border-b align-top last:border-b-0">
                  <td className="num pt-2.5 text-muted-foreground">{n}</td>
                  <td className="py-1.5 pr-3">
                    <ComboboxField
                      control={control}
                      name={`lines.${i}.materialId`}
                      label={`材料（${n}行目）`}
                      hideLabel
                      options={options}
                      placeholder="材料を選んでください"
                      disabled={locked}
                      onValueChange={(v, prev) => onMaterialChange(i, v, prev)}
                    />
                    {material && (
                      <p className="num mt-1 text-[11px] leading-tight text-muted-foreground">
                        {[material.grade, material.spec].filter(Boolean).join("・")}
                        {s && (
                          <span className={s.stock < material.reorderPoint ? "ml-2 text-amber-700" : "ml-2"}>
                            在庫 {formatQty(s.stock, unit)}・発注残 {formatQty(s.onOrder, unit)}・発注点 {formatQty(material.reorderPoint, unit)}
                          </span>
                        )}
                      </p>
                    )}
                    {otherSupplier && <p className="mt-0.5 text-[11px] text-amber-700">この材料の主仕入先は {otherSupplier} です</p>}
                    {locked && <p className="mt-0.5 text-[11px] text-muted-foreground">入荷済みのため、材料と単価は変えられません</p>}
                  </td>
                  <td className="py-1.5 pr-3">
                    <NumberField control={control} name={`lines.${i}.quantity`} label={`発注数量（${n}行目）`} hideLabel suffix={unit} maxDecimals={allowDecimal ? 3 : 0} />
                    {locked && <p className="num mt-1 text-[11px] leading-tight text-muted-foreground">入荷済 {formatNumber(got, 3)}・これ以上にできます</p>}
                    {!locked && material && material.reorderQty > 0 && num(line?.quantity) !== material.reorderQty && (
                      <p className="num mt-1 text-[11px] leading-tight text-muted-foreground">標準発注量 {formatQty(material.reorderQty, unit)}</p>
                    )}
                  </td>
                  <td className="py-1.5 pr-3">
                    <NumberField control={control} name={`lines.${i}.unitPrice`} label={`発注単価（${n}行目）`} hideLabel prefix="¥" maxDecimals={2} disabled={locked} />
                    {material && num(line?.unitPrice) !== material.unitPrice && <p className="num mt-1 text-[11px] leading-tight text-muted-foreground">最終仕入 {formatYen(material.unitPrice)}</p>}
                  </td>
                  <td className="num pt-2 pr-4 text-right">{formatYen(lineAmount(num(line?.quantity), num(line?.unitPrice)))}</td>
                  <td className="py-1.5 pr-3">
                    <DateField control={control} name={`lines.${i}.dueDate`} label={`納入予定日（${n}行目）`} hideLabel />
                  </td>
                  <td className="py-1.5 pr-3">
                    <TextField control={control} name={`lines.${i}.note`} label={`摘要（${n}行目）`} hideLabel maxLength={100} placeholder="例：定尺 2m" />
                  </td>
                  <td className="py-1.5 text-right whitespace-nowrap">
                    <Button type="button" variant="ghost" size="icon-sm" onClick={() => move(i, i - 1)} disabled={i === 0} aria-label={`${n}行目を上へ`}>
                      <ArrowUp className="size-3.5" />
                    </Button>
                    <Button type="button" variant="ghost" size="icon-sm" onClick={() => move(i, i + 1)} disabled={i === fields.length - 1} aria-label={`${n}行目を下へ`}>
                      <ArrowDown className="size-3.5" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => remove(i)}
                      disabled={fields.length === 1 || locked}
                      aria-label={`${n}行目を削除`}
                      title={locked ? "入荷済みの明細は削除できません" : undefined}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </FormSection>
  );
}
