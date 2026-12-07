"use client";

import { useMemo, useState } from "react";
import type { DataTableColumn } from "@/components/common/data-table";
import { ACTIVE_OPTIONS, ALL, FilterSelect, matchActive } from "@/components/common/filter-select";
import { SwitchField, TextField } from "@/components/forms/form-fields";
import { useUrlFilters } from "@/hooks/use-url-filters";
import { unitSchema, type UnitInput } from "@/lib/validation/masters";
import { useDb, useDbStore } from "@/stores/db-store";
import type { Unit } from "@/types/masters";
import { useMasterForm } from "../use-master-form";
import { countBy } from "./labels";
import { MasterFormDialog } from "./master-form-dialog";
import { SimpleMasterPage, type SimpleMasterFormProps } from "./simple-master-page";

export function UnitMasterPage() {
  const units = useDb((db) => db.units);
  const products = useDb((db) => db.products);
  const materials = useDb((db) => db.materials);
  const { values, set, clear, filtered } = useUrlFilters({ status: ALL, decimal: ALL });
  const productCount = useMemo(() => countBy(products, (p) => p.unitId), [products]);
  const materialCount = useMemo(() => countBy(materials, (m) => m.unitId), [materials]);
  const rows = useMemo(
    () => units.filter((u) => matchActive(u.active, values.status) && (values.decimal === ALL || (values.decimal === "yes") === u.allowDecimal)),
    [units, values],
  );

  const columns: DataTableColumn<Unit>[] = [
    { id: "code", header: "単位コード", cell: (u) => <span className="num font-medium">{u.code}</span>, sortValue: (u) => u.code, className: "w-28" },
    { id: "name", header: "単位名", cell: (u) => <span className="font-medium">{u.name}</span>, sortValue: (u) => u.name },
    { id: "decimal", header: "小数の入力", cell: (u) => (u.allowDecimal ? "できる" : "整数のみ"), sortValue: (u) => (u.allowDecimal ? 0 : 1), csv: (u) => (u.allowDecimal ? "可" : "不可") },
    { id: "products", header: "使用製品", align: "right", cell: (u) => (productCount.get(u.id) ? `${productCount.get(u.id)}品目` : "—"), sortValue: (u) => productCount.get(u.id) ?? 0, hideBelow: "sm", csv: (u) => productCount.get(u.id) ?? 0 },
    { id: "materials", header: "使用材料", align: "right", cell: (u) => (materialCount.get(u.id) ? `${materialCount.get(u.id)}品目` : "—"), sortValue: (u) => materialCount.get(u.id) ?? 0, hideBelow: "sm", csv: (u) => materialCount.get(u.id) ?? 0 },
  ];

  return (
    <SimpleMasterPage
      collection="units"
      all={units}
      rows={rows}
      columns={columns}
      searchText={(u) => `${u.code} ${u.name}`}
      searchPlaceholder="単位コード・単位名"
      filters={
        <>
          <FilterSelect label="状態" value={values.status} onChange={(v) => set("status", v)} options={ACTIVE_OPTIONS} />
          <FilterSelect
            label="小数の入力"
            value={values.decimal}
            onChange={(v) => set("decimal", v)}
            options={[
              { value: "yes", label: "できる" },
              { value: "no", label: "整数のみ" },
            ]}
          />
        </>
      }
      filtered={filtered}
      onClearFilters={clear}
      unit="単位"
      details={(u) => ({
        items: [
          { label: "単位名", value: u.name },
          { label: "小数の入力", value: u.allowDecimal ? "できる（重さ・長さなど）" : "整数のみ（個数など）" },
          { label: "使用している製品", value: `${productCount.get(u.id) ?? 0}品目` },
          { label: "使用している材料", value: `${materialCount.get(u.id) ?? 0}品目` },
        ],
      })}
      Form={UnitForm}
    />
  );
}

function UnitForm({ item, onClose, onSaved }: SimpleMasterFormProps<Unit>) {
  const [defaults] = useState<UnitInput>(() => (item ? { code: item.code, name: item.name, allowDecimal: item.allowDecimal, active: item.active } : { code: "", name: "", allowDecimal: false, active: true }));
  const { form, submit, submitting, dirty } = useMasterForm({ collection: "units", schema: unitSchema, defaultValues: defaults, id: item?.id, nameOf: (v) => v.name, onSaved });
  const control = form.control;
  const inUse = useDbStore((s) => (item ? s.db.products.some((p) => p.unitId === item.id) || s.db.materials.some((m) => m.unitId === item.id) : false));

  return (
    <MasterFormDialog open onClose={onClose} title={item ? "単位の編集" : "単位の新規登録"} dirty={dirty} submitting={submitting} onSubmit={submit} submitLabel={item ? "更新する" : "登録する"}>
      <TextField control={control} name="code" label="単位コード" required inputClassName="num uppercase" maxLength={10} description="半角英数字。例：PCS、KG" />
      <TextField control={control} name="name" label="単位名" required maxLength={10} placeholder="例：個" description="画面や帳票に出る表記" />
      <SwitchField
        control={control}
        name="allowDecimal"
        label="小数の入力"
        onLabel="小数で入力できる"
        offLabel="整数のみ"
        description={inUse ? "変えると、この単位の品目の数量の入力に影響します" : "重さ・長さは小数、個数は整数にします"}
      />
      <SwitchField control={control} name="active" label="状態" description="無効にすると、製品・材料の単位として選べなくなります" />
    </MasterFormDialog>
  );
}
