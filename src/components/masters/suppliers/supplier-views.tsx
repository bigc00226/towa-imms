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
import { Button } from "@/components/ui/button";
import { useBreadcrumbLabel } from "@/hooks/use-breadcrumb-label";
import { formatDate, formatQty, formatYen } from "@/lib/formatting";
import { MATERIAL_STOCK_LEVEL, PURCHASE_ORDER_STATUS } from "@/lib/status";
import { materialStockRows, purchaseOrderRows, supplierStats } from "@/selectors/masters";
import { useDb, useToday } from "@/stores/db-store";
import type { Supplier } from "@/types/masters";
import { MasterDetailShell } from "../master-detail-shell";
import { MASTER_META } from "../master-config";
import { nameById, paymentTermHint } from "../options";
import { SupplierForm } from "./supplier-form";

const META = MASTER_META.suppliers;

function useSupplierFromUrl(): Supplier | undefined {
  const { id } = useParams<{ id: string }>();
  return useDb((db) => db.suppliers.find((s) => s.id === id));
}

export function SupplierNewView() {
  return (
    <>
      <PageHeader title="仕入先の新規登録" description="必須の項目を入力して「登録する」を押してください。コードは次の番号を入れてあります。" />
      <SupplierForm />
    </>
  );
}

export function SupplierEditView() {
  const supplier = useSupplierFromUrl();
  useBreadcrumbLabel(supplier?.name);
  if (!supplier) {
    return (
      <>
        <PageHeader title="仕入先の編集" />
        <RecordNotFound listHref={META.href} listLabel={META.title} noun={META.noun} />
      </>
    );
  }
  return (
    <>
      <PageHeader title="仕入先の編集" description={`${supplier.code} ${supplier.name}`} />
      <SupplierForm supplier={supplier} />
    </>
  );
}

export function SupplierDetailView() {
  const supplier = useSupplierFromUrl();
  if (!supplier) {
    return (
      <>
        <PageHeader title="仕入先詳細" />
        <RecordNotFound listHref={META.href} listLabel={META.title} noun={META.noun} />
      </>
    );
  }
  return <SupplierDetail supplier={supplier} />;
}

function SupplierDetail({ supplier }: { supplier: Supplier }) {
  const today = useToday();
  const stats = useDb((db) => supplierStats(db, today).get(supplier.id));
  const db = useDb((d) => d);
  const terms = db.paymentTerms;
  const materials = db.materials.filter((m) => m.supplierId === supplier.id);
  const stock = materialStockRows(db);
  const orders = purchaseOrderRows(db, supplier.id);

  return (
    <MasterDetailShell
      collection="suppliers"
      item={supplier}
      subtitle={<span>{supplier.kana}</span>}
      extraActions={
        supplier.active ? (
          <Button asChild variant="outline" size="sm">
            <Link href={`/purchasing/new?supplier=${supplier.id}`}>
              <ShoppingCart className="size-3.5" />
              発注する
            </Link>
          </Button>
        ) : undefined
      }
      stats={
        <StatGrid>
          <Stat label="発注残（税抜）" value={formatYen(stats?.openAmount ?? 0)} note={`未入荷 ${stats?.openLines ?? 0}明細`} />
          <Stat label="今期の仕入（税抜）" value={formatYen(stats?.fiscalPurchases ?? 0)} note="入荷した金額の合計" />
          <Stat label="取扱材料" value={`${stats?.materialCount ?? 0}品目`} note="この仕入先が主仕入先の材料" />
          <Stat label="標準リードタイム" value={`${supplier.leadTimeDays}日`} note={`最終発注 ${stats?.lastOrderDate ? formatDate(stats.lastOrderDate) : "なし"}`} />
        </StatGrid>
      }
      info={
        <DescriptionList
          items={[
            { label: "会社名", value: supplier.name },
            { label: "略称", value: supplier.shortName },
            { label: "所在地", value: supplier.postalCode || supplier.address ? `〒${supplier.postalCode} ${supplier.address}` : "", wide: true },
            { label: "電話番号", value: <span className="num">{supplier.phone}</span> },
            { label: "FAX番号", value: <span className="num">{supplier.fax}</span> },
            { label: "先方担当者", value: supplier.contactName },
            {
              label: "メールアドレス",
              value: supplier.email ? (
                <a href={`mailto:${supplier.email}`} className="text-primary hover:underline">
                  {supplier.email}
                </a>
              ) : (
                ""
              ),
            },
            { label: "支払条件", value: nameById(terms, supplier.paymentTermId) ? <>{nameById(terms, supplier.paymentTermId)}<span className="block text-xs text-muted-foreground">{paymentTermHint(db, supplier.paymentTermId)}</span></> : "" },
            { label: "標準リードタイム", value: `${supplier.leadTimeDays}日` },
            { label: "取引条件", value: supplier.tradeTerms ? <span className="whitespace-pre-wrap">{supplier.tradeTerms}</span> : "", wide: true },
            { label: "備考", value: supplier.note ? <span className="whitespace-pre-wrap">{supplier.note}</span> : "", wide: true },
          ]}
        />
      }
      tabs={[
        {
          value: "materials",
          label: `取扱材料（${materials.length}）`,
          content: (
            <Panel title="取扱材料" description="この仕入先を主仕入先にしている材料">
              <RelatedTable
                rows={materials}
                limit={50}
                getKey={(m) => m.id}
                href={(m) => `/masters/materials/${m.id}`}
                empty="この仕入先を主仕入先にしている材料はありません"
                columns={[
                  { header: "材料コード", cell: (m) => <span className="num font-medium">{m.code}</span> },
                  { header: "材料名", cell: (m) => m.name },
                  { header: "単価", cell: (m) => formatYen(m.unitPrice), align: "right", hideBelow: "sm" },
                  { header: "在庫", cell: (m) => formatQty(stock.get(m.id)?.stock ?? 0, nameById(db.units, m.unitId)), align: "right" },
                  { header: "発注残", cell: (m) => formatQty(stock.get(m.id)?.onOrder ?? 0, nameById(db.units, m.unitId)), align: "right", hideBelow: "md" },
                  { header: "在庫状態", cell: (m) => <StatusBadge status={MATERIAL_STOCK_LEVEL[stock.get(m.id)?.level ?? "ok"]} /> },
                ]}
              />
            </Panel>
          ),
        },
        {
          value: "orders",
          label: `発注（${orders.length}件）`,
          content: (
            <Panel title="発注">
              <RelatedTable
                rows={orders}
                limit={15}
                getKey={(r) => r.po.id}
                href={(r) => `/purchasing/${r.po.id}`}
                empty="発注はまだありません"
                moreHref={`/purchasing?supplier=${supplier.id}`}
                columns={[
                  { header: "発注番号", cell: (r) => <span className="num font-medium">{r.po.number}</span> },
                  { header: "発注日", cell: (r) => <span className="num">{formatDate(r.po.orderDate)}</span> },
                  { header: "材料", cell: (r) => <span className="line-clamp-1">{r.po.lines.map((l) => nameById(db.materials, l.materialId)).join("、")}</span>, hideBelow: "md" },
                  { header: "金額（税抜）", cell: (r) => formatYen(r.amount), align: "right" },
                  { header: "状態", cell: (r) => <StatusBadge status={PURCHASE_ORDER_STATUS[r.status]} /> },
                ]}
              />
            </Panel>
          ),
        },
      ]}
    />
  );
}
