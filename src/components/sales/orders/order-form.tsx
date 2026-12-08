"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { useFieldArray, useFormState, useWatch, type UseFormReturn } from "react-hook-form";
import { toast } from "sonner";
import { useConfirm } from "@/components/common/confirm-dialog";
import { ComboboxField, DateField, NumberField, TextareaField, TextField } from "@/components/forms/form-fields";
import { applyRunResult, FormActions, FormSection } from "@/components/forms/form-layout";
import { useDocumentForm } from "@/components/forms/use-document-form";
import { customerOptions, employeeOptions, nameById, productOptions } from "@/components/masters/options";
import { Button } from "@/components/ui/button";
import { calcDocumentTotals, calcLine } from "@/lib/calculations/documents";
import { addBusinessDays, parseDate, toISODate } from "@/lib/dates";
import { formatNumber, formatYen } from "@/lib/formatting";
import { MAX_DOCUMENT_LINES, salesOrderSchema, type SalesOrderFormValues, type SalesOrderInput } from "@/lib/validation/sales";
import { backlogAmount, lineFulfillment } from "@/selectors/sales";
import { createSalesOrder, updateSalesOrder } from "@/services/sales";
import { useDbStore, useRun, useToday } from "@/stores/db-store";
import type { ID } from "@/types/common";
import type { Database } from "@/types/database";
import type { SalesOrder } from "@/types/transactions";
import { CreditSummary, creditConfirmOptions, MarginText, num, PriceHint, TotalsSummary, useCreditCheck, useDefaultPrice } from "../sales-parts";

type LineValues = SalesOrderFormValues["lines"][number];
type OrderForm = UseFormReturn<SalesOrderFormValues, unknown, SalesOrderInput>;

/** 変更する受注の明細ごとの進み具合（数量の下限・製品を変えられるか） */
interface LineProgress {
  shipped: number;
  allocated: number;
  inProduction: number;
  minQty: number;
  /** 引当・生産・出荷のいずれかが始まっている（製品を変えられない・行を消せない） */
  locked: boolean;
}

const emptyLine = (): LineValues => ({ productId: "", itemName: "", quantity: null, unitPrice: null, unitCost: null, requestedDate: "", confirmedDate: "", note: "" });

function orderToValues(o: SalesOrder): SalesOrderFormValues {
  return {
    customerId: o.customerId,
    customerPoNumber: o.customerPoNumber,
    orderDate: o.orderDate,
    salesRepId: o.salesRepId,
    productionManagerId: o.productionManagerId,
    deliveryPlace: o.deliveryPlace,
    lines: o.lines.map((l) => ({
      id: l.id,
      productId: l.productId,
      itemName: l.itemName,
      quantity: l.quantity,
      unitPrice: l.unitPrice,
      unitCost: l.unitCost,
      requestedDate: l.requestedDate,
      confirmedDate: l.confirmedDate,
      note: l.note,
    })),
    note: o.note,
  };
}

function newValues(db: Database, today: string, customerId: string | null): SalesOrderFormValues {
  const customer = db.customers.find((c) => c.id === customerId && c.active);
  const me = db.employees.find((e) => e.id === db.settings.currentUserId);
  return {
    customerId: customer?.id ?? "",
    customerPoNumber: "",
    orderDate: today,
    salesRepId: customer?.salesRepId ?? (me && db.customers.some((c) => c.salesRepId === me.id) ? me.id : null),
    productionManagerId: null,
    deliveryPlace: "",
    lines: [emptyLine()],
    note: "",
  };
}

export function OrderForm({ order, initialCustomerId }: { order?: SalesOrder; initialCustomerId?: string | null }) {
  const router = useRouter();
  const run = useRun();
  const confirm = useConfirm();
  const today = useToday();
  const db = useDbStore((s) => s.db);
  const [defaults] = useState<SalesOrderFormValues>(() => (order ? orderToValues(order) : newValues(useDbStore.getState().db, today, initialCustomerId ?? null)));
  const { form, dirty, submitting, handle } = useDocumentForm({ schema: salesOrderSchema, defaultValues: defaults });
  const control = form.control;

  const progress = useMemo(() => {
    const map = new Map<ID, LineProgress>();
    for (const l of order?.lines ?? []) {
      const f = lineFulfillment(db, l);
      const hasProduction = db.productionOrders.some((p) => p.salesOrderLineId === l.id && p.status !== "cancelled");
      map.set(l.id, {
        shipped: f.shippedQty,
        allocated: l.allocatedQty,
        inProduction: f.inProductionQty,
        minQty: f.shippedQty + l.allocatedQty,
        locked: f.shippedQty > 0 || l.allocatedQty > 0 || hasProduction || f.soldQty > 0,
      });
    }
    return map;
  }, [db, order]);

  // 与信：入力中の明細の未出荷分（税込）
  const taxRate = order?.taxRate ?? db.settings.taxRate;
  const customerId = useWatch({ control, name: "customerId" });
  const lines = useWatch({ control, name: "lines" }) ?? [];
  const thisAmount = backlogAmount(
    lines.map((l) => ({ quantity: num(l?.quantity), unitPrice: num(l?.unitPrice), shippedQty: l?.id ? (progress.get(l.id)?.shipped ?? 0) : 0 })),
    taxRate,
    db.settings.taxRounding,
  );
  const credit = useCreditCheck(customerId || undefined, thisAmount, order);
  const currentAmount = useMemo(
    () => (order ? backlogAmount(order.lines.map((l) => ({ quantity: l.quantity, unitPrice: l.unitPrice, shippedQty: progress.get(l.id)?.shipped ?? 0 })), order.taxRate, db.settings.taxRounding) : 0),
    [order, progress, db.settings.taxRounding],
  );

  const onCustomerChange = (value: string | null, previous: string | null) => {
    const next = db.customers.find((c) => c.id === value);
    if (!next) return;
    const prev = db.customers.find((c) => c.id === previous);
    const cur = form.getValues();
    if (!cur.salesRepId || cur.salesRepId === prev?.salesRepId) form.setValue("salesRepId", next.salesRepId, { shouldDirty: true });
  };

  const submit = handle(async (values) => {
    // 与信を超えるときは確認する（変更では、使用額が増えるときだけ）
    if (credit && credit.over > 0 && (!order || thisAmount > currentAmount)) {
      const ok = await confirm(creditConfirmOptions(credit));
      if (!ok) return false;
    }
    const creditOver = credit && credit.over > 0 ? credit.over : undefined;
    if (order) {
      const result = run(updateSalesOrder, { ...values, id: order.id, creditOver });
      if (!applyRunResult(form, result)) return false;
      toast.success(`受注 ${order.number} を変更しました`);
      router.push(`/orders/${order.id}`);
      return true;
    }
    const result = run(createSalesOrder, { ...values, creditOver });
    if (!applyRunResult(form, result)) return false;
    const number = useDbStore.getState().db.salesOrders.find((o) => o.id === result.value)?.number ?? "";
    toast.success(`受注 ${number} を登録しました`);
    router.push(`/orders/${result.value}`);
    return true;
  });

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <FormSection title="受注の内容">
        <ComboboxField
          control={control}
          name="customerId"
          label="顧客"
          required
          options={customerOptions(db, order?.customerId)}
          placeholder="顧客を選んでください"
          onValueChange={onCustomerChange}
          disabled={order ? [...progress.values()].some((p) => p.shipped > 0) : false}
          description={order && [...progress.values()].some((p) => p.shipped > 0) ? "出荷済みの受注は顧客を変更できません" : undefined}
        />
        <TextField control={control} name="customerPoNumber" label="客先注文番号" placeholder="例：PO-2612-0123" maxLength={40} description="お客様の注文書の番号" />
        <DateField control={control} name="orderDate" label="受注日" required />
        <ComboboxField control={control} name="salesRepId" label="営業担当" options={employeeOptions(db, order?.salesRepId)} clearable placeholder="選んでください" />
        <ComboboxField control={control} name="productionManagerId" label="生産担当" options={employeeOptions(db, order?.productionManagerId)} clearable placeholder="選んでください" />
        <TextField control={control} name="deliveryPlace" label="納入先" placeholder="例：本社工場 受入口" maxLength={100} />
      </FormSection>

      <OrderLines form={form} db={db} progress={progress} />

      <div className="grid gap-4 lg:grid-cols-3">
        <FormSection title="備考" columns={2} className="lg:col-span-2 lg:self-start">
          <TextareaField control={control} name="note" label="備考" className="sm:col-span-2" rows={4} placeholder="例：納品時に検査成績書を添付" />
        </FormSection>
        <div className="space-y-4">
          <OrderTotals form={form} taxRate={taxRate} />
          <CreditSummary check={credit} />
        </div>
      </div>

      <FormActions dirty={dirty} submitting={submitting} cancelHref={order ? `/orders/${order.id}` : "/orders"} submitLabel={order ? "変更を保存する" : "登録する"} />
    </form>
  );
}

function OrderTotals({ form, taxRate }: { form: OrderForm; taxRate: number }) {
  const rounding = useDbStore((s) => s.db.settings.taxRounding);
  const lines = useWatch({ control: form.control, name: "lines" }) ?? [];
  const totals = calcDocumentTotals(
    lines.map((l) => ({ quantity: num(l?.quantity), unitPrice: num(l?.unitPrice), unitCost: num(l?.unitCost) })),
    taxRate,
    rounding,
  );
  return <TotalsSummary totals={totals} taxRate={taxRate} />;
}

/* ───────── 明細 ───────── */

function OrderLines({ form, db, progress }: { form: OrderForm; db: Database; progress: Map<ID, LineProgress> }) {
  const control = form.control;
  const { fields, append, remove, move } = useFieldArray({ control, name: "lines" });
  const lines = useWatch({ control, name: "lines" }) ?? [];
  const customerId = useWatch({ control, name: "customerId" });
  const orderDate = useWatch({ control, name: "orderDate" });
  const defaultPrice = useDefaultPrice();
  const options = productOptions(
    db,
    lines.map((l) => l?.productId),
  );
  const { errors } = useFormState({ control, name: "lines" });
  const listError = errors.lines?.root?.message ?? errors.lines?.message;
  const holidays = useMemo(() => new Set(db.settings.companyHolidays), [db.settings.companyHolidays]);

  /** 製品を選んだら、品名・単価・原価と、空欄の納期を入れる */
  const onProductChange = (index: number, productId: string | null, previousId: string | null) => {
    const product = db.products.find((p) => p.id === productId);
    if (!product) return;
    const prev = db.products.find((p) => p.id === previousId);
    const line = form.getValues(`lines.${index}`);
    const opts = { shouldDirty: true, shouldValidate: form.formState.isSubmitted };
    if (!line.itemName || (prev && line.itemName === prev.name)) form.setValue(`lines.${index}.itemName`, product.name, opts);
    if (line.unitPrice === null || (prev && line.unitPrice === defaultPrice(customerId, prev.id))) form.setValue(`lines.${index}.unitPrice`, defaultPrice(customerId, product.id), opts);
    if (line.unitCost === null || (prev && line.unitCost === prev.standardCost)) form.setValue(`lines.${index}.unitCost`, product.standardCost, opts);
    if (!line.requestedDate && orderDate) {
      // 受注日から、標準製造日数＋出荷準備2日（営業日）
      const due = toISODate(addBusinessDays(parseDate(orderDate), product.leadTimeDays + 2, holidays));
      form.setValue(`lines.${index}.requestedDate`, due, opts);
      if (!line.confirmedDate) form.setValue(`lines.${index}.confirmedDate`, due, opts);
    }
  };

  return (
    <FormSection
      title={`明細（${fields.length}行）`}
      description="製品を選ぶと、品名・単価（前回の受注単価、なければ標準単価）・原価と、標準製造日数から求めた納期が入ります"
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
        <table className="w-full min-w-[1080px] text-sm">
          <thead>
            <tr className="border-b text-left text-xs text-muted-foreground">
              <th className="w-9 pb-2 font-medium">No.</th>
              <th className="pb-2 font-medium">製品・品名</th>
              <th className="w-36 pb-2 font-medium">受注数量</th>
              <th className="w-36 pb-2 font-medium">受注単価</th>
              <th className="w-32 pr-4 pb-2 text-right font-medium">金額・粗利率</th>
              <th className="w-48 pb-2 font-medium">納期（希望・確定）</th>
              <th className="w-36 pb-2 font-medium">摘要</th>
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
              const p = line?.id ? progress.get(line.id) : undefined;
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
                      disabled={p?.locked}
                      onValueChange={(v, prev) => onProductChange(i, v, prev)}
                    />
                    <TextField control={control} name={`lines.${i}.itemName`} label={`品名・仕様（${n}行目）`} hideLabel placeholder="品名・仕様" maxLength={100} />
                    {p?.locked && <p className="text-[11px] text-muted-foreground">引当・生産・出荷が始まっているため、製品は変えられません</p>}
                  </td>
                  <td className="py-1.5 pr-3">
                    <NumberField control={control} name={`lines.${i}.quantity`} label={`受注数量（${n}行目）`} hideLabel suffix={unit} maxDecimals={allowDecimal ? 3 : 0} />
                    {p && p.minQty > 0 && (
                      <p className="num mt-1 text-[11px] leading-tight text-muted-foreground">
                        出荷済 {formatNumber(p.shipped, 3)}・引当 {formatNumber(p.allocated, 3)}
                        <br />
                        {formatNumber(p.minQty, 3)} 以上にできます
                      </p>
                    )}
                  </td>
                  <td className="py-1.5 pr-3">
                    <NumberField control={control} name={`lines.${i}.unitPrice`} label={`受注単価（${n}行目）`} hideLabel prefix="¥" maxDecimals={2} />
                    <PriceHint productId={line?.productId} customerId={customerId} unitPrice={line?.unitPrice} />
                  </td>
                  <td className="num pt-2 pr-4 text-right">
                    <p>{formatYen(calc.amount)}</p>
                    <MarginText rate={calc.marginRate} amount={calc.amount} className="text-xs" />
                  </td>
                  <td className="py-1.5 pr-3">
                    <div className="grid grid-cols-[2rem_1fr] items-start gap-x-1.5 gap-y-1.5">
                      <span className="pt-1.5 text-xs text-muted-foreground">希望</span>
                      <DateField control={control} name={`lines.${i}.requestedDate`} label={`希望納期（${n}行目）`} hideLabel />
                      <span className="pt-1.5 text-xs text-muted-foreground">確定</span>
                      <DateField control={control} name={`lines.${i}.confirmedDate`} label={`確定納期（${n}行目）`} hideLabel />
                    </div>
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
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => remove(i)}
                      disabled={fields.length === 1 || p?.locked}
                      aria-label={`${n}行目を削除`}
                      title={p?.locked ? "引当・生産・出荷が始まっている明細は削除できません" : undefined}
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
