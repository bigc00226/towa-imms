"use client";

import { useEffect, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { NumberField, SelectField, TextareaField, TextField } from "@/components/forms/form-fields";
import { applyRunResult, countErrors, FormActions, FormSection, notifyInvalid, useUnsavedChangesWarning } from "@/components/forms/form-layout";
import { taxAmount } from "@/lib/calculations/money";
import { formatYen } from "@/lib/formatting";
import { BANK_ACCOUNT_MAX, companySettingsSchema, type CompanySettings, type CompanySettingsInput } from "@/lib/validation/settings";
import { updateSettings } from "@/services/settings";
import { useDb, useRun } from "@/stores/db-store";
import type { Settings } from "@/types/database";

const ROUNDING_OPTIONS = [
  { value: "floor", label: "切り捨て" },
  { value: "round", label: "四捨五入" },
  { value: "ceil", label: "切り上げ" },
];

const MONTH_OPTIONS = Array.from({ length: 12 }, (_, i) => ({ value: String(i + 1), label: `${i + 1}月` }));

function toInput(s: Settings): CompanySettingsInput {
  return {
    company: {
      name: s.company.name,
      nameEn: s.company.nameEn,
      postalCode: s.company.postalCode,
      address: s.company.address,
      phone: s.company.phone,
      fax: s.company.fax,
      representative: s.company.representative,
      invoiceRegistrationNo: s.company.invoiceRegistrationNo,
      bankAccounts: s.company.bankAccounts.join("\n"),
    },
    taxRate: s.taxRate,
    taxRounding: s.taxRounding,
    fiscalYearStartMonth: s.fiscalYearStartMonth,
  };
}

/** 自社情報（帳票の発行元）と、税・期首月の設定 */
export function CompanySettingsForm({ onDirtyChange }: { onDirtyChange?: (dirty: boolean) => void }) {
  const run = useRun();
  const settings = useDb((db) => db.settings);
  const [submitting, setSubmitting] = useState(false);
  const form = useForm<CompanySettingsInput, unknown, CompanySettings>({
    resolver: zodResolver(companySettingsSchema),
    defaultValues: toInput(settings),
    mode: "onTouched",
  });
  const control = form.control;
  const dirty = form.formState.isDirty;
  useUnsavedChangesWarning(dirty);
  useEffect(() => onDirtyChange?.(dirty), [dirty, onDirtyChange]);

  const [rate, rounding] = useWatch({ control, name: ["taxRate", "taxRounding"] });
  const example = typeof rate === "number" && rate >= 0 && rate <= 100 ? taxAmount(12345, rate, rounding) : null;

  const submit = form.handleSubmit(
    (values) => {
      setSubmitting(true);
      try {
        const result = run(updateSettings, values);
        if (!applyRunResult(form, result)) return;
        if (result.value === 0) toast.info("変更された項目はありません");
        else toast.success(`自社情報・税の設定を更新しました（${result.value}項目）`);
        // 保存した値（整えた値）を、次に比べる基準にする
        form.reset({ ...values, company: { ...values.company, bankAccounts: values.company.bankAccounts.join("\n") } });
      } finally {
        setSubmitting(false);
      }
    },
    (errors) => notifyInvalid(countErrors(errors)),
  );

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <FormSection title="自社情報" description="見積書・注文書・納品書・請求書の発行元として印字します">
        <TextField control={control} name="company.name" label="会社名" required className="lg:col-span-2" />
        <TextField control={control} name="company.representative" label="代表者" placeholder="代表取締役 〇〇 〇〇" />
        <TextField control={control} name="company.nameEn" label="英文社名" className="lg:col-span-2" />
        <TextField control={control} name="company.postalCode" label="郵便番号" placeholder="577-0066" inputMode="numeric" inputClassName="num" />
        <TextField control={control} name="company.address" label="住所" required className="lg:col-span-2" />
        <div className="hidden lg:block" aria-hidden />
        <TextField control={control} name="company.phone" label="電話番号" type="tel" inputClassName="num" />
        <TextField control={control} name="company.fax" label="FAX番号" type="tel" inputClassName="num" />
        <TextField
          control={control}
          name="company.invoiceRegistrationNo"
          label="登録番号"
          placeholder="T1234567890123"
          inputClassName="num uppercase"
          maxLength={14}
          description="適格請求書発行事業者の登録番号。請求書に印字します"
        />
        <TextareaField
          control={control}
          name="company.bankAccounts"
          label="振込先"
          rows={3}
          className="sm:col-span-full"
          placeholder="〇〇銀行 〇〇支店 普通 1234567 カ）〇〇"
          description={`1行に1口座、${BANK_ACCOUNT_MAX}口座まで。請求書に印字します`}
        />
      </FormSection>

      <FormSection title="税・会計" description="税率と端数処理は、これから作る伝票に使います（登録済みの伝票は作ったときの税率のままです）">
        <NumberField control={control} name="taxRate" label="消費税率" required suffix="%" maxDecimals={1} />
        <SelectField
          control={control}
          name="taxRounding"
          label="消費税の端数処理"
          required
          options={ROUNDING_OPTIONS}
          description={example !== null ? `例：税抜 ${formatYen(12345)} の消費税は ${formatYen(example)}` : "1円未満の端数の扱い"}
        />
        <SelectField control={control} name="fiscalYearStartMonth" label="期首月" required numeric options={MONTH_OPTIONS} description="売上レポート・ダッシュボードの「今期」の始まりの月" />
      </FormSection>

      <FormActions dirty={dirty} submitting={submitting} onCancel={() => form.reset(toInput(settings))} submitLabel="保存する" />
    </form>
  );
}
