"use client";

import { useMemo, useState } from "react";
import type { DataTableColumn } from "@/components/common/data-table";
import { ACTIVE_OPTIONS, ALL, FilterSelect, matchActive } from "@/components/common/filter-select";
import { RelatedTable } from "@/components/common/related-table";
import { Panel } from "@/components/dashboard/panel";
import { SelectField, SwitchField, TextareaField, TextField } from "@/components/forms/form-fields";
import { useUrlFilters } from "@/hooks/use-url-filters";
import { formatQty, formatYen } from "@/lib/formatting";
import { locationSchema, type LocationInput } from "@/lib/validation/masters";
import { masterUsageOf } from "@/selectors/master-usage";
import { locationContents } from "@/selectors/masters";
import { useDb } from "@/stores/db-store";
import type { Location, LocationKind } from "@/types/masters";
import { nameById } from "../options";
import { useMasterForm } from "../use-master-form";
import { LOCATION_KIND_LABEL } from "./labels";
import { MasterFormDialog } from "./master-form-dialog";
import { SimpleMasterPage, type SimpleMasterFormProps } from "./simple-master-page";

const KINDS: LocationKind[] = ["material", "product", "wip"];

/** 保管場所の区分ごとの在庫一覧（仕掛品は入出庫履歴） */
const INVENTORY_LIST: Record<LocationKind, string> = { material: "/inventory/materials", product: "/inventory/products", wip: "/inventory/transactions" };

export function LocationMasterPage() {
  const locations = useDb((db) => db.locations);
  const contents = useDb((db) => locationContents(db));
  const { values, set, clear, filtered } = useUrlFilters({ status: ALL, kind: ALL });
  const rows = useMemo(() => locations.filter((l) => matchActive(l.active, values.status) && (values.kind === ALL || l.kind === values.kind)), [locations, values]);
  const itemCount = (l: Location) => contents.get(l.id)?.length ?? 0;
  const stockValue = (l: Location) => (contents.get(l.id) ?? []).reduce((s, c) => s + c.value, 0);

  const columns: DataTableColumn<Location>[] = [
    { id: "code", header: "保管場所コード", cell: (l) => <span className="num font-medium">{l.code}</span>, sortValue: (l) => l.code, className: "w-32" },
    {
      id: "name",
      header: "保管場所名",
      cell: (l) => (
        <div className="min-w-0">
          <p className="font-medium">{l.name}</p>
          {l.note && <p className="line-clamp-1 text-xs text-muted-foreground">{l.note}</p>}
        </div>
      ),
      sortValue: (l) => l.name,
      csv: (l) => l.name,
    },
    { id: "kind", header: "区分", cell: (l) => LOCATION_KIND_LABEL[l.kind], sortValue: (l) => KINDS.indexOf(l.kind), csv: (l) => LOCATION_KIND_LABEL[l.kind] },
    { id: "items", header: "在庫のある品目", align: "right", cell: (l) => (itemCount(l) ? `${itemCount(l)}品目` : "—"), sortValue: itemCount, hideBelow: "sm", csvHeader: "在庫のある品目数", csv: itemCount },
    { id: "value", header: "在庫金額", align: "right", cell: (l) => (itemCount(l) ? formatYen(stockValue(l)) : "—"), sortValue: stockValue, hideBelow: "md", csvHeader: "在庫金額（円）", csv: stockValue },
  ];

  return (
    <SimpleMasterPage
      collection="locations"
      all={locations}
      rows={rows}
      columns={columns}
      searchText={(l) => `${l.code} ${l.name} ${l.note}`}
      searchPlaceholder="保管場所コード・名称・備考"
      filters={
        <>
          <FilterSelect label="状態" value={values.status} onChange={(v) => set("status", v)} options={ACTIVE_OPTIONS} />
          <FilterSelect label="区分" value={values.kind} onChange={(v) => set("kind", v)} options={KINDS.map((k) => ({ value: k, label: LOCATION_KIND_LABEL[k] }))} />
        </>
      }
      filtered={filtered}
      onClearFilters={clear}
      unit="か所"
      csvExtra={[{ header: "備考", value: (l) => l.note }]}
      details={(l) => ({
        items: [
          { label: "保管場所名", value: l.name },
          { label: "区分", value: `${LOCATION_KIND_LABEL[l.kind]}を置く場所` },
          { label: "在庫金額", value: <span className="num">{formatYen(stockValue(l))}</span> },
          { label: "在庫のある品目", value: `${itemCount(l)}品目` },
          { label: "備考", value: l.note ? <span className="whitespace-pre-wrap">{l.note}</span> : "", wide: true },
        ],
        extra: <LocationStock location={l} />,
      })}
      Form={LocationForm}
    />
  );
}

function LocationStock({ location }: { location: Location }) {
  const contents = useDb((db) => locationContents(db).get(location.id));
  const units = useDb((db) => db.units);
  const rows = contents ?? [];
  return (
    <Panel title={`置いている在庫（${rows.length}品目）`} description="材料は単価、製品は標準原価で評価した金額">
      <RelatedTable
        rows={rows}
        limit={15}
        getKey={(r) => `${r.itemType}-${r.itemId}`}
        href={(r) => (r.itemType === "material" ? `/masters/materials/${r.itemId}` : `/masters/products/${r.itemId}`)}
        empty="この保管場所に在庫はありません"
        moreHref={`${INVENTORY_LIST[location.kind]}?location=${location.id}`}
        columns={[
          { header: "コード", cell: (r) => <span className="num">{r.code}</span> },
          { header: "品名", cell: (r) => <span className="line-clamp-1">{r.name}</span> },
          { header: "数量", cell: (r) => formatQty(r.quantity, nameById(units, r.unitId)), align: "right" },
          { header: "金額", cell: (r) => formatYen(r.value), align: "right" },
        ]}
      />
    </Panel>
  );
}

function LocationForm({ item, onClose, onSaved }: SimpleMasterFormProps<Location>) {
  const [defaults] = useState<LocationInput>(() =>
    item ? { code: item.code, name: item.name, kind: item.kind, note: item.note, active: item.active } : { code: "", name: "", kind: "material", note: "", active: true },
  );
  const { form, submit, submitting, dirty } = useMasterForm({ collection: "locations", schema: locationSchema, defaultValues: defaults, id: item?.id, nameOf: (v) => v.name, onSaved });
  const control = form.control;
  // 使われている保管場所は区分を変えられない（在庫や品目の置き場所と食い違うため）
  const inUse = useDb((db) => (item ? masterUsageOf(db, "locations", item.id).length > 0 : false));

  return (
    <MasterFormDialog open onClose={onClose} title={item ? "保管場所の編集" : "保管場所の新規登録"} dirty={dirty} submitting={submitting} onSubmit={submit} submitLabel={item ? "更新する" : "登録する"}>
      <TextField control={control} name="code" label="保管場所コード" required inputClassName="num uppercase" maxLength={10} description="半角英数字。例：WH1-A" />
      <TextField control={control} name="name" label="保管場所名" required placeholder="例：第1倉庫 材料棚A" />
      <SelectField
        control={control}
        name="kind"
        label="区分"
        required
        disabled={inUse}
        options={KINDS.map((k) => ({ value: k, label: LOCATION_KIND_LABEL[k] }))}
        description={inUse ? "使われているため区分は変えられません" : "材料・製品の標準の置き場所を選ぶときに、区分で絞り込みます"}
      />
      <SwitchField control={control} name="active" label="状態" description="無効にすると、入出庫の保管場所として選べなくなります" />
      <TextareaField control={control} name="note" label="備考" className="sm:col-span-2" />
    </MasterFormDialog>
  );
}
