"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Plus, Send, Trash2 } from "lucide-react";
import { useFieldArray, useFormState, useWatch, type UseFormReturn } from "react-hook-form";
import { toast } from "sonner";
import { customerOptions, employeeOptions, nameById, productOptions } from "@/components/masters/options";
import { ComboboxField, DateField, NumberField, TextareaField, TextField } from "@/components/forms/form-fields";
import { applyRunResult, FormActions, FormSection } from "@/components/forms/form-layout";
import { useDocumentForm } from "@/components/forms/use-document-form";
import { Button } from "@/components/ui/button";
import { calcDocumentTotals, calcLine } from "@/lib/calculations/documents";
import { addDaysISO } from "@/lib/dates";
import { formatYen } from "@/lib/formatting";
import { MAX_DOCUMENT_LINES, quotationSchema, type QuotationFormValues, type QuotationInput } from "@/lib/validation/sales";
import { createQuotation, updateQuotation } from "@/services/sales";
import { useDbStore, useRun, useToday } from "@/stores/db-store";
import type { Database } from "@/types/database";
import type { Quotation } from "@/types/transactions";
import { MarginText, PriceHint, TotalsSummary, num, useDefaultPrice } from "../sales-parts";

type LineValues = QuotationFormValues["lines"][number];
type QuotationForm = UseFormReturn<QuotationFormValues, unknown, QuotationInput>;

const emptyLine = (): LineValues => ({ productId: "", itemName: "", quantity: null, unitPrice: null, unitCost: null, note: "" });

export function quotationToValues(q: Quotation): QuotationFormValues {
  return {
    customerId: q.customerId,
    subject: q.subject,
    salesRepId: q.salesRepId,
    issueDate: q.issueDate,
    validUntil: q.validUntil,
    deliveryTerms: q.deliveryTerms,
    deliveryPlace: q.deliveryPlace,
    paymentTerms: q.paymentTerms,
    lines: q.lines.map((l) => ({ id: l.id, productId: l.productId, itemName: l.itemName, quantity: l.quantity, unitPrice: l.unitPrice, unitCost: l.unitCost, note: l.note })),
    note: q.note,
  };
}

function newValues(db: Database, today: string, customerId: string | null): QuotationFormValues {
  const customer = db.customers.find((c) => c.id === customerId && c.active);
  const me = db.employees.find((e) => e.id === db.settings.currentUserId);
  return {
    customerId: customer?.id ?? "",
    subject: "",
    // 担当営業は顧客の担当、いなければ操作中のユーザー（営業部の人なら）
    salesRepId: customer?.salesRepId ?? (me && db.customers.some((c) => c.salesRepId === me.id) ? me.id : null),
    issueDate: today,
    validUntil: addDaysISO(today, 30),
    deliveryTerms: "",
    deliveryPlace: "",
    paymentTerms: customer ? nameById(db.paymentTerms, customer.paymentTermId) : "",
    lines: [emptyLine()],
    note: "",
  };
}

/** 既存の見積を元に作るとき（見積日は今日、明細の ID は引き継がない） */
function copyValues(source: Quotation, today: string): QuotationFormValues {
  const v = quotationToValues(source);
  return { ...v, issueDate: today, validUntil: addDaysISO(today, 30), lines: v.lines.map((l) => ({ ...l, id: undefined })) };
}

export function QuotationForm({ quotation, copyFrom, initialCustomerId }: { quotation?: Quotation; copyFrom?: Quotation; initialCustomerId?: string | null }) {
  const router = useRouter();
  const run = useRun();
  const today = useToday();
  const db = useDbStore((s) => s.db);
  const [defaults] = useState<QuotationFormValues>(() => {
    const current = useDbStore.getState().db;
    if (quotation) return quotationToValues(quotation);
    if (copyFrom) return copyValues(copyFrom, today);
    return newValues(current, today, initialCustomerId ?? null);
  });
  const { form, dirty, submitting, handle } = useDocumentForm({ schema: quotationSchema, defaultValues: defaults });
  const control = form.control;

  const onCustomerChange = (value: string | null, previous: string | null) => {
    const next = db.customers.find((c) => c.id === value);
    if (!next) return;
    const prev = db.customers.find((c) => c.id === previous);
    const term = (c: typeof prev) => (c ? nameById(db.paymentTerms, c.paymentTermId) : "");
    const cur = form.getValues();
    // 支払条件・担当営業は、空欄か前の顧客のままなら新しい顧客のものにする
    if (!cur.paymentTerms || cur.paymentTerms === term(prev)) form.setValue("paymentTerms", term(next), { shouldDirty: true });
    if (!cur.salesRepId || cur.salesRepId === prev?.salesRepId) form.setValue("salesRepId", next.salesRepId, { shouldDirty: true });
  };

  // 新規登録で押したボタン：「登録して提出済みにする」なら intent は "submitted"
  const submit = handle((values, intent) => {
    const status = intent === "submitted" ? "submitted" : "draft";
    if (quotation) {
      const result = run(updateQuotation, { ...values, id: quotation.id });
      if (!applyRunResult(form, result)) return false;
      toast.success(`見積 ${quotation.number} を更新しました`);
      router.push(`/quotations/${quotation.id}`);
      return true;
    }
    const result = run(createQuotation, { ...values, status, copiedFromId: copyFrom?.id ?? null });
    if (!applyRunResult(form, result)) return false;
    const number = useDbStore.getState().db.quotations.find((q) => q.id === result.value)?.number ?? "";
    toast.success(status === "submitted" ? `見積 ${number} を登録し、提出済みにしました` : `見積 ${number} を登録しました`);
    router.push(`/quotations/${result.value}`);
    return true;
  });

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <FormSection title="見積の内容">
        <ComboboxField
          control={control}
          name="customerId"
          label="顧客"
          required
          options={customerOptions(db, quotation?.customerId)}
          placeholder="顧客を選んでください"
          onValueChange={onCustomerChange}
        />
        <TextField control={control} name="subject" label="件名" required className="lg:col-span-2" placeholder="例：精密シャフト 100本 製作" maxLength={100} />
        <ComboboxField control={control} name="salesRepId" label="担当営業" options={employeeOptions(db, quotation?.salesRepId)} clearable placeholder="選んでください" />
        <DateField control={control} name="issueDate" label="見積日" required />
        <DateField control={control} name="validUntil" label="有効期限" required description={quotation ? undefined : "見積日の30日後を入れてあります"} />
        <TextField control={control} name="deliveryTerms" label="納期条件" placeholder="例：ご注文後 15営業日" maxLength={100} />
        <TextField control={control} name="deliveryPlace" label="受渡場所" placeholder="例：貴社指定場所" maxLength={100} />
        <TextField control={control} name="paymentTerms" label="支払条件" description="顧客を選ぶと、顧客マスタの支払条件が入ります" maxLength={100} />
      </FormSection>

      <QuotationLines form={form} db={db} />

      <div className="grid gap-4 lg:grid-cols-3">
        <FormSection title="備考" columns={2} className="lg:col-span-2">
          <TextareaField control={control} name="note" label="備考（見積書に載ります）" className="sm:col-span-2" rows={4} placeholder="例：材料価格の変動により、単価を見直す場合があります。" />
        </FormSection>
        <QuotationTotals form={form} taxRate={quotation?.taxRate ?? db.settings.taxRate} />
      </div>

      <FormActions
        dirty={dirty}
        submitting={submitting}
        cancelHref={quotation ? `/quotations/${quotation.id}` : "/quotations"}
        submitLabel={quotation ? "更新する" : "登録する"}
        extra={
          quotation ? undefined : (
            <Button type="submit" variant="outline" disabled={submitting} data-intent="submitted">
              <Send className="size-4" />
              登録して提出済みにする
            </Button>
          )
        }
      />
    </form>
  );
}

function QuotationTotals({ form, taxRate }: { form: QuotationForm; taxRate: number }) {
  const rounding = useDbStore((s) => s.db.settings.taxRounding);
  const lines = useWatch({ control: form.control, name: "lines" }) ?? [];
  const totals = calcDocumentTotals(
    lines.map((l) => ({ quantity: num(l?.quantity), unitPrice: num(l?.unitPrice), unitCost: num(l?.unitCost) })),
    taxRate,
    rounding,
  );
  return <TotalsSummary totals={totals} taxRate={taxRate} className="self-start" />;
}

/* ───────── 明細 ───────── */

function QuotationLines({ form, db }: { form: QuotationForm; db: Database }) {
  const control = form.control;
  const { fields, append, remove, move } = useFieldArray({ control, name: "lines" });
  const lines = useWatch({ control, name: "lines" }) ?? [];
  const customerId = useWatch({ control, name: "customerId" });
  const defaultPrice = useDefaultPrice();
  const options = productOptions(
    db,
    lines.map((l) => l?.productId),
  );
  const { errors } = useFormState({ control, name: "lines" });
  const listError = errors.lines?.root?.message ?? errors.lines?.message;

  /** 製品を選んだら、品名・単価・原価を入れる（手で書き換えた値は残す） */
  const onProductChange = (index: number, productId: string | null, previousId: string | null) => {
    const product = db.products.find((p) => p.id === productId);
    if (!product) return;
    const prev = db.products.find((p) => p.id === previousId);
    const line = form.getValues(`lines.${index}`);
    const opts = { shouldDirty: true, shouldValidate: form.formState.isSubmitted };
    if (!line.itemName || (prev && line.itemName === prev.name)) form.setValue(`lines.${index}.itemName`, product.name, opts);
    if (line.unitPrice === null || (prev && line.unitPrice === defaultPrice(customerId, prev.id))) form.setValue(`lines.${index}.unitPrice`, defaultPrice(customerId, product.id), opts);
    if (line.unitCost === null || (prev && line.unitCost === prev.standardCost)) form.setValue(`lines.${index}.unitCost`, product.standardCost, opts);
  };

  return (
    <FormSection
      title={`明細（${fields.length}行）`}
      description="製品を選ぶと、品名・単価（同じ顧客への前回の受注単価、なければ標準単価）・原価（標準原価）が入ります"
      actions={
        <Button type="button" variant="outline" size="sm" onClick={() => append(emptyLine())} disabled={fields.length >= MAX_DOCUMENT_LINES}>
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
        {fields.length === 0 ? (
          <p className="rounded-md border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">明細がありません。「行を追加」で行を足してください。</p>
        ) : (
          <table className="w-full min-w-[1080px] text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th className="w-9 pb-2 font-medium">No.</th>
                <th className="pb-2 font-medium">製品・品名</th>
                <th className="w-32 pb-2 font-medium">数量</th>
                <th className="w-36 pb-2 font-medium">単価</th>
                <th className="w-32 pb-2 font-medium">原価</th>
                <th className="w-32 pr-4 pb-2 text-right font-medium">金額・粗利率</th>
                <th className="w-40 pb-2 font-medium">摘要</th>
                <th className="w-24 pb-2" aria-label="操作" />
              </tr>
            </thead>
            <tbody>
              {fields.map((f, i) => {
                const line = lines[i];
                const product = db.products.find((p) => p.id === line?.productId);
                const unit = product ? nameById(db.units, product.unitId) : "";
                const allowDecimal = product ? (db.units.find((u) => u.id === product.unitId)?.allowDecimal ?? false) : true;
                const calc = calcLine({ quantity: num(line?.quantity), unitPrice: num(line?.unitPrice), unitCost: num(line?.unitCost) });
                const n = i + 1;
                return (
                  <tr key={f.id} className="border-b align-top last:border-b-0">
                    <td className="num pt-2.5 text-muted-foreground">{n}</td>
                    <td className="space-y-1.5 py-1.5 pr-3">
                      <ComboboxField
                        control={control}
                        name={`lines.${i}.productId`}
                        label={`製品（${n}行目）`}
                        hideLabel
                        options={options}
                        placeholder="製品を選んでください"
                        onValueChange={(v, prev) => onProductChange(i, v, prev)}
                      />
                      <TextField control={control} name={`lines.${i}.itemName`} label={`品名・仕様（${n}行目）`} hideLabel placeholder="品名・仕様" maxLength={100} />
                    </td>
                    <td className="py-1.5 pr-3">
                      <NumberField control={control} name={`lines.${i}.quantity`} label={`数量（${n}行目）`} hideLabel suffix={unit} maxDecimals={allowDecimal ? 3 : 0} />
                    </td>
                    <td className="py-1.5 pr-3">
                      <NumberField control={control} name={`lines.${i}.unitPrice`} label={`単価（${n}行目）`} hideLabel prefix="¥" maxDecimals={2} />
                      <PriceHint productId={line?.productId} customerId={customerId} unitPrice={line?.unitPrice} />
                    </td>
                    <td className="py-1.5 pr-3">
                      <NumberField control={control} name={`lines.${i}.unitCost`} label={`原価（${n}行目）`} hideLabel prefix="¥" maxDecimals={2} />
                    </td>
                    <td className="num pt-2 pr-4 text-right">
                      <p>{formatYen(calc.amount)}</p>
                      <MarginText rate={calc.marginRate} amount={calc.amount} className="text-xs" />
                    </td>
                    <td className="py-1.5 pr-3">
                      <TextField control={control} name={`lines.${i}.note`} label={`摘要（${n}行目）`} hideLabel maxLength={100} />
                    </td>
                    <td className="py-1.5 text-right whitespace-nowrap">
                      <Button type="button" variant="ghost" size="icon-sm" onClick={() => move(i, i - 1)} disabled={i === 0} aria-label={`${n}行目を上へ`}>
                        <ArrowUp className="size-3.5" />
                      </Button>
                      <Button type="button" variant="ghost" size="icon-sm" onClick={() => move(i, i + 1)} disabled={i === fields.length - 1} aria-label={`${n}行目を下へ`}>
                        <ArrowDown className="size-3.5" />
                      </Button>
                      <Button type="button" variant="ghost" size="icon-sm" onClick={() => remove(i)} disabled={fields.length === 1} aria-label={`${n}行目を削除`}>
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
