"use client";

import { useRouter } from "next/navigation";
import { useWatch } from "react-hook-form";
import { ComboboxField, NumberField, SelectField, SwitchField, TextareaField, TextField } from "@/components/forms/form-fields";
import { FormActions, FormSection } from "@/components/forms/form-layout";
import { nextMasterCode } from "@/lib/numbering/master-code";
import { materialSchema, type MaterialInput } from "@/lib/validation/masters";
import { useDbStore } from "@/stores/db-store";
import type { Material } from "@/types/masters";
import { MASTER_META } from "../master-config";
import { locationOptions, nameById, supplierOptions, unitOptions } from "../options";
import { useMasterForm } from "../use-master-form";

const META = MASTER_META.materials;

function toInput(m: Material): MaterialInput {
  return {
    code: m.code,
    name: m.name,
    grade: m.grade,
    spec: m.spec,
    unitId: m.unitId,
    unitPrice: m.unitPrice,
    safetyStock: m.safetyStock,
    reorderPoint: m.reorderPoint,
    reorderQty: m.reorderQty,
    supplierId: m.supplierId,
    locationId: m.locationId,
    note: m.note,
    active: m.active,
  };
}

function emptyInput(): MaterialInput {
  const db = useDbStore.getState().db;
  return {
    code: nextMasterCode(
      db.materials.map((m) => m.code),
      META.codeFallback!,
    ),
    name: "",
    grade: "",
    spec: "",
    unitId: db.units.find((u) => u.active && u.code === "KG")?.id ?? "",
    unitPrice: null,
    safetyStock: null,
    reorderPoint: null,
    reorderQty: null,
    supplierId: "",
    locationId: db.locations.find((l) => l.active && l.kind === "material")?.id ?? "",
    note: "",
    active: true,
  };
}

export function MaterialForm({ material }: { material?: Material }) {
  const router = useRouter();
  const db = useDbStore((s) => s.db);
  const { form, submit, submitting, dirty } = useMasterForm({
    collection: "materials",
    schema: materialSchema,
    defaultValues: material ? toInput(material) : emptyInput(),
    id: material?.id,
    nameOf: (v) => v.name,
    onSaved: (id) => router.push(`${META.href}/${id}`),
  });
  const control = form.control;
  const unitId = useWatch({ control, name: "unitId" });
  const unit = nameById(db.units, unitId) || "";
  const allowDecimal = db.units.find((u) => u.id === unitId)?.allowDecimal ?? true;
  const digits = allowDecimal ? 3 : 0;

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <FormSection title="基本情報">
        <TextField control={control} name="code" label="材料コード" required inputClassName="num uppercase" maxLength={20} description="半角英数字。重複はできません" />
        <TextField control={control} name="name" label="材料名" required className="lg:col-span-2" placeholder="例：S45C 丸棒 φ30" />
        <TextField control={control} name="grade" label="材質" placeholder="例：S45C" />
        <TextField control={control} name="spec" label="規格" placeholder="例：φ30×4000" />
        <SelectField control={control} name="unitId" label="単位" required options={unitOptions(db, material?.unitId)} />
        <SwitchField control={control} name="active" label="状態" description="無効にすると、新しい発注や製品の材料構成で選べなくなります" />
      </FormSection>

      <FormSection title="調達">
        <ComboboxField control={control} name="supplierId" label="主仕入先" required options={supplierOptions(db, material?.supplierId)} placeholder="仕入先を選んでください" />
        <NumberField control={control} name="unitPrice" label="単価" required suffix={unit ? `円/${unit}` : "円"} maxDecimals={2} description="最終仕入単価。入荷のたびに見直してください" />
        <SelectField control={control} name="locationId" label="保管場所" required options={locationOptions(db, "material", material?.locationId)} description="入荷したときの標準の置き場所" />
      </FormSection>

      <FormSection title="在庫の基準" description="在庫が発注点以下になると発注を促し、安全在庫を下回ると在庫不足として通知します">
        <NumberField control={control} name="safetyStock" label="安全在庫" required suffix={unit} maxDecimals={digits} />
        <NumberField control={control} name="reorderPoint" label="発注点" required suffix={unit} maxDecimals={digits} description="安全在庫以上にしてください" />
        <NumberField control={control} name="reorderQty" label="標準発注量" required suffix={unit} maxDecimals={digits} description="発注するときの数量の初期値" />
        <TextareaField control={control} name="note" label="備考" className="sm:col-span-full" />
      </FormSection>

      <FormActions dirty={dirty} submitting={submitting} cancelHref={material ? `${META.href}/${material.id}` : META.href} submitLabel={material ? "更新する" : "登録する"} />
    </form>
  );
}
