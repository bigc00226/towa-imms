"use client";

import { useRouter } from "next/navigation";
import { useWatch } from "react-hook-form";
import { ComboboxField, NumberField, SelectField, SwitchField, TextareaField, TextField } from "@/components/forms/form-fields";
import { FormActions, FormSection } from "@/components/forms/form-layout";
import { nextMasterCode } from "@/lib/numbering/master-code";
import { customerSchema, type CustomerInput } from "@/lib/validation/masters";
import { useDbStore } from "@/stores/db-store";
import type { Customer } from "@/types/masters";
import { MASTER_META } from "../master-config";
import { employeeOptions, paymentTermHint, paymentTermOptions } from "../options";
import { useMasterForm } from "../use-master-form";

const META = MASTER_META.customers;

function toInput(c: Customer): CustomerInput {
  return {
    code: c.code,
    name: c.name,
    kana: c.kana,
    shortName: c.shortName,
    postalCode: c.postalCode,
    address: c.address,
    phone: c.phone,
    fax: c.fax,
    contactName: c.contactName,
    contactDept: c.contactDept,
    email: c.email,
    paymentTermId: c.paymentTermId,
    salesRepId: c.salesRepId,
    creditLimit: c.creditLimit,
    note: c.note,
    active: c.active,
  };
}

function emptyInput(): CustomerInput {
  const db = useDbStore.getState().db;
  const me = db.employees.find((e) => e.id === db.settings.currentUserId);
  const salesDept = db.departments.find((d) => d.name.includes("営業"));
  return {
    code: nextMasterCode(
      db.customers.map((c) => c.code),
      META.codeFallback!,
    ),
    name: "",
    kana: "",
    shortName: "",
    postalCode: "",
    address: "",
    phone: "",
    fax: "",
    contactName: "",
    contactDept: "",
    email: "",
    paymentTermId: db.paymentTerms.find((t) => t.active)?.id ?? "",
    // 営業部の人が登録するときは、自分を担当営業にしておく
    salesRepId: me && me.departmentId === salesDept?.id ? me.id : null,
    creditLimit: null,
    note: "",
    active: true,
  };
}

export function CustomerForm({ customer }: { customer?: Customer }) {
  const router = useRouter();
  const db = useDbStore((s) => s.db);
  const { form, submit, submitting, dirty } = useMasterForm({
    collection: "customers",
    schema: customerSchema,
    defaultValues: customer ? toInput(customer) : emptyInput(),
    id: customer?.id,
    nameOf: (v) => v.name,
    onSaved: (id) => router.push(`${META.href}/${id}`),
  });
  const control = form.control;
  const termId = useWatch({ control, name: "paymentTermId" });

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <FormSection title="基本情報">
        <TextField control={control} name="code" label="顧客コード" required inputClassName="num uppercase" description="半角英数字。重複はできません" maxLength={20} />
        <TextField control={control} name="name" label="会社名" required className="lg:col-span-2" placeholder="例：〇〇工業株式会社" />
        <TextField control={control} name="kana" label="フリガナ" required description="ひらがなで入力してもカタカナになります" />
        <TextField control={control} name="shortName" label="略称" description="一覧や帳票で短く表示するときの名前" />
        <SwitchField control={control} name="active" label="状態" description="無効にすると、新しい見積・受注で選べなくなります" />
      </FormSection>

      <FormSection title="連絡先">
        <TextField control={control} name="postalCode" label="郵便番号" placeholder="577-0066" inputMode="numeric" inputClassName="num" />
        <TextField control={control} name="address" label="住所" className="lg:col-span-2" />
        <TextField control={control} name="phone" label="電話番号" type="tel" placeholder="06-1234-5678" inputClassName="num" />
        <TextField control={control} name="fax" label="FAX番号" type="tel" inputClassName="num" />
        <TextField control={control} name="email" label="メールアドレス" type="email" />
        <TextField control={control} name="contactName" label="先方担当者" />
        <TextField control={control} name="contactDept" label="担当部署" />
      </FormSection>

      <FormSection title="取引条件">
        <SelectField
          control={control}
          name="paymentTermId"
          label="支払条件"
          required
          options={paymentTermOptions(db, customer?.paymentTermId)}
          description={paymentTermHint(db, termId) ?? "請求書の支払期限の計算に使います"}
        />
        <ComboboxField control={control} name="salesRepId" label="担当営業" options={employeeOptions(db, customer?.salesRepId)} placeholder="（指定なし）" clearable />
        <NumberField control={control} name="creditLimit" label="与信限度額" required suffix="円" maxDecimals={0} description="売掛金と受注残の合計がこの額を超えると、受注時に警告します" />
        <TextareaField control={control} name="note" label="備考" className="sm:col-span-full" />
      </FormSection>

      <FormActions dirty={dirty} submitting={submitting} cancelHref={customer ? `${META.href}/${customer.id}` : META.href} submitLabel={customer ? "更新する" : "登録する"} />
    </form>
  );
}
