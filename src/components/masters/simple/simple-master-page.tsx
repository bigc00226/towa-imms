"use client";

import { useCallback, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Plus } from "lucide-react";
import { DataTable, type DataTableColumn } from "@/components/common/data-table";
import { AuditHistory, DescriptionList, RecordMeta } from "@/components/common/detail-parts";
import { StatusBadge } from "@/components/common/status-badge";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { formatDateTime } from "@/lib/formatting";
import type { CsvValue } from "@/lib/csv";
import { activeStatus } from "@/lib/status";
import type { Audited, ID } from "@/types/common";
import type { MasterCollection } from "@/types/database";
import { MasterActions } from "../master-actions";
import { MASTER_META } from "../master-config";
import { UsagePanel } from "../usage-panel";

export type SimpleMasterItem = Audited & { code: string; name: string; active: boolean };

export interface SimpleMasterFormProps<T> {
  /** 編集する項目（新規登録では undefined） */
  item?: T;
  onClose: () => void;
  onSaved: (id: ID) => void;
}

/** URL の ?id= で、詳細パネルに出す項目を持つ（他の画面からも開ける・戻るで閉じる） */
function useSelectedId() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const id = searchParams.get("id");
  const setId = useCallback(
    (next: ID | null) => {
      const params = new URLSearchParams(searchParams.toString());
      if (next) params.set("id", next);
      else params.delete("id");
      const qs = params.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [searchParams, router, pathname],
  );
  return [id, setId] as const;
}

/**
 * 項目の少ないマスタ（部門・工程・単位・保管場所・支払条件）の画面。
 * 一覧で行を押すと右側に詳細を出し、登録・編集はダイアログで行う。
 */
export function SimpleMasterPage<T extends SimpleMasterItem>({
  collection,
  all,
  rows,
  columns,
  searchText,
  searchPlaceholder,
  filters,
  filtered,
  onClearFilters,
  initialSort = { id: "code" },
  unit = "件",
  csvExtra = [],
  details,
  Form,
}: {
  collection: MasterCollection;
  /** すべての項目（詳細パネルで探す） */
  all: readonly T[];
  /** 絞り込み後の項目（一覧に出す） */
  rows: readonly T[];
  columns: DataTableColumn<T>[];
  searchText: (item: T) => string;
  searchPlaceholder: string;
  filters?: React.ReactNode;
  filtered: boolean;
  onClearFilters: () => void;
  initialSort?: { id: string; desc?: boolean };
  unit?: string;
  csvExtra?: { header: string; value: (item: T) => CsvValue }[];
  /** 詳細パネルの中身 */
  details: (item: T) => { items: { label: string; value: React.ReactNode; wide?: boolean }[]; extra?: React.ReactNode };
  Form: React.ComponentType<SimpleMasterFormProps<T>>;
}) {
  const meta = MASTER_META[collection];
  const [selectedId, setSelectedId] = useSelectedId();
  const [editing, setEditing] = useState<{ id: ID | null } | null>(null);
  const selected = selectedId ? all.find((i) => i.id === selectedId) : undefined;
  const editingItem = editing?.id ? all.find((i) => i.id === editing.id) : undefined;

  const allColumns: DataTableColumn<T>[] = [
    ...columns,
    {
      id: "status",
      header: "状態",
      cell: (i) => <StatusBadge status={activeStatus(i.active)} />,
      sortValue: (i) => (i.active ? 0 : 1),
      csv: (i) => (i.active ? "有効" : "無効"),
    },
  ];
  const detail = selected ? details(selected) : null;

  return (
    <>
      <PageHeader
        title={meta.title}
        description={meta.description}
        actions={
          <Button size="sm" onClick={() => setEditing({ id: null })}>
            <Plus className="size-4" />
            新規登録
          </Button>
        }
      />
      <DataTable
        data={rows}
        columns={allColumns}
        getRowId={(i) => i.id}
        searchText={searchText}
        searchPlaceholder={searchPlaceholder}
        filters={filters}
        filtered={filtered}
        onClearFilters={onClearFilters}
        initialSort={initialSort}
        onRowClick={(i) => setSelectedId(i.id)}
        selectedRowId={selected?.id ?? null}
        rowClassName={(i) => (i.active ? undefined : "text-muted-foreground")}
        unit={unit}
        empty={{
          title: `${meta.noun}が登録されていません`,
          action: (
            <Button size="sm" onClick={() => setEditing({ id: null })}>
              {meta.noun}を登録する
            </Button>
          ),
        }}
        csv={{
          fileName: meta.title,
          extra: [...csvExtra, { header: "登録日時", value: (i) => formatDateTime(i.createdAt) }, { header: "更新日時", value: (i) => formatDateTime(i.updatedAt) }],
        }}
      />

      <Sheet open={Boolean(selected)} onOpenChange={(open) => !open && setSelectedId(null)}>
        <SheetContent
          className="gap-0 overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-xl"
          // 削除などのボタンではなく、パネル自体にフォーカスを置く（誤操作を防ぐ）
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            (e.currentTarget as HTMLElement | null)?.focus();
          }}
        >
          {selected && detail && (
            <>
              <SheetHeader className="gap-1 border-b pr-12">
                <SheetTitle className="flex flex-wrap items-center gap-2 text-base">
                  {selected.name}
                  <StatusBadge status={activeStatus(selected.active)} />
                </SheetTitle>
                <SheetDescription className="num">
                  {meta.noun}コード {selected.code}
                </SheetDescription>
                <div className="flex flex-wrap gap-2 pt-2">
                  <MasterActions collection={collection} item={selected} onEdit={() => setEditing({ id: selected.id })} onDeleted={() => setSelectedId(null)} />
                </div>
              </SheetHeader>
              <div className="space-y-4 p-4">
                <section aria-label="基本情報" className="space-y-3 rounded-lg border p-4">
                  <DescriptionList items={detail.items} />
                  <RecordMeta record={selected} className="border-t pt-2.5" />
                </section>
                {detail.extra}
                <UsagePanel collection={collection} id={selected.id} />
                <section aria-label="変更履歴" className="rounded-lg border">
                  <h3 className="border-b px-4 py-2.5 text-sm font-semibold">変更履歴</h3>
                  <AuditHistory entityType={meta.entityType} entityId={selected.id} limit={10} />
                </section>
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>

      {editing && (
        <Form
          key={editing.id ?? "new"}
          item={editingItem}
          onClose={() => setEditing(null)}
          onSaved={(id) => {
            setEditing(null);
            setSelectedId(id);
          }}
        />
      )}
    </>
  );
}
