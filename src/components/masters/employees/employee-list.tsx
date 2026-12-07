"use client";

import { useMemo } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import { DataTable, type DataTableColumn } from "@/components/common/data-table";
import { ACTIVE_OPTIONS, ALL, FilterSelect, matchActive } from "@/components/common/filter-select";
import { StatusBadge } from "@/components/common/status-badge";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useUrlFilters } from "@/hooks/use-url-filters";
import { formatDate, formatDateTime, formatYen } from "@/lib/formatting";
import { activeStatus } from "@/lib/status";
import { useDb } from "@/stores/db-store";
import { EMPLOYMENT_TYPES, type Employee } from "@/types/masters";
import { MASTER_META } from "../master-config";
import { nameById } from "../options";

const META = MASTER_META.employees;

export function EmployeeList() {
  const employees = useDb((db) => db.employees);
  const departments = useDb((db) => db.departments);
  const currentUserId = useDb((db) => db.settings.currentUserId);
  const { values, set, clear, filtered } = useUrlFilters({ status: ALL, department: ALL, type: ALL });

  const deptOrder = useMemo(() => new Map(departments.map((d) => [d.id, d.sortOrder])), [departments]);
  const rows = useMemo(
    () =>
      employees.filter(
        (e) =>
          matchActive(e.active, values.status) && (values.department === ALL || e.departmentId === values.department) && (values.type === ALL || e.employmentType === values.type),
      ),
    [employees, values],
  );

  const columns: DataTableColumn<Employee>[] = [
    { id: "code", header: "社員番号", cell: (e) => <span className="num font-medium">{e.code}</span>, sortValue: (e) => e.code, className: "w-24" },
    {
      id: "name",
      header: "氏名",
      cell: (e) => (
        <div className="min-w-0">
          <span className="flex items-center gap-2">
            <Link href={`${META.href}/${e.id}`} className="font-medium hover:text-primary hover:underline" onClick={(ev) => ev.stopPropagation()}>
              {e.name}
            </Link>
            {e.id === currentUserId && (
              <Badge variant="secondary" className="h-4 px-1.5 text-[10px]">
                操作中
              </Badge>
            )}
          </span>
          <p className="truncate text-xs text-muted-foreground">{e.kana}</p>
        </div>
      ),
      sortValue: (e) => e.kana,
      csv: (e) => e.name,
    },
    {
      id: "department",
      header: "部門",
      cell: (e) => nameById(departments, e.departmentId),
      sortValue: (e) => deptOrder.get(e.departmentId) ?? 0,
      csv: (e) => nameById(departments, e.departmentId),
    },
    { id: "position", header: "役職", cell: (e) => e.position || "—", sortValue: (e) => e.position, hideBelow: "md" },
    { id: "type", header: "雇用区分", cell: (e) => e.employmentType, sortValue: (e) => EMPLOYMENT_TYPES.indexOf(e.employmentType), hideBelow: "lg", csv: (e) => e.employmentType },
    { id: "hire", header: "入社日", cell: (e) => <span className="num">{formatDate(e.hireDate)}</span>, sortValue: (e) => e.hireDate, hideBelow: "xl" },
    { id: "ext", header: "内線", cell: (e) => <span className="num">{e.extension || "—"}</span>, sortValue: (e) => e.extension, hideBelow: "xl" },
    { id: "cost", header: "工数単価", align: "right", cell: (e) => `${formatYen(e.hourlyCost)}/時`, sortValue: (e) => e.hourlyCost, hideBelow: "lg", csvHeader: "工数単価（円/時間）", csv: (e) => e.hourlyCost },
    { id: "status", header: "状態", cell: (e) => <StatusBadge status={activeStatus(e.active)} />, sortValue: (e) => (e.active ? 0 : 1), csv: (e) => (e.active ? "在籍" : "無効") },
  ];

  return (
    <>
      <PageHeader
        title={META.title}
        description={META.description}
        actions={
          <Button asChild size="sm">
            <Link href={`${META.href}/new`}>
              <Plus className="size-4" />
              新規登録
            </Link>
          </Button>
        }
      />
      <DataTable
        data={rows}
        columns={columns}
        getRowId={(e) => e.id}
        searchText={(e) => [e.code, e.name, e.kana, e.position, e.email, e.extension, nameById(departments, e.departmentId)].join(" ")}
        searchPlaceholder="社員番号・氏名・フリガナ"
        filters={
          <>
            <FilterSelect label="状態" value={values.status} onChange={(v) => set("status", v)} options={ACTIVE_OPTIONS} />
            <FilterSelect
              label="部門"
              value={values.department}
              onChange={(v) => set("department", v)}
              options={[...departments].sort((a, b) => a.sortOrder - b.sortOrder).map((d) => ({ value: d.id, label: d.name }))}
            />
            <FilterSelect label="雇用区分" value={values.type} onChange={(v) => set("type", v)} options={EMPLOYMENT_TYPES.map((t) => ({ value: t, label: t }))} />
          </>
        }
        filtered={filtered}
        onClearFilters={clear}
        initialSort={{ id: "department" }}
        rowHref={(e) => `${META.href}/${e.id}`}
        rowClassName={(e) => (e.active ? undefined : "text-muted-foreground")}
        unit="名"
        empty={{
          title: "社員が登録されていません",
          action: (
            <Button asChild size="sm">
              <Link href={`${META.href}/new`}>社員を登録する</Link>
            </Button>
          ),
        }}
        csv={{
          fileName: "社員マスタ",
          extra: [
            { header: "フリガナ", value: (e) => e.kana },
            { header: "メールアドレス", value: (e) => e.email },
            { header: "始業", value: (e) => e.workStart },
            { header: "終業", value: (e) => e.workEnd },
            { header: "休憩（分）", value: (e) => e.breakMinutes },
            { header: "登録日時", value: (e) => formatDateTime(e.createdAt) },
            { header: "更新日時", value: (e) => formatDateTime(e.updatedAt) },
          ],
        }}
      />
    </>
  );
}
