"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { FileCheck2 } from "lucide-react";
import { useWatch } from "react-hook-form";
import { toast } from "sonner";
import { Callout } from "@/components/common/callout";
import { useConfirm } from "@/components/common/confirm-dialog";
import { EmptyState } from "@/components/common/empty-state";
import { DateField, ComboboxField, TextareaField } from "@/components/forms/form-fields";
import { applyRunResult, FormActions, FormSection } from "@/components/forms/form-layout";
import { useDocumentForm } from "@/components/forms/use-document-form";
import type { ComboboxOption } from "@/components/forms/combobox";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useUrlFilters } from "@/hooks/use-url-filters";
import { taxAmount } from "@/lib/calculations/money";
import { describePaymentTerm, dueDateFor, latestClosingDate } from "@/lib/calculations/payment-terms";
import { isValidISODate } from "@/lib/dates";
import { formatDate, formatYen } from "@/lib/formatting";
import { cn } from "@/lib/utils";
import { closeBillingSchema, invoiceSchema, type CloseBillingFormValues, type InvoiceFormValues } from "@/lib/validation/billing";
import { memoByDb } from "@/selectors/memo";
import { billingCandidates, unbilledSalesOf } from "@/selectors/billing-views";
import { closeBilling, createInvoice } from "@/services/billing";
import { useDb, useDbStore, useRun, useToday } from "@/stores/db-store";
import type { ID, ISODate } from "@/types/common";
import type { Database } from "@/types/database";
import { END_OF_MONTH } from "@/types/masters";

/** 顧客の支払条件にある締日（重複なし。末日を先に） */
/** 使っている締日（末日を先頭に、日の大きい順） */
const closingDaysInUse = memoByDb((db: Database): number[] => {
  const used = new Set(db.customers.filter((c) => c.active).map((c) => db.paymentTerms.find((t) => t.id === c.paymentTermId)?.closingDay));
  return [...used].filter((d): d is number => typeof d === "number").sort((a, b) => (a === END_OF_MONTH ? -1 : b === END_OF_MONTH ? 1 : b - a));
});

const NO_CANDIDATES: ReturnType<typeof billingCandidates> = [];

const closingLabel = (day: number) => (day === END_OF_MONTH ? "末日締め" : `${day}日締め`);

export function InvoiceCreateView() {
  const searchParams = useSearchParams();
  const presetCustomer = searchParams.get("customer");
  const { values, set } = useUrlFilters({ mode: presetCustomer ? "customer" : "closing" });
  return (
    <>
      <PageHeader title="請求書の作成" description="締日までの未請求の売上をまとめて請求書を作ります。消費税は請求書ごとに1回だけ計算し、支払期限は顧客の支払条件から決まります。" />
      <Tabs value={values.mode} onValueChange={(v) => set("mode", v)} className="gap-3">
        <TabsList>
          <TabsTrigger value="closing">締日でまとめて作成</TabsTrigger>
          <TabsTrigger value="customer">顧客を選んで作成</TabsTrigger>
        </TabsList>
        <TabsContent value="closing">
          <ClosingPanel />
        </TabsContent>
        <TabsContent value="customer">
          <CustomerPanel presetCustomerId={presetCustomer} />
        </TabsContent>
      </Tabs>
    </>
  );
}

/* ───────── 締日でまとめて作成（請求締め） ───────── */

function ClosingPanel() {
  const run = useRun();
  const router = useRouter();
  const confirm = useConfirm();
  const today = useToday();
  const closingDays = useDb((db) => closingDaysInUse(db));
  const [defaults] = useState<CloseBillingFormValues>(() => ({ closingDate: latestClosingDate(today, closingDays[0] ?? END_OF_MONTH), issueDate: today, customerIds: [] }));
  const { form, submitting, handle } = useDocumentForm({ schema: closeBillingSchema, defaultValues: defaults, warnUnsaved: false });
  const closingDate = useWatch({ control: form.control, name: "closingDate" });
  const validClosing = isValidISODate(closingDate) ? closingDate : "";
  const candidates = useDb((db) => (validClosing ? billingCandidates(db, validClosing) : NO_CANDIDATES));
  const [showAll, setShowAll] = useState(false);
  const [picked, setPicked] = useState<{ key: string; ids: ID[] } | null>(null);
  const defaultIds = useMemo(() => candidates.filter((c) => c.matches && !c.mixedTax).map((c) => c.customer.id), [candidates]);
  const selected = picked && picked.key === validClosing ? picked.ids : defaultIds;
  const shown = showAll ? candidates : candidates.filter((c) => c.matches);
  const hiddenCount = candidates.length - candidates.filter((c) => c.matches).length;
  const chosen = candidates.filter((c) => selected.includes(c.customer.id));
  const total = chosen.reduce((s, c) => s + c.total, 0);
  const selectable = shown.filter((c) => !c.mixedTax);
  const allChecked = selectable.length > 0 && selectable.every((c) => selected.includes(c.customer.id));
  const customerIdsError = form.formState.errors.customerIds?.message;

  const toggle = (id: ID, on: boolean) => {
    setPicked({ key: validClosing, ids: on ? [...selected, id] : selected.filter((x) => x !== id) });
    form.clearErrors("customerIds");
  };

  const submit = (e?: React.BaseSyntheticEvent) => {
    form.setValue("customerIds", selected);
    return handle(async (values) => {
      const ok = await confirm({
        title: `${chosen.length}社の請求書を作成しますか？`,
        description: `締日 ${formatDate(values.closingDate)}・請求日 ${formatDate(values.issueDate)}。請求額の合計は ${formatYen(total)}（税込）です。作成した請求書は、入金を消し込む前なら取り消せます。`,
        confirmLabel: "請求書を作成する",
      });
      if (!ok) return false;
      const result = run(closeBilling, values);
      if (!applyRunResult(form, result)) return false;
      const ids = result.value;
      if (ids.length === 0) {
        toast.info("請求する売上がありませんでした");
        return false;
      }
      toast.success(`請求書を ${ids.length}件 作成しました（${formatYen(total)}）`);
      router.push(ids.length === 1 ? `/invoices/${ids[0]}` : "/invoices");
      return true;
    })(e);
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <FormSection title="締日と請求日">
        <div>
          <DateField control={form.control} name="closingDate" label="締日" required max={today} />
          <div className="mt-1.5 flex flex-wrap gap-1" aria-label="直近の締日">
            {closingDays.map((day) => {
              const date = latestClosingDate(today, day);
              return (
                <button
                  key={day}
                  type="button"
                  onClick={() => form.setValue("closingDate", date, { shouldValidate: true })}
                  className={cn("rounded-full border bg-card px-2 py-0.5 text-[11px] text-muted-foreground hover:border-primary/40 hover:text-foreground", closingDate === date && "border-primary/50 bg-primary/5 text-foreground")}
                >
                  {closingLabel(day)}（{formatDate(date, "M/d")}）
                </button>
              );
            })}
          </div>
        </div>
        <DateField control={form.control} name="issueDate" label="請求日" required min={validClosing || undefined} description="請求書に載せる発行日" />
      </FormSection>

      <section className="rounded-lg border bg-card" aria-label="請求書を作る顧客">
        <header className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5">
          <div>
            <h2 className="text-sm font-semibold">請求書を作る顧客</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">締日が一致する顧客の、締日までの未請求の売上をまとめます。</p>
          </div>
          {hiddenCount > 0 && (
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <Checkbox checked={showAll} onCheckedChange={(v) => setShowAll(v === true)} />
              締日が違う顧客も表示（{hiddenCount}社）
            </label>
          )}
        </header>
        {shown.length === 0 ? (
          <EmptyState compact title={validClosing ? "この締日で請求する売上はありません" : "締日を入力してください"} description={validClosing ? "締日までの売上は、すべて請求書に載っています。" : undefined} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-sm">
              <thead className="bg-muted/60 text-xs text-muted-foreground">
                <tr>
                  <th className="w-10 px-3 py-2">
                    <Checkbox
                      aria-label="すべて選ぶ"
                      checked={allChecked}
                      onCheckedChange={(v) => setPicked({ key: validClosing, ids: v === true ? [...new Set([...selected, ...selectable.map((c) => c.customer.id)])] : selected.filter((id) => !selectable.some((c) => c.customer.id === id)) })}
                    />
                  </th>
                  <th className="px-3 py-2 text-left font-medium">顧客</th>
                  <th className="px-3 py-2 text-left font-medium">支払条件</th>
                  <th className="px-3 py-2 text-right font-medium">売上</th>
                  <th className="px-3 py-2 text-right font-medium">税抜</th>
                  <th className="px-3 py-2 text-right font-medium">消費税</th>
                  <th className="px-3 py-2 text-right font-medium">請求額（税込）</th>
                  <th className="px-3 py-2 text-left font-medium">支払期限</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {shown.map((c) => {
                  const checked = selected.includes(c.customer.id);
                  return (
                    <tr key={c.customer.id} className={cn(!c.matches && "bg-muted/20")}>
                      <td className="px-3 py-2">
                        <Checkbox aria-label={`${c.customer.name} の請求書を作る`} checked={checked} disabled={c.mixedTax} onCheckedChange={(v) => toggle(c.customer.id, v === true)} />
                      </td>
                      <td className="px-3 py-2">
                        <Link href={`/masters/customers/${c.customer.id}`} className="line-clamp-1 hover:text-primary hover:underline">
                          {c.customer.name}
                        </Link>
                        {c.mixedTax && <p className="text-[11px] text-red-700">税率の違う売上があるため、「顧客を選んで作成」で分けて作ってください</p>}
                        {!c.matches && <p className="text-[11px] text-muted-foreground">締日が違う顧客です</p>}
                      </td>
                      <td className="px-3 py-2 text-xs text-muted-foreground">{c.termLabel}</td>
                      <td className="num px-3 py-2 text-right">{c.sales.length}件</td>
                      <td className="num px-3 py-2 text-right">{formatYen(c.subtotal)}</td>
                      <td className="num px-3 py-2 text-right text-muted-foreground">{formatYen(c.tax)}</td>
                      <td className="num px-3 py-2 text-right font-medium">{formatYen(c.total)}</td>
                      <td className="num px-3 py-2">{formatDate(c.dueDate)}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot className="border-t bg-muted/30 text-sm">
                <tr>
                  <td colSpan={6} className="px-3 py-2 text-right text-xs text-muted-foreground">
                    選んだ {chosen.length}社 の合計
                  </td>
                  <td className="num px-3 py-2 text-right font-semibold">{formatYen(total)}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
        {customerIdsError && (
          <p role="alert" className="border-t px-4 py-2 text-xs text-destructive">
            {customerIdsError}
          </p>
        )}
      </section>

      <div className="flex flex-wrap items-center justify-end gap-x-4 gap-y-2">
        {chosen.length > 0 && (
          <p className="text-sm text-muted-foreground">
            請求額の合計 <span className="num font-semibold text-foreground">{formatYen(total)}</span>（税込）
          </p>
        )}
        <Button type="submit" disabled={submitting || shown.length === 0}>
          <FileCheck2 className="size-4" />
          選んだ顧客の請求書を作成（{chosen.length}件）
        </Button>
      </div>
    </form>
  );
}

/* ───────── 顧客を選んで作成 ───────── */

function customerClosing(db: Database, customerId: ID, today: ISODate): ISODate {
  const customer = db.customers.find((c) => c.id === customerId);
  const term = db.paymentTerms.find((t) => t.id === customer?.paymentTermId);
  return latestClosingDate(today, term?.closingDay ?? END_OF_MONTH);
}

function CustomerPanel({ presetCustomerId }: { presetCustomerId: string | null }) {
  const run = useRun();
  const router = useRouter();
  const today = useToday();
  const db = useDbStore((s) => s.db);
  const [defaults] = useState<InvoiceFormValues>(() => {
    const current = useDbStore.getState().db;
    const customer = presetCustomerId ? current.customers.find((c) => c.id === presetCustomerId) : undefined;
    const closingDate = customer ? customerClosing(current, customer.id, today) : today;
    return {
      customerId: customer?.id ?? "",
      closingDate,
      issueDate: today,
      saleIds: customer ? unbilledSalesOf(current, customer.id, closingDate).map((s) => s.id) : [],
      note: "",
    };
  });
  const { form, dirty, submitting, handle } = useDocumentForm({ schema: invoiceSchema, defaultValues: defaults });
  const customerId = useWatch({ control: form.control, name: "customerId" });
  const closingDate = useWatch({ control: form.control, name: "closingDate" });
  const saleIds = useWatch({ control: form.control, name: "saleIds" });
  const customer = db.customers.find((c) => c.id === customerId);
  const term = db.paymentTerms.find((t) => t.id === customer?.paymentTermId);
  const validClosing = isValidISODate(closingDate) ? closingDate : "";
  const sales = useMemo(() => (customerId && validClosing ? unbilledSalesOf(db, customerId, validClosing) : []), [db, customerId, validClosing]);
  const later = useMemo(() => (customerId && validClosing ? db.sales.filter((s) => s.customerId === customerId && !s.invoiceId && s.salesDate > validClosing).length : 0), [db, customerId, validClosing]);
  const chosen = sales.filter((s) => (saleIds ?? []).includes(s.id));
  const subtotal = chosen.reduce((s, x) => s + x.subtotal, 0);
  const rate = chosen[0]?.taxRate ?? db.settings.taxRate;
  const tax = taxAmount(subtotal, rate, db.settings.taxRounding);

  const customerOptions = useMemo((): ComboboxOption[] => {
    const unbilled = new Map<ID, number>();
    for (const s of db.sales) if (!s.invoiceId) unbilled.set(s.customerId, (unbilled.get(s.customerId) ?? 0) + 1);
    return db.customers
      .filter((c) => c.active || unbilled.has(c.id))
      .map((c) => ({ value: c.id, label: c.name, description: unbilled.has(c.id) ? `${c.code}・未請求 ${unbilled.get(c.id)}件` : c.code, group: unbilled.has(c.id) ? "未請求の売上がある顧客" : "その他の顧客" }))
      .sort((a, b) => (a.group === b.group ? 0 : a.group === "未請求の売上がある顧客" ? -1 : 1));
  }, [db]);

  const resetSales = (nextCustomer: ID, nextClosing: ISODate) => {
    const current = useDbStore.getState().db;
    form.setValue("saleIds", nextCustomer && isValidISODate(nextClosing) ? unbilledSalesOf(current, nextCustomer, nextClosing).map((s) => s.id) : [], { shouldDirty: true });
  };

  const submit = handle((values) => {
    const result = run(createInvoice, values);
    if (!applyRunResult(form, result)) return false;
    const number = useDbStore.getState().db.invoices.find((i) => i.id === result.value)?.number ?? "";
    toast.success(`請求書 ${number} を発行しました（${formatYen(subtotal + tax)}）`);
    router.push(`/invoices/${result.value}`);
    return true;
  });

  const toggleSale = (id: ID, on: boolean) => {
    const current = form.getValues("saleIds") ?? [];
    form.setValue("saleIds", on ? [...current, id] : current.filter((x) => x !== id), { shouldDirty: true, shouldValidate: form.formState.isSubmitted });
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <FormSection title="請求書の内容">
        <ComboboxField
          control={form.control}
          name="customerId"
          label="顧客"
          required
          options={customerOptions}
          placeholder="顧客名・コードで探す"
          className="lg:col-span-2"
          description={term ? describePaymentTerm(term) : undefined}
          onValueChange={(value) => {
            const current = useDbStore.getState().db;
            const nextClosing = value ? customerClosing(current, value, today) : form.getValues("closingDate");
            form.setValue("closingDate", nextClosing, { shouldDirty: true });
            resetSales(value ?? "", nextClosing);
          }}
        />
        <div className="hidden lg:block" />
        <DateField
          control={form.control}
          name="closingDate"
          label="締日"
          required
          max={today}
          description="この日までの売上が対象"
          onValueChange={(value) => resetSales(form.getValues("customerId"), value)}
        />
        <DateField control={form.control} name="issueDate" label="請求日" required min={validClosing || undefined} />
        <div className="text-sm">
          <p className="mb-1.5 font-medium">支払期限</p>
          <p className="num flex h-9 items-center rounded-md border bg-muted/40 px-3">{term && validClosing ? formatDate(dueDateFor(validClosing, term)) : "—"}</p>
          <p className="mt-1 text-xs text-muted-foreground">締日と支払条件から決まります</p>
        </div>
        <TextareaField control={form.control} name="note" label="備考" rows={2} className="lg:col-span-3" description="請求書の備考欄に載ります" />
      </FormSection>

      <section className="rounded-lg border bg-card" aria-label="請求する売上">
        <header className="border-b px-4 py-2.5">
          <h2 className="text-sm font-semibold">請求する売上</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">締日までの未請求の売上です。外した売上は未請求のまま残り、次の請求書に載せられます。</p>
        </header>
        {!customer ? (
          <p className="px-4 py-8 text-center text-sm text-muted-foreground">顧客を選ぶと、未請求の売上が出ます。</p>
        ) : sales.length === 0 ? (
          <EmptyState compact title="締日までの未請求の売上はありません" description={later > 0 ? `締日より後の未請求の売上が ${later}件 あります。締日を見直してください。` : "この顧客の売上は、すべて請求書に載っています。"} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="bg-muted/60 text-xs text-muted-foreground">
                <tr>
                  <th className="w-10 px-3 py-2">
                    <Checkbox
                      aria-label="すべての売上を選ぶ"
                      checked={chosen.length === sales.length}
                      onCheckedChange={(v) => form.setValue("saleIds", v === true ? sales.map((s) => s.id) : [], { shouldDirty: true })}
                    />
                  </th>
                  <th className="px-3 py-2 text-left font-medium">売上番号</th>
                  <th className="px-3 py-2 text-left font-medium">売上日</th>
                  <th className="px-3 py-2 text-left font-medium">品名</th>
                  <th className="px-3 py-2 text-right font-medium">税抜金額</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {sales.map((s) => (
                  <tr key={s.id}>
                    <td className="px-3 py-2">
                      <Checkbox aria-label={`${s.number} を請求する`} checked={(saleIds ?? []).includes(s.id)} onCheckedChange={(v) => toggleSale(s.id, v === true)} />
                    </td>
                    <td className="num px-3 py-2">
                      <Link href={`/sales/${s.id}`} className="hover:text-primary hover:underline">
                        {s.number}
                      </Link>
                    </td>
                    <td className="num px-3 py-2">{formatDate(s.salesDate)}</td>
                    <td className="px-3 py-2">
                      <span className="line-clamp-1 text-muted-foreground">{s.lines.map((l) => l.itemName).join("・")}</span>
                    </td>
                    <td className="num px-3 py-2 text-right">{formatYen(s.subtotal)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t bg-muted/30 text-sm">
                <tr>
                  <td colSpan={4} className="px-3 py-1.5 text-right text-xs text-muted-foreground">
                    小計（税抜・{chosen.length}件）
                  </td>
                  <td className="num px-3 py-1.5 text-right">{formatYen(subtotal)}</td>
                </tr>
                <tr>
                  <td colSpan={4} className="px-3 py-1.5 text-right text-xs text-muted-foreground">
                    消費税（{rate}%）
                  </td>
                  <td className="num px-3 py-1.5 text-right">{formatYen(tax)}</td>
                </tr>
                <tr>
                  <td colSpan={4} className="px-3 py-1.5 text-right text-xs text-muted-foreground">
                    請求額（税込）
                  </td>
                  <td className="num px-3 py-1.5 text-right font-semibold">{formatYen(subtotal + tax)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
        {form.formState.errors.saleIds?.message && (
          <p role="alert" className="border-t px-4 py-2 text-xs text-destructive">
            {form.formState.errors.saleIds.message}
          </p>
        )}
      </section>

      {later > 0 && sales.length > 0 && (
        <Callout tone="info" title={`締日より後の未請求の売上が ${later}件 あります`}>
          次の締日の請求書に載ります。
        </Callout>
      )}

      <FormActions
        dirty={dirty}
        submitting={submitting}
        cancelHref="/invoices"
        submitLabel="請求書を発行する"
      />
    </form>
  );
}
