"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useWatch } from "react-hook-form";
import { toast } from "sonner";
import { useConfirm } from "@/components/common/confirm-dialog";
import { FormDialog } from "@/components/forms/form-dialog";
import { ComboboxField, DateField, TextareaField, TextField } from "@/components/forms/form-fields";
import { applyRunResult } from "@/components/forms/form-layout";
import { useDocumentForm } from "@/components/forms/use-document-form";
import { employeeOptions, nameById } from "@/components/masters/options";
import { Button } from "@/components/ui/button";
import { calcDocumentTotals } from "@/lib/calculations/documents";
import { lineAmount } from "@/lib/calculations/money";
import { addBusinessDays, parseDate, toISODate } from "@/lib/dates";
import { formatQty, formatYen } from "@/lib/formatting";
import { convertQuotationSchema, type ConvertQuotationFormValues } from "@/lib/validation/sales";
import { convertQuotationToOrder } from "@/services/sales";
import { useDbStore, useRun, useToday } from "@/stores/db-store";
import type { Quotation } from "@/types/transactions";
import { CreditSummary, creditConfirmOptions, useCreditCheck } from "../sales-parts";

/** 見積を受注に変換するダイアログ（明細・単価は見積のまま、受注日・納期などを入れる） */
export function ConvertQuotationDialog({ quotation, onClose }: { quotation: Quotation; onClose: () => void }) {
  const router = useRouter();
  const run = useRun();
  const confirm = useConfirm();
  const today = useToday();
  const db = useDbStore((s) => s.db);
  const [defaults] = useState<ConvertQuotationFormValues>(() => {
    const current = useDbStore.getState().db;
    const holidays = new Set(current.settings.companyHolidays);
    return {
      quotationId: quotation.id,
      orderDate: today,
      customerPoNumber: "",
      productionManagerId: null,
      deliveryPlace: quotation.deliveryPlace,
      lines: quotation.lines.map((l) => {
        // 納期の初期値：今日から製品の標準製造日数（営業日）＋出荷準備2日
        const lead = current.products.find((p) => p.id === l.productId)?.leadTimeDays ?? 10;
        const due = toISODate(addBusinessDays(parseDate(today), lead + 2, holidays));
        return { quotationLineId: l.id, requestedDate: due, confirmedDate: due };
      }),
      note: "",
    };
  });
  const { form, dirty, submitting, handle } = useDocumentForm({ schema: convertQuotationSchema, defaultValues: defaults, warnUnsaved: false });
  const control = form.control;
  const lines = useWatch({ control, name: "lines" }) ?? [];
  const totals = calcDocumentTotals(quotation.lines, db.settings.taxRate, db.settings.taxRounding);
  const credit = useCreditCheck(quotation.customerId, totals.total);

  const copyFirstDates = () => {
    const first = form.getValues("lines.0");
    if (!first) return;
    lines.forEach((_, i) => {
      if (i === 0) return;
      form.setValue(`lines.${i}.requestedDate`, first.requestedDate, { shouldDirty: true });
      form.setValue(`lines.${i}.confirmedDate`, first.confirmedDate, { shouldDirty: true });
    });
  };

  const submit = handle(async (values) => {
    if (credit && credit.over > 0) {
      const ok = await confirm(creditConfirmOptions(credit));
      if (!ok) return false;
    }
    const result = run(convertQuotationToOrder, { ...values, creditOver: credit?.over || undefined });
    if (!applyRunResult(form, result)) return false;
    const number = useDbStore.getState().db.salesOrders.find((o) => o.id === result.value)?.number ?? "";
    toast.success(`見積 ${quotation.number} を受注 ${number} に変換しました`);
    router.push(`/orders/${result.value}`);
    return true;
  });

  return (
    <FormDialog
      open
      onClose={onClose}
      title="受注に変換"
      description={`見積 ${quotation.number} の明細と単価を引き継いで受注を登録します。見積は「受注」になります。`}
      dirty={dirty}
      submitting={submitting}
      onSubmit={submit}
      submitLabel="受注を登録する"
      size="xl"
    >
      <DateField control={control} name="orderDate" label="受注日" required />
      <TextField control={control} name="customerPoNumber" label="客先注文番号" placeholder="例：PO-2612-0123" maxLength={40} description="お客様の注文書の番号（納品書・請求書に載せます）" />
      <ComboboxField control={control} name="productionManagerId" label="生産担当" options={employeeOptions(db)} clearable placeholder="選んでください" />
      <TextField control={control} name="deliveryPlace" label="納入先" placeholder="例：本社工場 受入口" maxLength={100} />

      <div className="sm:col-span-2">
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <p className="text-[13px] font-medium">明細と納期</p>
          {lines.length > 1 && (
            <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" onClick={copyFirstDates}>
              1行目の納期をすべての行に入れる
            </Button>
          )}
        </div>
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="bg-muted/60 text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-1.5 text-left font-medium">品名</th>
                <th className="px-3 py-1.5 text-right font-medium">数量</th>
                <th className="px-3 py-1.5 text-right font-medium">金額（税抜）</th>
                <th className="w-40 px-3 py-1.5 text-left font-medium">希望納期</th>
                <th className="w-40 px-3 py-1.5 text-left font-medium">確定納期</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {quotation.lines.map((l, i) => {
                const product = db.products.find((p) => p.id === l.productId);
                return (
                  <tr key={l.id} className="align-top">
                    <td className="px-3 py-2">
                      <p className="line-clamp-1">{l.itemName}</p>
                      <p className="num text-xs text-muted-foreground">{product?.code}</p>
                    </td>
                    <td className="num px-3 py-2 text-right">{formatQty(l.quantity, nameById(db.units, product?.unitId))}</td>
                    <td className="num px-3 py-2 text-right">{formatYen(lineAmount(l.quantity, l.unitPrice))}</td>
                    <td className="px-3 py-1.5">
                      <DateField control={control} name={`lines.${i}.requestedDate`} label={`希望納期（${i + 1}行目）`} hideLabel />
                    </td>
                    <td className="px-3 py-1.5">
                      <DateField control={control} name={`lines.${i}.confirmedDate`} label={`確定納期（${i + 1}行目）`} hideLabel />
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot className="border-t bg-muted/30 text-sm">
              <tr>
                <td className="px-3 py-1.5 text-xs text-muted-foreground" colSpan={2}>
                  合計（税込 {formatYen(totals.total)}）
                </td>
                <td className="num px-3 py-1.5 text-right font-medium">{formatYen(totals.subtotal)}</td>
                <td colSpan={2} />
              </tr>
            </tfoot>
          </table>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">納期の初期値は、製品の標準製造日数から求めた日付です。お客様と合意した日付に直してください。</p>
      </div>

      <TextareaField control={control} name="note" label="備考" rows={2} className={credit ? undefined : "sm:col-span-2"} />
      {credit && <CreditSummary check={credit} />}
    </FormDialog>
  );
}
