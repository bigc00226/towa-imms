"use client";

import { useMemo, useState } from "react";
import { ACTIVE_OPTIONS, ALL, FilterSelect, matchActive } from "@/components/common/filter-select";
import { RelatedTable } from "@/components/common/related-table";
import type { DataTableColumn } from "@/components/common/data-table";
import { Panel } from "@/components/dashboard/panel";
import { NumberField, SelectField, SwitchField, TextField } from "@/components/forms/form-fields";
import { useUrlFilters } from "@/hooks/use-url-filters";
import { nextMasterCode } from "@/lib/numbering/master-code";
import { formatYen } from "@/lib/formatting";
import { departmentSchema, type DepartmentInput } from "@/lib/validation/masters";
import { useDb, useDbStore } from "@/stores/db-store";
import type { Database } from "@/types/database";
import type { Department } from "@/types/masters";
import { MASTER_META } from "../master-config";
import { useMasterForm } from "../use-master-form";
import { countBy, DEPARTMENT_KIND_LABEL } from "./labels";
import { MasterFormDialog } from "./master-form-dialog";
import { SimpleMasterPage, type SimpleMasterFormProps } from "./simple-master-page";

const META = MASTER_META.departments;

export function DepartmentMasterPage() {
  const departments = useDb((db) => db.departments);
  const employees = useDb((db) => db.employees);
  const processes = useDb((db) => db.processes);
  const { values, set, clear, filtered } = useUrlFilters({ status: ALL, kind: ALL });
  const employeeCount = useMemo(() => countBy(employees, (e) => e.departmentId, (e) => e.active), [employees]);
  const processCount = useMemo(() => countBy(processes, (p) => p.departmentId, (p) => p.active), [processes]);
  const rows = useMemo(() => departments.filter((d) => matchActive(d.active, values.status) && (values.kind === ALL || d.kind === values.kind)), [departments, values]);

  const columns: DataTableColumn<Department>[] = [
    { id: "sortOrder", header: "順", cell: (d) => <span className="num text-muted-foreground">{d.sortOrder}</span>, sortValue: (d) => d.sortOrder, className: "w-14", hideBelow: "sm" },
    { id: "code", header: "部門コード", cell: (d) => <span className="num font-medium">{d.code}</span>, sortValue: (d) => d.code, className: "w-28" },
    { id: "name", header: "部門名", cell: (d) => <span className="font-medium">{d.name}</span>, sortValue: (d) => d.name },
    { id: "kind", header: "区分", cell: (d) => DEPARTMENT_KIND_LABEL[d.kind], sortValue: (d) => d.kind, csv: (d) => DEPARTMENT_KIND_LABEL[d.kind] },
    { id: "employees", header: "所属社員", align: "right", cell: (d) => `${employeeCount.get(d.id) ?? 0}名`, sortValue: (d) => employeeCount.get(d.id) ?? 0, csvHeader: "所属社員（名）", csv: (d) => employeeCount.get(d.id) ?? 0 },
    { id: "processes", header: "担当工程", align: "right", cell: (d) => (processCount.get(d.id) ? `${processCount.get(d.id)}工程` : "—"), sortValue: (d) => processCount.get(d.id) ?? 0, hideBelow: "md", csvHeader: "担当工程数", csv: (d) => processCount.get(d.id) ?? 0 },
  ];

  return (
    <SimpleMasterPage
      collection="departments"
      all={departments}
      rows={rows}
      columns={columns}
      searchText={(d) => `${d.code} ${d.name}`}
      searchPlaceholder="部門コード・部門名"
      filters={
        <>
          <FilterSelect label="状態" value={values.status} onChange={(v) => set("status", v)} options={ACTIVE_OPTIONS} />
          <FilterSelect label="区分" value={values.kind} onChange={(v) => set("kind", v)} options={(["production", "indirect"] as const).map((k) => ({ value: k, label: DEPARTMENT_KIND_LABEL[k] }))} />
        </>
      }
      filtered={filtered}
      onClearFilters={clear}
      initialSort={{ id: "sortOrder" }}
      unit="部門"
      details={(d) => ({
        items: [
          { label: "部門名", value: d.name },
          { label: "区分", value: d.kind === "production" ? "製造（工程を担当し、工数を直接作業として集計）" : "間接（営業・管理など）" },
          { label: "並び順", value: <span className="num">{d.sortOrder}</span> },
        ],
        extra: <DepartmentMembers department={d} />,
      })}
      Form={DepartmentForm}
    />
  );
}

function DepartmentMembers({ department }: { department: Department }) {
  const allEmployees = useDb((db) => db.employees);
  const allProcesses = useDb((db) => db.processes);
  const employees = allEmployees.filter((e) => e.departmentId === department.id && e.active);
  const processes = allProcesses.filter((p) => p.departmentId === department.id).sort((a, b) => a.sortOrder - b.sortOrder);
  return (
    <>
      <Panel title={`所属している社員（${employees.length}名）`}>
        <RelatedTable
          rows={employees}
          limit={10}
          getKey={(e) => e.id}
          href={(e) => `/masters/employees/${e.id}`}
          empty="所属している社員はいません"
          moreHref={`/masters/employees?department=${department.id}`}
          columns={[
            { header: "社員番号", cell: (e) => <span className="num">{e.code}</span> },
            { header: "氏名", cell: (e) => e.name },
            { header: "役職", cell: (e) => e.position || "—" },
          ]}
        />
      </Panel>
      {(department.kind === "production" || processes.length > 0) && (
        <Panel title={`担当している工程（${processes.length}）`}>
          <RelatedTable
            rows={processes}
            limit={20}
            getKey={(p) => p.id}
            href={(p) => `/masters/processes?id=${p.id}`}
            empty="担当している工程はありません"
            columns={[
              { header: "工程", cell: (p) => p.name },
              { header: "チャージ", cell: (p) => `${formatYen(p.chargeRate)}/時`, align: "right" },
              { header: "状態", cell: (p) => (p.active ? "有効" : "無効") },
            ]}
          />
        </Panel>
      )}
    </>
  );
}

function toInput(d: Department): DepartmentInput {
  return { code: d.code, name: d.name, kind: d.kind, sortOrder: d.sortOrder, active: d.active };
}

function emptyInput(db: Database): DepartmentInput {
  return {
    code: nextMasterCode(
      db.departments.map((d) => d.code),
      META.codeFallback!,
    ),
    name: "",
    kind: "production",
    sortOrder: Math.max(0, ...db.departments.map((d) => d.sortOrder)) + 10,
    active: true,
  };
}

function DepartmentForm({ item, onClose, onSaved }: SimpleMasterFormProps<Department>) {
  const db = useDbStore((s) => s.db);
  const [defaults] = useState(() => (item ? toInput(item) : emptyInput(useDbStore.getState().db)));
  const { form, submit, submitting, dirty } = useMasterForm({ collection: "departments", schema: departmentSchema, defaultValues: defaults, id: item?.id, nameOf: (v) => v.name, onSaved });
  const control = form.control;
  const hasProcesses = item ? db.processes.some((p) => p.departmentId === item.id) : false;

  return (
    <MasterFormDialog open onClose={onClose} title={item ? "部門の編集" : "部門の新規登録"} dirty={dirty} submitting={submitting} onSubmit={submit} submitLabel={item ? "更新する" : "登録する"}>
      <TextField control={control} name="code" label="部門コード" required inputClassName="num uppercase" maxLength={10} description="半角英数字。重複はできません" />
      <TextField control={control} name="name" label="部門名" required placeholder="例：機械加工課" />
      <SelectField
        control={control}
        name="kind"
        label="区分"
        required
        options={[
          { value: "production", label: "製造（工程を担当する）" },
          { value: "indirect", label: "間接（営業・管理など）" },
        ]}
        description={hasProcesses ? "工程を担当しているため「間接」にはできません" : "製造の部門だけが工程を担当できます"}
      />
      <NumberField control={control} name="sortOrder" label="並び順" required maxDecimals={0} description="小さい順に一覧や選択肢へ並びます" />
      <SwitchField control={control} name="active" label="状態" description="無効にすると、社員や工程の所属先として選べなくなります" />
    </MasterFormDialog>
  );
}
