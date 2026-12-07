"use client";

import { useMemo } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import { DataTable, type DataTableColumn } from "@/components/common/data-table";
import { ACTIVE_OPTIONS, ALL, FilterSelect, matchActive } from "@/components/common/filter-select";
import { StatusBadge } from "@/components/common/status-badge";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { useUrlFilters } from "@/hooks/use-url-filters";
import { formatDateTime, formatYen } from "@/lib/formatting";
import { activeStatus } from "@/lib/status";
import { cn } from "@/lib/utils";
import { customerBalances } from "@/selectors/masters";
import { useDb, useToday } from "@/stores/db-store";
import type { Customer } from "@/types/masters";
import { MASTER_META } from "../master-config";
import { nameById } from "../options";

const META = MASTER_META.customers;

export function CustomerList() {
  const today = useToday();
  const customers = useDb((db) => db.customers);
  const employees = useDb((db) => db.employees);
  const terms = useDb((db) => db.paymentTerms);
  const balances = useDb((db) => customerBalances(db, today));
  const { values, set, clear, filtered } = useUrlFilters({ status: ALL, rep: ALL, term: ALL });

  const rows = useMemo(
    () =>
      customers.filter(
        (c) => matchActive(c.active, values.status) && (values.rep === ALL || c.salesRepId === values.rep) && (values.term === ALL || c.paymentTermId === values.term),
      ),
    [customers, values],
  );

  const receivable = (c: Customer) => {
    const b = balances.get(c.id);
    return b ? b.invoiced + b.unbilled : 0;
  };

  const columns: DataTableColumn<Customer>[] = [
    { id: "code", header: "コード", cell: (c) => <span className="num font-medium">{c.code}</span>, sortValue: (c) => c.code, className: "w-24" },
    {
      id: "name",
      header: "会社名",
      cell: (c) => (
        <div className="min-w-0">
          <Link href={`${META.href}/${c.id}`} className="font-medium hover:text-primary hover:underline" onClick={(e) => e.stopPropagation()}>
            {c.name}
          </Link>
          <p className="truncate text-xs text-muted-foreground">{c.kana}</p>
        </div>
      ),
      sortValue: (c) => c.kana,
      csv: (c) => c.name,
    },
    { id: "rep", header: "担当営業", cell: (c) => nameById(employees, c.salesRepId) || "—", sortValue: (c) => nameById(employees, c.salesRepId), hideBelow: "md" },
    { id: "term", header: "支払条件", cell: (c) => <span className="text-xs">{nameById(terms, c.paymentTermId)}</span>, sortValue: (c) => nameById(terms, c.paymentTermId), hideBelow: "xl" },
    { id: "phone", header: "電話番号", cell: (c) => <span className="num">{c.phone || "—"}</span>, sortValue: (c) => c.phone, hideBelow: "lg" },
    {
      id: "receivable",
      header: "売掛金残高",
      align: "right",
      cell: (c) => {
        const v = receivable(c);
        const over = (balances.get(c.id)?.overdue ?? 0) > 0;
        return <span className={cn(over && "font-medium text-red-700")}>{v ? formatYen(v) : "—"}</span>;
      },
      sortValue: receivable,
      csvHeader: "売掛金残高（税込）",
    },
    { id: "credit", header: "与信限度額", align: "right", cell: (c) => formatYen(c.creditLimit), sortValue: (c) => c.creditLimit, hideBelow: "lg" },
    { id: "status", header: "状態", cell: (c) => <StatusBadge status={activeStatus(c.active)} />, sortValue: (c) => (c.active ? 0 : 1), csv: (c) => (c.active ? "有効" : "無効") },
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
        getRowId={(c) => c.id}
        searchText={(c) => [c.code, c.name, c.kana, c.shortName, c.phone, c.contactName, c.address, c.email].join(" ")}
        searchPlaceholder="コード・会社名・フリガナ・電話番号"
        filters={
          <>
            <FilterSelect label="状態" value={values.status} onChange={(v) => set("status", v)} options={ACTIVE_OPTIONS} />
            <FilterSelect
              label="担当営業"
              value={values.rep}
              onChange={(v) => set("rep", v)}
              options={employees.filter((e) => customers.some((c) => c.salesRepId === e.id)).map((e) => ({ value: e.id, label: e.name }))}
            />
            <FilterSelect label="支払条件" value={values.term} onChange={(v) => set("term", v)} options={terms.map((t) => ({ value: t.id, label: t.name }))} />
          </>
        }
        filtered={filtered}
        onClearFilters={clear}
        initialSort={{ id: "code" }}
        rowHref={(c) => `${META.href}/${c.id}`}
        rowClassName={(c) => (c.active ? undefined : "text-muted-foreground")}
        unit="社"
        empty={{
          title: "顧客が登録されていません",
          description: "見積や受注の前に、取引先を登録してください。",
          action: (
            <Button asChild size="sm">
              <Link href={`${META.href}/new`}>顧客を登録する</Link>
            </Button>
          ),
        }}
        csv={{
          fileName: "顧客マスタ",
          extra: [
            { header: "フリガナ", value: (c) => c.kana },
            { header: "略称", value: (c) => c.shortName },
            { header: "郵便番号", value: (c) => c.postalCode },
            { header: "住所", value: (c) => c.address },
            { header: "FAX番号", value: (c) => c.fax },
            { header: "先方担当者", value: (c) => c.contactName },
            { header: "担当部署", value: (c) => c.contactDept },
            { header: "メールアドレス", value: (c) => c.email },
            { header: "備考", value: (c) => c.note },
            { header: "登録日時", value: (c) => formatDateTime(c.createdAt) },
            { header: "更新日時", value: (c) => formatDateTime(c.updatedAt) },
          ],
        }}
      />
    </>
  );
}
