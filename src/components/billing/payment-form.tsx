"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ListChecks, Eraser } from "lucide-react";
import { useFieldArray, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { Callout } from "@/components/common/callout";
import { ComboboxField, DateField, NumberField, SelectField, TextField, TextareaField } from "@/components/forms/form-fields";
import type { ComboboxOption } from "@/components/forms/combobox";
import { applyRunResult, FormActions, FormSection } from "@/components/forms/form-layout";
import { useDocumentForm } from "@/components/forms/use-document-form";
import { num } from "@/components/sales/sales-parts";
import { Button } from "@/components/ui/button";
import { formatDate, formatYen } from "@/lib/formatting";
import { cn } from "@/lib/utils";
import { paymentSchema, type PaymentFormValues } from "@/lib/validation/billing";
import { openInvoicesOf } from "@/selectors/billing-views";
import { registerPayment, updatePayment } from "@/services/billing";
import { useDbStore, useRun, useToday } from "@/stores/db-store";
import type { ID, ISODate } from "@/types/common";
import type { Database } from "@/types/database";
import { PAYMENT_METHODS, type PaymentMethodKind } from "@/types/masters";
import type { Payment } from "@/types/transactions";

/** 入金方法ごとの入金口座の初期値 */
function defaultAccount(db: Database, method: string | null | undefined): string {
  if (method === "銀行振込") return db.settings.company.bankAccounts[0] ?? "";
  if (method === "手形") return "受取手形";
  if (method === "電子記録債権") return "電子記録債権（でんさい）";
  return "";
}

function methodOf(db: Database, customerId: ID): PaymentMethodKind {
  const customer = db.customers.find((c) => c.id === customerId);
  return db.paymentTerms.find((t) => t.id === customer?.paymentTermId)?.method ?? "銀行振込";
}

function allocationRows(db: Database, customerId: ID, today: ISODate, payment?: Payment, preset?: { invoiceId: ID; amount: number }) {
  if (!customerId) return [];
  return openInvoicesOf(db, customerId, today, payment).map((o) => ({
    invoiceId: o.invoice.id,
    amount: preset?.invoiceId === o.invoice.id ? preset.amount : (payment?.allocations.find((a) => a.invoiceId === o.invoice.id)?.amount ?? null),
  }));
}

export function PaymentForm({ payment, presetCustomerId, presetInvoiceId }: { payment?: Payment; presetCustomerId?: string | null; presetInvoiceId?: string | null }) {
  const run = useRun();
  const router = useRouter();
  const today = useToday();
  const db = useDbStore((s) => s.db);
  const editing = Boolean(payment);

  const [defaults] = useState<PaymentFormValues>(() => {
    const current = useDbStore.getState().db;
    if (payment) {
      return {
        customerId: payment.customerId,
        date: payment.date,
        amount: payment.amount,
        fee: payment.fee,
        method: payment.method,
        bankAccount: payment.bankAccount,
        allocations: allocationRows(current, payment.customerId, today, payment),
        note: payment.note,
      };
    }
    const invoice = presetInvoiceId ? current.invoices.find((i) => i.id === presetInvoiceId && i.state === "issued") : undefined;
    const customerId = invoice?.customerId ?? (presetCustomerId && current.customers.some((c) => c.id === presetCustomerId) ? presetCustomerId : "");
    const open = invoice ? openInvoicesOf(current, invoice.customerId, today).find((o) => o.invoice.id === invoice.id) : undefined;
    const method = customerId ? methodOf(current, customerId) : "銀行振込";
    return {
      customerId,
      date: today,
      amount: open ? open.balance : null,
      fee: 0,
      method,
      bankAccount: defaultAccount(current, method),
      allocations: allocationRows(current, customerId, today, undefined, open ? { invoiceId: open.invoice.id, amount: open.balance } : undefined),
      note: "",
    };
  });
  const { form, dirty, submitting, handle } = useDocumentForm({ schema: paymentSchema, defaultValues: defaults });
  const { fields, replace } = useFieldArray({ control: form.control, name: "allocations" });
  const customerId = useWatch({ control: form.control, name: "customerId" });
  const amount = useWatch({ control: form.control, name: "amount" });
  const fee = useWatch({ control: form.control, name: "fee" });
  const allocations = useWatch({ control: form.control, name: "allocations" });

  const open = useMemo(() => (customerId ? openInvoicesOf(db, customerId, today, payment) : []), [db, customerId, today, payment]);
  const openById = new Map(open.map((o) => [o.invoice.id, o]));
  const capacity = num(amount) + num(fee);
  const allocated = (allocations ?? []).reduce((s, a) => s + num(a?.amount), 0);
  const unallocated = capacity - allocated;
  const openTotal = open.reduce((s, o) => s + o.balance, 0);
  const errors = form.formState.errors.allocations as { message?: string; root?: { message?: string } } | undefined;
  const allocationsError = errors?.message ?? errors?.root?.message;

  const customerOptions = useMemo((): ComboboxOption[] => {
    const openCount = new Map<ID, number>();
    for (const i of db.invoices) if (i.state === "issued") openCount.set(i.customerId, (openCount.get(i.customerId) ?? 0) + 1);
    return db.customers
      .filter((c) => c.active || c.id === payment?.customerId || openCount.has(c.id))
      .map((c) => ({ value: c.id, label: c.name, description: c.code }));
  }, [db, payment?.customerId]);

  /** 支払期限の古い請求から、入金額＋手数料の範囲で消し込む */
  const autoFill = () => {
    let remaining = capacity;
    replace(
      fields.map((f) => {
        const balance = openById.get(f.invoiceId)?.balance ?? 0;
        const take = Math.max(0, Math.min(balance, remaining));
        remaining -= take;
        return { invoiceId: f.invoiceId, amount: take > 0 ? take : null };
      }),
    );
    form.clearErrors("allocations");
  };

  const submit = handle((values) => {
    if (payment) {
      const result = run(updatePayment, { ...values, id: payment.id });
      if (!applyRunResult(form, result)) return false;
      toast.success(`入金 ${payment.number} を変更しました`);
      router.push(`/payments/${payment.id}`);
      return true;
    }
    const result = run(registerPayment, values);
    if (!applyRunResult(form, result)) return false;
    const number = useDbStore.getState().db.payments.find((p) => p.id === result.value)?.number ?? "";
    toast.success(`入金 ${number} を登録しました（消込 ${formatYen(allocated)}${unallocated > 0 ? `・未消込 ${formatYen(unallocated)}` : ""}）`);
    router.push(`/payments/${result.value}`);
    return true;
  });

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <FormSection title="入金の内容">
        <ComboboxField
          control={form.control}
          name="customerId"
          label="顧客"
          required
          options={customerOptions}
          placeholder="顧客名・コードで探す"
          className="lg:col-span-2"
          onValueChange={(value) => {
            const current = useDbStore.getState().db;
            replace(allocationRows(current, value ?? "", today, payment?.customerId === value ? payment : undefined));
            if (value) {
              const method = methodOf(current, value);
              form.setValue("method", method, { shouldDirty: true });
              form.setValue("bankAccount", defaultAccount(current, method), { shouldDirty: true });
            }
          }}
        />
        <DateField control={form.control} name="date" label="入金日" required max={today} />
        <NumberField control={form.control} name="amount" label="入金額" required prefix="¥" maxDecimals={0} description="実際に振り込まれた額" />
        <NumberField control={form.control} name="fee" label="振込手数料" prefix="¥" maxDecimals={0} description="先方が差し引いた額（当社負担として消込に含める）" />
        <SelectField
          control={form.control}
          name="method"
          label="入金方法"
          required
          options={PAYMENT_METHODS.map((m) => ({ value: m, label: m }))}
          onValueChange={(value) => form.setValue("bankAccount", defaultAccount(useDbStore.getState().db, value), { shouldDirty: true })}
        />
        <TextField control={form.control} name="bankAccount" label="入金口座" maxLength={100} placeholder="例：みなと銀行 本店 普通 1234567" className="lg:col-span-2" />
        <TextareaField control={form.control} name="note" label="備考" rows={2} className="lg:col-span-3" />
      </FormSection>

      <section className="rounded-lg border bg-card" aria-label="請求への消込">
        <header className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5">
          <div>
            <h2 className="text-sm font-semibold">請求への消込</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">入金額＋振込手数料（{formatYen(capacity)}）まで、残高のある請求に消し込めます。消し込まない請求は空欄にします。</p>
          </div>
          {fields.length > 0 && (
            <div className="flex gap-2">
              <Button type="button" size="xs" variant="outline" onClick={autoFill} disabled={capacity <= 0}>
                <ListChecks className="size-3.5" />
                期限の古い順に消し込む
              </Button>
              <Button type="button" size="xs" variant="outline" onClick={() => replace(fields.map((f) => ({ invoiceId: f.invoiceId, amount: null })))}>
                <Eraser className="size-3.5" />
                消込をクリア
              </Button>
            </div>
          )}
        </header>
        {!customerId ? (
          <p className="px-4 py-8 text-center text-sm text-muted-foreground">顧客を選ぶと、残高のある請求が出ます。</p>
        ) : fields.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-muted-foreground">この顧客に残高のある請求はありません。入金は未消込として登録され、後から請求に消し込めます。</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-sm">
              <thead className="bg-muted/60 text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">請求番号</th>
                  <th className="px-3 py-2 text-left font-medium">請求日</th>
                  <th className="px-3 py-2 text-left font-medium">支払期限</th>
                  <th className="px-3 py-2 text-right font-medium">請求額</th>
                  <th className="px-3 py-2 text-right font-medium">ほかの入金</th>
                  <th className="px-3 py-2 text-right font-medium">残高</th>
                  <th className="w-44 px-3 py-2 text-right font-medium">消込額</th>
                  <th className="px-3 py-2 text-right font-medium">消込後の残高</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {fields.map((field, i) => {
                  const o = openById.get(field.invoiceId);
                  if (!o) return null;
                  const value = num(allocations?.[i]?.amount);
                  const after = o.balance - value;
                  return (
                    <tr key={field.id}>
                      <td className="num px-3 py-1.5">
                        <Link href={`/invoices/${o.invoice.id}`} className="hover:text-primary hover:underline" target="_blank">
                          {o.invoice.number}
                        </Link>
                      </td>
                      <td className="num px-3 py-1.5">{formatDate(o.invoice.issueDate)}</td>
                      <td className={cn("num px-3 py-1.5", o.overdue && "font-medium text-red-700")}>{formatDate(o.invoice.dueDate)}</td>
                      <td className="num px-3 py-1.5 text-right">{formatYen(o.invoice.total)}</td>
                      <td className="num px-3 py-1.5 text-right text-muted-foreground">{formatYen(o.paidByOthers)}</td>
                      <td className="num px-3 py-1.5 text-right">{formatYen(o.balance)}</td>
                      <td className="px-3 py-1.5">
                        <NumberField control={form.control} name={`allocations.${i}.amount`} label={`${o.invoice.number}の消込額`} hideLabel prefix="¥" maxDecimals={0} placeholder="0" />
                      </td>
                      <td className={cn("num px-3 py-1.5 text-right", after < 0 ? "font-medium text-red-700" : after === 0 ? "text-emerald-700" : "")}>{formatYen(after)}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot className="border-t bg-muted/30 text-sm">
                <tr>
                  <td colSpan={5} className="px-3 py-1.5 text-right text-xs text-muted-foreground">
                    残高の合計
                  </td>
                  <td className="num px-3 py-1.5 text-right">{formatYen(openTotal)}</td>
                  <td className="num px-3 py-1.5 text-right font-semibold">{formatYen(allocated)}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
        <div className="flex flex-wrap justify-end gap-x-6 gap-y-1 border-t px-4 py-2.5 text-sm">
          <span className="text-muted-foreground">
            消し込める額 <span className="num font-medium text-foreground">{formatYen(capacity)}</span>
          </span>
          <span className="text-muted-foreground">
            消込の合計 <span className="num font-medium text-foreground">{formatYen(allocated)}</span>
          </span>
          <span className="text-muted-foreground">
            未消込 <span className={cn("num font-semibold", unallocated < 0 ? "text-red-700" : unallocated > 0 ? "text-amber-700" : "text-foreground")}>{formatYen(unallocated)}</span>
          </span>
        </div>
        {allocationsError && (
          <p role="alert" className="border-t px-4 py-2 text-xs text-destructive">
            {allocationsError}
          </p>
        )}
      </section>

      {unallocated < 0 ? (
        <Callout tone="danger" title={`消込額が ${formatYen(-unallocated)} 多すぎます`}>
          消込の合計は、入金額と振込手数料の合計（{formatYen(capacity)}）までです。
        </Callout>
      ) : unallocated > 0 && capacity > 0 ? (
        <Callout tone="info" title={`未消込の ${formatYen(unallocated)} が残ります`}>
          {capacity > openTotal ? `請求残高の合計（${formatYen(openTotal)}）より多い入金です。` : ""}未消込の額は入金の詳細から、後で請求に消し込めます。
        </Callout>
      ) : null}

      <FormActions dirty={dirty} submitting={submitting} cancelHref={payment ? `/payments/${payment.id}` : "/payments"} submitLabel={editing ? "変更を保存する" : "入金を登録する"} />
    </form>
  );
}
