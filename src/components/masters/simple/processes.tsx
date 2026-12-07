"use client";

import { useMemo, useState } from "react";
import { ACTIVE_OPTIONS, ALL, FilterSelect, matchActive } from "@/components/common/filter-select";
import { RelatedTable } from "@/components/common/related-table";
import type { DataTableColumn } from "@/components/common/data-table";
import { Panel } from "@/components/dashboard/panel";
import { NumberField, SelectField, SwitchField, TextareaField, TextField } from "@/components/forms/form-fields";
import { useUrlFilters } from "@/hooks/use-url-filters";
import { nextMasterCode } from "@/lib/numbering/master-code";
import { formatNumber, formatYen } from "@/lib/formatting";
import { processSchema, type ProcessInput } from "@/lib/validation/masters";
import { monthStart } from "@/selectors/masters";
import { useDb, useDbStore, useToday } from "@/stores/db-store";
import type { Database } from "@/types/database";
import type { Process } from "@/types/masters";
import { MASTER_META } from "../master-config";
import { departmentOptions, nameById } from "../options";
import { useMasterForm } from "../use-master-form";
import { MasterFormDialog } from "./master-form-dialog";
import { SimpleMasterPage, type SimpleMasterFormProps } from "./simple-master-page";

const META = MASTER_META.processes;

export function ProcessMasterPage() {
  const today = useToday();
  const processes = useDb((db) => db.processes);
  const departments = useDb((db) => db.departments);
  const products = useDb((db) => db.products);
  const workRecords = useDb((db) => db.workRecords);
  const { values, set, clear, filtered } = useUrlFilters({ status: ALL, department: ALL });

  const productCount = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of products) for (const id of new Set(p.routing.map((r) => r.processId))) map.set(id, (map.get(id) ?? 0) + 1);
    return map;
  }, [products]);
  // 今月の作業工数（分）
  const monthMinutes = useMemo(() => {
    const from = monthStart(today);
    const map = new Map<string, number>();
    for (const r of workRecords) if (r.date >= from && r.date <= today) map.set(r.processId, (map.get(r.processId) ?? 0) + r.workMinutes);
    return map;
  }, [workRecords, today]);
  const usedDepartments = useMemo(() => departments.filter((d) => processes.some((p) => p.departmentId === d.id)).sort((a, b) => a.sortOrder - b.sortOrder), [departments, processes]);
  const rows = useMemo(() => processes.filter((p) => matchActive(p.active, values.status) && (values.department === ALL || p.departmentId === values.department)), [processes, values]);

  const columns: DataTableColumn<Process>[] = [
    { id: "sortOrder", header: "順", cell: (p) => <span className="num text-muted-foreground">{p.sortOrder}</span>, sortValue: (p) => p.sortOrder, className: "w-14", hideBelow: "sm" },
    { id: "code", header: "工程コード", cell: (p) => <span className="num font-medium">{p.code}</span>, sortValue: (p) => p.code, className: "w-28" },
    {
      id: "name",
      header: "工程名",
      cell: (p) => (
        <div className="min-w-0">
          <p className="font-medium">{p.name}</p>
          {p.description && <p className="line-clamp-1 text-xs text-muted-foreground">{p.description}</p>}
        </div>
      ),
      sortValue: (p) => p.name,
      csv: (p) => p.name,
    },
    { id: "department", header: "担当部門", cell: (p) => nameById(departments, p.departmentId), sortValue: (p) => nameById(departments, p.departmentId), hideBelow: "md" },
    { id: "chargeRate", header: "チャージ", align: "right", cell: (p) => `${formatYen(p.chargeRate)}/時`, sortValue: (p) => p.chargeRate, csvHeader: "チャージ（円/時間）", csv: (p) => p.chargeRate },
    { id: "products", header: "使用製品", align: "right", cell: (p) => (productCount.get(p.id) ? `${productCount.get(p.id)}品目` : "—"), sortValue: (p) => productCount.get(p.id) ?? 0, hideBelow: "lg", csvHeader: "使用製品数", csv: (p) => productCount.get(p.id) ?? 0 },
    {
      id: "month",
      header: "今月の工数",
      align: "right",
      cell: (p) => (monthMinutes.get(p.id) ? `${formatNumber((monthMinutes.get(p.id) ?? 0) / 60, 1)}時間` : "—"),
      sortValue: (p) => monthMinutes.get(p.id) ?? 0,
      hideBelow: "lg",
      csvHeader: "今月の工数（時間）",
      csv: (p) => Math.round(((monthMinutes.get(p.id) ?? 0) / 60) * 10) / 10,
    },
  ];

  return (
    <SimpleMasterPage
      collection="processes"
      all={processes}
      rows={rows}
      columns={columns}
      searchText={(p) => `${p.code} ${p.name} ${p.description}`}
      searchPlaceholder="工程コード・工程名・説明"
      filters={
        <>
          <FilterSelect label="状態" value={values.status} onChange={(v) => set("status", v)} options={ACTIVE_OPTIONS} />
          <FilterSelect label="担当部門" value={values.department} onChange={(v) => set("department", v)} options={usedDepartments.map((d) => ({ value: d.id, label: d.name }))} />
        </>
      }
      filtered={filtered}
      onClearFilters={clear}
      initialSort={{ id: "sortOrder" }}
      unit="工程"
      csvExtra={[
        { header: "担当部門", value: (p) => nameById(departments, p.departmentId) },
        { header: "並び順", value: (p) => p.sortOrder },
        { header: "説明", value: (p) => p.description },
      ]}
      details={(p) => ({
        items: [
          { label: "工程名", value: p.name },
          { label: "担当部門", value: nameById(departments, p.departmentId) },
          { label: "チャージ", value: <span className="num">{formatYen(p.chargeRate)}/時間</span> },
          { label: "並び順", value: <span className="num">{p.sortOrder}</span> },
          { label: "今月の作業工数", value: <span className="num">{formatNumber((monthMinutes.get(p.id) ?? 0) / 60, 1)}時間</span> },
          { label: "説明", value: p.description ? <span className="whitespace-pre-wrap">{p.description}</span> : "", wide: true },
        ],
        extra: <ProcessProducts process={p} />,
      })}
      Form={ProcessForm}
    />
  );
}

function ProcessProducts({ process }: { process: Process }) {
  const products = useDb((db) => db.products);
  const rows = products.flatMap((p) => {
    const step = p.routing.find((r) => r.processId === process.id);
    return step ? [{ product: p, step }] : [];
  });
  return (
    <Panel title={`この工程を使う製品（${rows.length}）`} description="製品マスタの標準工程に含まれている製品">
      <RelatedTable
        rows={rows}
        limit={10}
        getKey={(r) => r.product.id}
        href={(r) => `/masters/products/${r.product.id}`}
        empty="この工程を使う製品はありません"
        columns={[
          { header: "品番", cell: (r) => <span className="num">{r.product.code}</span> },
          { header: "品名", cell: (r) => <span className="line-clamp-1">{r.product.name}</span> },
          { header: "段取", cell: (r) => `${formatNumber(r.step.setupMinutes, 1)}分`, align: "right" },
          { header: "標準時間/個", cell: (r) => `${formatNumber(r.step.minutesPerUnit, 2)}分`, align: "right" },
        ]}
      />
    </Panel>
  );
}

function toInput(p: Process): ProcessInput {
  return { code: p.code, name: p.name, departmentId: p.departmentId, chargeRate: p.chargeRate, sortOrder: p.sortOrder, description: p.description, active: p.active };
}

function emptyInput(db: Database): ProcessInput {
  return {
    code: nextMasterCode(
      db.processes.map((p) => p.code),
      META.codeFallback!,
    ),
    name: "",
    departmentId: "",
    chargeRate: null,
    sortOrder: Math.max(0, ...db.processes.map((p) => p.sortOrder)) + 10,
    description: "",
    active: true,
  };
}

function ProcessForm({ item, onClose, onSaved }: SimpleMasterFormProps<Process>) {
  const db = useDbStore((s) => s.db);
  const [defaults] = useState(() => (item ? toInput(item) : emptyInput(useDbStore.getState().db)));
  const { form, submit, submitting, dirty } = useMasterForm({ collection: "processes", schema: processSchema, defaultValues: defaults, id: item?.id, nameOf: (v) => v.name, onSaved });
  const control = form.control;

  return (
    <MasterFormDialog open onClose={onClose} title={item ? "工程の編集" : "工程の新規登録"} dirty={dirty} submitting={submitting} onSubmit={submit} submitLabel={item ? "更新する" : "登録する"}>
      <TextField control={control} name="code" label="工程コード" required inputClassName="num uppercase" maxLength={10} description="半角英数字。重複はできません" />
      <TextField control={control} name="name" label="工程名" required placeholder="例：旋盤加工" />
      <SelectField control={control} name="departmentId" label="担当部門" required options={departmentOptions(db, "production", item?.departmentId)} description="区分が「製造」の部門から選びます" />
      <NumberField control={control} name="chargeRate" label="チャージ" required prefix="¥" suffix="/時間" maxDecimals={0} description="設備と人の1時間あたりの費用。原価計算に使います" />
      <NumberField control={control} name="sortOrder" label="並び順" required maxDecimals={0} description="小さい順に一覧や選択肢へ並びます" />
      <SwitchField control={control} name="active" label="状態" description="無効にすると、製品の標準工程で選べなくなります" />
      <TextareaField control={control} name="description" label="説明" className="sm:col-span-2" placeholder="使う設備や作業の内容" />
    </MasterFormDialog>
  );
}
