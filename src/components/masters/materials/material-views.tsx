"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { ShoppingCart } from "lucide-react";
import { DescriptionList, RecordNotFound } from "@/components/common/detail-parts";
import { RelatedTable } from "@/components/common/related-table";
import { Stat, StatGrid } from "@/components/common/stat";
import { StatusBadge } from "@/components/common/status-badge";
import { Panel } from "@/components/dashboard/panel";
import { PageHeader } from "@/components/layout/page-header";
import { purchaseHref } from "@/components/purchasing/material-needs";
import { Button } from "@/components/ui/button";
import { useBreadcrumbLabel } from "@/hooks/use-breadcrumb-label";
import { roundQty } from "@/lib/calculations/money";
import { formatDate, formatDateTime, formatNumber, formatQty, formatYen } from "@/lib/formatting";
import { INVENTORY_TX_TYPE, MATERIAL_STOCK_LEVEL } from "@/lib/status";
import { cn } from "@/lib/utils";
import { locationStock, materialStockRows } from "@/selectors/masters";
import { buildReceivedIndex } from "@/selectors/purchasing";
import { useDb } from "@/stores/db-store";
import type { Material } from "@/types/masters";
import { MasterDetailShell } from "../master-detail-shell";
import { MASTER_META } from "../master-config";
import { nameById } from "../options";
import { MaterialForm } from "./material-form";

const META = MASTER_META.materials;

function useMaterialFromUrl(): Material | undefined {
  const { id } = useParams<{ id: string }>();
  return useDb((db) => db.materials.find((m) => m.id === id));
}

export function MaterialNewView() {
  return (
    <>
      <PageHeader title="材料の新規登録" description="必須の項目を入力して「登録する」を押してください。コードは次の番号を入れてあります。" />
      <MaterialForm />
    </>
  );
}

export function MaterialEditView() {
  const material = useMaterialFromUrl();
  useBreadcrumbLabel(material?.name);
  if (!material) {
    return (
      <>
        <PageHeader title="材料の編集" />
        <RecordNotFound listHref={META.href} listLabel={META.title} noun={META.noun} />
      </>
    );
  }
  return (
    <>
      <PageHeader title="材料の編集" description={`${material.code} ${material.name}`} />
      <MaterialForm material={material} />
    </>
  );
}

export function MaterialDetailView() {
  const material = useMaterialFromUrl();
  if (!material) {
    return (
      <>
        <PageHeader title="材料詳細" />
        <RecordNotFound listHref={META.href} listLabel={META.title} noun={META.noun} />
      </>
    );
  }
  return <MaterialDetail material={material} />;
}

function MaterialDetail({ material }: { material: Material }) {
  const db = useDb((d) => d);
  const row = materialStockRows(db).get(material.id) ?? { stock: 0, onOrder: 0, level: "ok" as const };
  const unit = nameById(db.units, material.unitId);
  const byLocation = locationStock(db, "material", material.id);
  const usedIn = db.products.filter((p) => p.bom.some((b) => b.materialId === material.id));
  const received = buildReceivedIndex(db);
  const openLines = db.purchaseOrders
    .filter((po) => po.state === "ordered")
    .flatMap((po) => po.lines.filter((l) => l.materialId === material.id).map((line) => ({ po, line, remaining: roundQty(line.quantity - (received.get(line.id) ?? 0)) })))
    .filter((r) => r.remaining > 0)
    .sort((a, b) => a.line.dueDate.localeCompare(b.line.dueDate));
  const transactions = db.inventoryTransactions
    .filter((t) => t.itemType === "material" && t.itemId === material.id)
    .sort((a, b) => b.datetime.localeCompare(a.datetime));

  return (
    <MasterDetailShell
      collection="materials"
      item={material}
      extraActions={
        material.active ? (
          <Button asChild variant="outline" size="sm">
            <Link href={purchaseHref([{ materialId: material.id, quantity: material.reorderQty }])}>
              <ShoppingCart className="size-3.5" />
              発注する
            </Link>
          </Button>
        ) : undefined
      }
      subtitle={<span>{[material.grade, material.spec].filter(Boolean).join("・")}</span>}
      stats={
        <StatGrid>
          <Stat
            label="現在庫"
            value={formatQty(row.stock, unit)}
            tone={row.level === "shortage" ? "danger" : row.level === "reorder" ? "warning" : "default"}
            note={
              <span className="inline-flex items-center gap-1.5">
                <StatusBadge status={MATERIAL_STOCK_LEVEL[row.level]} className="h-4 px-1.5 text-[10px]" />
                在庫金額 {formatYen(Math.round(row.stock * material.unitPrice))}
              </span>
            }
          />
          <Stat label="発注残" value={formatQty(row.onOrder, unit)} note={openLines.length ? `次の入荷予定 ${formatDate(openLines[0]!.line.dueDate)}` : "未入荷の発注はありません"} />
          <Stat label="発注点・安全在庫" value={`${formatNumber(material.reorderPoint, 2)} / ${formatNumber(material.safetyStock, 2)}`} note={`標準発注量 ${formatQty(material.reorderQty, unit)}`} />
          <Stat label="単価" value={`${formatYen(material.unitPrice)}/${unit}`} note={`主仕入先 ${nameById(db.suppliers, material.supplierId)}`} />
        </StatGrid>
      }
      info={
        <DescriptionList
          items={[
            { label: "材料名", value: material.name },
            { label: "材質", value: material.grade },
            { label: "規格", value: material.spec },
            { label: "単位", value: unit },
            { label: "主仕入先", value: nameById(db.suppliers, material.supplierId) },
            { label: "保管場所", value: nameById(db.locations, material.locationId) },
            { label: "単価", value: <span className="num">{formatYen(material.unitPrice)}</span> },
            { label: "標準発注量", value: <span className="num">{formatQty(material.reorderQty, unit)}</span> },
            { label: "安全在庫", value: <span className="num">{formatQty(material.safetyStock, unit)}</span> },
            { label: "発注点", value: <span className="num">{formatQty(material.reorderPoint, unit)}</span> },
            { label: "備考", value: material.note ? <span className="whitespace-pre-wrap">{material.note}</span> : "", wide: true },
          ]}
        />
      }
      side={
        <Panel title="保管場所ごとの在庫">
          <RelatedTable
            rows={byLocation}
            getKey={(r) => r.locationId}
            empty="在庫はありません"
            columns={[
              { header: "保管場所", cell: (r) => r.location?.name ?? r.locationId },
              { header: "数量", cell: (r) => formatQty(r.quantity, unit), align: "right" },
            ]}
          />
        </Panel>
      }
      tabs={[
        {
          value: "stock",
          label: `入出庫・発注残（${openLines.length}）`,
          content: (
            <div className="grid gap-4 xl:grid-cols-2">
              <Panel title="発注残" description="発注済みで、まだ入荷していない数量">
                <RelatedTable
                  rows={openLines}
                  limit={20}
                  getKey={(r) => r.line.id}
                  href={(r) => `/purchasing/${r.po.id}`}
                  empty="未入荷の発注はありません"
                  moreHref={`/purchasing/backorders?material=${material.id}`}
                  moreLabel="発注残一覧で見る"
                  columns={[
                    { header: "発注番号", cell: (r) => <span className="num font-medium">{r.po.number}</span> },
                    { header: "仕入先", cell: (r) => <span className="line-clamp-1">{nameById(db.suppliers, r.po.supplierId)}</span>, hideBelow: "md" },
                    { header: "納入予定", cell: (r) => <span className="num">{formatDate(r.line.dueDate)}</span> },
                    { header: "残数", cell: (r) => formatQty(r.remaining, unit), align: "right" },
                  ]}
                />
              </Panel>
              <Panel title="入出庫履歴" description="新しい順">
                <RelatedTable
                  rows={transactions}
                  limit={15}
                  getKey={(t) => t.id}
                  empty="入出庫の記録はありません"
                  moreHref={`/inventory/transactions?item=${material.id}&period=all`}
                  columns={[
                    { header: "日時", cell: (t) => <span className="num">{formatDateTime(t.datetime)}</span> },
                    { header: "区分", cell: (t) => INVENTORY_TX_TYPE[t.type].label },
                    { header: "保管場所", cell: (t) => nameById(db.locations, t.locationId), hideBelow: "md" },
                    {
                      header: "数量",
                      cell: (t) => <span className={cn(t.quantity < 0 ? "text-red-700" : "text-emerald-700")}>{`${t.quantity > 0 ? "+" : ""}${formatNumber(t.quantity, 3)}`}</span>,
                      align: "right",
                    },
                  ]}
                />
              </Panel>
            </div>
          ),
        },
        {
          value: "products",
          label: `使用している製品（${usedIn.length}）`,
          content: (
            <Panel title="この材料を使う製品" description="製品マスタの材料構成に含まれている製品">
              <RelatedTable
                rows={usedIn}
                limit={50}
                getKey={(p) => p.id}
                href={(p) => `/masters/products/${p.id}`}
                empty="この材料を使う製品はありません"
                columns={[
                  { header: "品番", cell: (p) => <span className="num font-medium">{p.code}</span> },
                  { header: "品名", cell: (p) => p.name },
                  { header: "1個あたり使用量", cell: (p) => formatQty(p.bom.find((b) => b.materialId === material.id)?.quantityPerUnit ?? 0, unit), align: "right" },
                  { header: "状態", cell: (p) => (p.active ? "有効" : "無効"), hideBelow: "sm" },
                ]}
              />
            </Panel>
          ),
        },
      ]}
    />
  );
}
