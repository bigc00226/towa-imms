"use client";

import { useRouter } from "next/navigation";
import { useWatch } from "react-hook-form";
import { NumberField, SelectField, SwitchField, TextareaField, TextField } from "@/components/forms/form-fields";
import { FormActions, FormSection } from "@/components/forms/form-layout";
import { nextMasterCode } from "@/lib/numbering/master-code";
import { supplierSchema, type SupplierInput } from "@/lib/validation/masters";
import { useDbStore } from "@/stores/db-store";
import type { Supplier } from "@/types/masters";
import { MASTER_META } from "../master-config";
import { paymentTermHint, paymentTermOptions } from "../options";
import { useMasterForm } from "../use-master-form";

const META = MASTER_META.suppliers;

function toInput(s: Supplier): SupplierInput {
  return {
    code: s.code,
    name: s.name,
    kana: s.kana,
    shortName: s.shortName,
    postalCode: s.postalCode,
    address: s.address,
    phone: s.phone,
    fax: s.fax,
    contactName: s.contactName,
    email: s.email,
    tradeTerms: s.tradeTerms,
    paymentTermId: s.paymentTermId,
    leadTimeDays: s.leadTimeDays,
    note: s.note,
    active: s.active,
  };
}

function emptyInput(): SupplierInput {
  const db = useDbStore.getState().db;
  return {
    code: nextMasterCode(
      db.suppliers.map((s) => s.code),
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
    email: "",
    tradeTerms: "",
    paymentTermId: db.paymentTerms.find((t) => t.active)?.id ?? "",
    leadTimeDays: 7,
    note: "",
    active: true,
  };
}

export function SupplierForm({ supplier }: { supplier?: Supplier }) {
  const router = useRouter();
  const db = useDbStore((s) => s.db);
  const { form, submit, submitting, dirty } = useMasterForm({
    collection: "suppliers",
    schema: supplierSchema,
    defaultValues: supplier ? toInput(supplier) : emptyInput(),
    id: supplier?.id,
    nameOf: (v) => v.name,
    onSaved: (id) => router.push(`${META.href}/${id}`),
  });
  const control = form.control;
  const termId = useWatch({ control, name: "paymentTermId" });

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <FormSection title="基本情報">
        <TextField control={control} name="code" label="仕入先コード" required inputClassName="num uppercase" description="半角英数字。重複はできません" maxLength={20} />
        <TextField control={control} name="name" label="会社名" required className="lg:col-span-2" placeholder="例：〇〇鋼材株式会社" />
        <TextField control={control} name="kana" label="フリガナ" required description="ひらがなで入力してもカタカナになります" />
        <TextField control={control} name="shortName" label="略称" description="発注書や一覧で短く表示するときの名前" />
        <SwitchField control={control} name="active" label="状態" description="無効にすると、新しい発注で選べなくなります" />
      </FormSection>

      <FormSection title="連絡先">
        <TextField control={control} name="postalCode" label="郵便番号" placeholder="577-0066" inputMode="numeric" inputClassName="num" />
        <TextField control={control} name="address" label="所在地" className="lg:col-span-2" />
        <TextField control={control} name="phone" label="電話番号" type="tel" placeholder="06-1234-5678" inputClassName="num" />
        <TextField control={control} name="fax" label="FAX番号" type="tel" inputClassName="num" />
        <TextField control={control} name="email" label="メールアドレス" type="email" />
        <TextField control={control} name="contactName" label="先方担当者" />
      </FormSection>

      <FormSection title="取引条件">
        <SelectField
          control={control}
          name="paymentTermId"
          label="支払条件"
          required
          options={paymentTermOptions(db, supplier?.paymentTermId)}
          description={paymentTermHint(db, termId) ?? "仕入代金の支払条件"}
        />
        <NumberField control={control} name="leadTimeDays" label="標準リードタイム" required suffix="日" maxDecimals={0} description="発注から入荷までの日数。発注の納入予定日の初期値に使います" />
        <TextareaField control={control} name="tradeTerms" label="取引条件" className="sm:col-span-full" rows={2} placeholder="例：最低発注 50kg、運賃 10万円以上は無料" />
        <TextareaField control={control} name="note" label="備考" className="sm:col-span-full" />
      </FormSection>

      <FormActions dirty={dirty} submitting={submitting} cancelHref={supplier ? `${META.href}/${supplier.id}` : META.href} submitLabel={supplier ? "更新する" : "登録する"} />
    </form>
  );
}
