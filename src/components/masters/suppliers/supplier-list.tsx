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
import { supplierStats } from "@/selectors/masters";
import { useDb, useToday } from "@/stores/db-store";
import type { Supplier } from "@/types/masters";
import { MASTER_META } from "../master-config";
import { nameById } from "../options";

const META = MASTER_META.suppliers;

export function SupplierList() {
  const today = useToday();
  const suppliers = useDb((db) => db.suppliers);
  const terms = useDb((db) => db.paymentTerms);
  const stats = useDb((db) => supplierStats(db, today));
  const { values, set, clear, filtered } = useUrlFilters({ status: ALL, term: ALL });

  const rows = useMemo(() => suppliers.filter((s) => matchActive(s.active, values.status) && (values.term === ALL || s.paymentTermId === values.term)), [suppliers, values]);

  const columns: DataTableColumn<Supplier>[] = [
    { id: "code", header: "コード", cell: (s) => <span className="num font-medium">{s.code}</span>, sortValue: (s) => s.code, className: "w-24" },
    {
      id: "name",
      header: "会社名",
      cell: (s) => (
        <div className="min-w-0">
          <Link href={`${META.href}/${s.id}`} className="font-medium hover:text-primary hover:underline" onClick={(e) => e.stopPropagation()}>
            {s.name}
          </Link>
          <p className="truncate text-xs text-muted-foreground">{s.kana}</p>
        </div>
      ),
      sortValue: (s) => s.kana,
      csv: (s) => s.name,
    },
    { id: "contact", header: "担当者", cell: (s) => s.contactName || "—", sortValue: (s) => s.contactName, hideBelow: "lg" },
    { id: "phone", header: "電話番号", cell: (s) => <span className="num">{s.phone || "—"}</span>, sortValue: (s) => s.phone, hideBelow: "md" },
    { id: "materials", header: "取扱材料", align: "right", cell: (s) => `${stats.get(s.id)?.materialCount ?? 0}品目`, sortValue: (s) => stats.get(s.id)?.materialCount ?? 0, hideBelow: "md" },
    { id: "open", header: "発注残", align: "right", cell: (s) => (stats.get(s.id)?.openAmount ? formatYen(stats.get(s.id)!.openAmount) : "—"), sortValue: (s) => stats.get(s.id)?.openAmount ?? 0, csvHeader: "発注残（税抜）" },
    { id: "lead", header: "リードタイム", align: "right", cell: (s) => `${s.leadTimeDays}日`, sortValue: (s) => s.leadTimeDays, hideBelow: "lg", csvHeader: "標準リードタイム（日）", csv: (s) => s.leadTimeDays },
    { id: "status", header: "状態", cell: (s) => <StatusBadge status={activeStatus(s.active)} />, sortValue: (s) => (s.active ? 0 : 1), csv: (s) => (s.active ? "有効" : "無効") },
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
        getRowId={(s) => s.id}
        searchText={(s) => [s.code, s.name, s.kana, s.shortName, s.phone, s.contactName, s.address, s.tradeTerms].join(" ")}
        searchPlaceholder="コード・会社名・電話番号"
        filters={
          <>
            <FilterSelect label="状態" value={values.status} onChange={(v) => set("status", v)} options={ACTIVE_OPTIONS} />
            <FilterSelect label="支払条件" value={values.term} onChange={(v) => set("term", v)} options={terms.map((t) => ({ value: t.id, label: t.name }))} />
          </>
        }
        filtered={filtered}
        onClearFilters={clear}
        initialSort={{ id: "code" }}
        rowHref={(s) => `${META.href}/${s.id}`}
        rowClassName={(s) => (s.active ? undefined : "text-muted-foreground")}
        unit="社"
        empty={{
          title: "仕入先が登録されていません",
          description: "材料の発注先を登録してください。",
          action: (
            <Button asChild size="sm">
              <Link href={`${META.href}/new`}>仕入先を登録する</Link>
            </Button>
          ),
        }}
        csv={{
          fileName: "仕入先マスタ",
          extra: [
            { header: "フリガナ", value: (s) => s.kana },
            { header: "略称", value: (s) => s.shortName },
            { header: "郵便番号", value: (s) => s.postalCode },
            { header: "住所", value: (s) => s.address },
            { header: "FAX番号", value: (s) => s.fax },
            { header: "メールアドレス", value: (s) => s.email },
            { header: "取引条件", value: (s) => s.tradeTerms },
            { header: "支払条件", value: (s) => nameById(terms, s.paymentTermId) },
            { header: "備考", value: (s) => s.note },
            { header: "登録日時", value: (s) => formatDateTime(s.createdAt) },
            { header: "更新日時", value: (s) => formatDateTime(s.updatedAt) },
          ],
        }}
      />
    </>
  );
}
