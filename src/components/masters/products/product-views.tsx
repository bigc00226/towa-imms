"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { Copy, Factory } from "lucide-react";
import { DescriptionList, RecordNotFound } from "@/components/common/detail-parts";
import { RelatedTable } from "@/components/common/related-table";
import { Stat, StatGrid } from "@/components/common/stat";
import { StatusBadge } from "@/components/common/status-badge";
import { Panel } from "@/components/dashboard/panel";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { useBreadcrumbLabel } from "@/hooks/use-breadcrumb-label";
import { estimateStandardCost } from "@/lib/calculations/costing";
import { roundQty } from "@/lib/calculations/money";
import { formatDate, formatNumber, formatPercent, formatQty, formatYen } from "@/lib/formatting";
import { PRODUCTION_STATUS } from "@/lib/status";
import { cn } from "@/lib/utils";
import { locationStock, openOrderLinesOfProduct, productSales, productStockRows, typicalLotSize } from "@/selectors/masters";
import { buildCompletedIndex } from "@/selectors/production";
import { useDb, useToday } from "@/stores/db-store";
import type { Product } from "@/types/masters";
import { MasterDetailShell } from "../master-detail-shell";
import { MASTER_META } from "../master-config";
import { nameById } from "../options";
import { ProductForm } from "./product-form";

const META = MASTER_META.products;

function useProductFromUrl(): Product | undefined {
  const { id } = useParams<{ id: string }>();
  return useDb((db) => db.products.find((p) => p.id === id));
}

export function ProductNewView() {
  const copyId = useSearchParams().get("copy");
  const source = useDb((db) => (copyId ? db.products.find((p) => p.id === copyId) : undefined));
  return (
    <>
      <PageHeader
        title="製品の新規登録"
        description={
          source
            ? `「${source.code} ${source.name}」の内容を入れてあります。品番と、違うところを入力して「登録する」を押してください。`
            : "必須の項目と、材料構成・標準工程を入力して「登録する」を押してください。"
        }
      />
      {/* 複製元が変わったらフォームを作り直す */}
      <ProductForm key={source?.id ?? "new"} copyFrom={source} />
    </>
  );
}

export function ProductEditView() {
  const product = useProductFromUrl();
  useBreadcrumbLabel(product?.name);
  if (!product) {
    return (
      <>
        <PageHeader title="製品の編集" />
        <RecordNotFound listHref={META.href} listLabel={META.title} noun={META.noun} />
      </>
    );
  }
  return (
    <>
      <PageHeader title="製品の編集" description={`${product.code} ${product.name}`} />
      <ProductForm product={product} />
    </>
  );
}

export function ProductDetailView() {
  const product = useProductFromUrl();
  if (!product) {
    return (
      <>
        <PageHeader title="製品詳細" />
        <RecordNotFound listHref={META.href} listLabel={META.title} noun={META.noun} />
      </>
    );
  }
  return <ProductDetail product={product} />;
}

function ProductDetail({ product }: { product: Product }) {
  const today = useToday();
  const db = useDb((d) => d);
  const unit = nameById(db.units, product.unitId);
  const stock = productStockRows(db).get(product.id) ?? { stock: 0, allocated: 0, free: 0, inProduction: 0 };
  const byLocation = locationStock(db, "product", product.id);
  const orderLines = openOrderLinesOfProduct(db, product.id);
  const backlog = roundQty(orderLines.reduce((s, r) => s + r.remaining, 0));
  const sales = productSales(db, product.id, today);
  const completed = buildCompletedIndex(db);
  const productionOrders = db.productionOrders
    .filter((o) => o.productId === product.id && o.status !== "completed" && o.status !== "cancelled")
    .sort((a, b) => a.plannedEnd.localeCompare(b.plannedEnd));
  const margin = product.standardPrice > 0 ? (product.standardPrice - product.standardCost) / product.standardPrice : null;
  const salesMargin = sales.amount > 0 ? (sales.amount - sales.cost) / sales.amount : null;
  const short = product.safetyStock > 0 && stock.free < product.safetyStock;

  const bomRows = product.bom.map((b, i) => {
    const material = db.materials.find((m) => m.id === b.materialId);
    return { i, line: b, material, unit: material ? nameById(db.units, material.unitId) : "", cost: material ? material.unitPrice * b.quantityPerUnit : 0 };
  });
  const routingRows = product.routing.map((r, i) => {
    const process = db.processes.find((p) => p.id === r.processId);
    return { i, step: r, process, cost: process ? (process.chargeRate * r.minutesPerUnit) / 60 : 0 };
  });
  const lot = typicalLotSize(db, product.id);
  const estimate = estimateStandardCost(
    bomRows.flatMap((r) => (r.material ? [{ unitPrice: r.material.unitPrice, quantityPerUnit: r.line.quantityPerUnit }] : [])),
    routingRows.flatMap((r) => (r.process ? [{ chargeRate: r.process.chargeRate, setupMinutes: r.step.setupMinutes, minutesPerUnit: r.step.minutesPerUnit }] : [])),
    lot,
  );
  const totalMinutes = product.routing.reduce((s, r) => s + r.minutesPerUnit, 0);
  const totalSetup = product.routing.reduce((s, r) => s + r.setupMinutes, 0);

  return (
    <MasterDetailShell
      collection="products"
      item={product}
      subtitle={<span>{[product.category, product.drawingNo && `図番 ${product.drawingNo}`].filter(Boolean).join("・")}</span>}
      extraActions={
        <>
          {product.active && (
            <Button asChild variant="outline" size="sm">
              <Link href={`/production/new?product=${product.id}`}>
                <Factory className="size-3.5" />
                生産指示を作成
              </Link>
            </Button>
          )}
          <Button asChild variant="outline" size="sm">
            <Link href={`${META.href}/new?copy=${product.id}`}>
              <Copy className="size-3.5" />
              複製して登録
            </Link>
          </Button>
        </>
      }
      stats={
        <StatGrid>
          <Stat
            label="在庫"
            value={formatQty(stock.stock, unit)}
            tone={short ? "danger" : "default"}
            note={short ? `引当可能 ${formatNumber(stock.free, 3)}（安全在庫 ${formatNumber(product.safetyStock, 3)} を下回っています）` : `引当済 ${formatNumber(stock.allocated, 3)}・引当可能 ${formatNumber(stock.free, 3)}`}
          />
          <Stat label="受注残" value={formatQty(backlog, unit)} note={orderLines.length ? `次の納期 ${formatDate(orderLines[0]!.line.confirmedDate)}・${orderLines.length}明細` : "未出荷の受注はありません"} />
          <Stat label="生産中" value={formatQty(stock.inProduction, unit)} note={productionOrders.length ? `生産指示 ${productionOrders.length}件` : "進行中の生産指示はありません"} />
          <Stat label="今期の売上" value={formatYen(sales.amount)} note={sales.quantity > 0 ? `${formatQty(sales.quantity, unit)}・粗利率 ${formatPercent(salesMargin)}` : "今期の売上はまだありません"} />
        </StatGrid>
      }
      info={
        <DescriptionList
          items={[
            { label: "品名", value: product.name },
            { label: "分類", value: product.category },
            { label: "図番", value: <span className="num">{product.drawingNo}</span> },
            { label: "単位", value: unit },
            { label: "標準単価", value: <span className="num">{formatYen(product.standardPrice)}</span> },
            {
              label: "標準原価",
              value: (
                <span className="num">
                  {formatYen(product.standardCost)}
                  <span className={cn("ml-2 text-xs text-muted-foreground", margin !== null && margin < 0 && "text-red-700")}>粗利率 {formatPercent(margin)}</span>
                </span>
              ),
            },
            { label: "保管場所", value: nameById(db.locations, product.locationId) },
            { label: "安全在庫", value: <span className="num">{formatQty(product.safetyStock, unit)}</span> },
            { label: "標準製造日数", value: <span className="num">{product.leadTimeDays}営業日</span> },
            { label: "備考", value: product.note ? <span className="whitespace-pre-wrap">{product.note}</span> : "", wide: true },
          ]}
        />
      }
      side={
        <Panel title="保管場所ごとの在庫" href={`/inventory/transactions?item=${product.id}&period=all`} hrefLabel="入出庫履歴">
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
          value: "structure",
          label: `材料構成・工程（${product.bom.length}・${product.routing.length}）`,
          content: (
            <div className="space-y-4">
              <div className="grid gap-4 xl:grid-cols-2">
                <Panel title="材料構成" description="製品1個あたりの材料">
                  <RelatedTable
                    rows={bomRows}
                    limit={30}
                    getKey={(r) => `${r.i}`}
                    href={(r) => `/masters/materials/${r.line.materialId}`}
                    empty="材料は登録されていません"
                    columns={[
                      { header: "材料", cell: (r) => <span className="line-clamp-1">{r.material?.name ?? "（削除された材料）"}</span> },
                      { header: "使用量", cell: (r) => formatQty(r.line.quantityPerUnit, r.unit), align: "right" },
                      { header: "単価", cell: (r) => (r.material ? `${formatYen(r.material.unitPrice)}/${r.unit}` : "—"), align: "right", hideBelow: "md" },
                      { header: "材料費/個", cell: (r) => formatYen(Math.round(r.cost)), align: "right" },
                    ]}
                  />
                </Panel>
                <Panel title="標準工程" description={`合計 段取${formatNumber(totalSetup, 1)}分・1個あたり${formatNumber(totalMinutes, 2)}分`}>
                  <RelatedTable
                    rows={routingRows}
                    limit={20}
                    getKey={(r) => `${r.i}`}
                    empty="工程は登録されていません"
                    columns={[
                      { header: "順", cell: (r) => <span className="num text-muted-foreground">{r.i + 1}</span> },
                      { header: "工程", cell: (r) => r.process?.name ?? "（削除された工程）" },
                      { header: "段取", cell: (r) => `${formatNumber(r.step.setupMinutes, 1)}分`, align: "right", hideBelow: "sm" },
                      { header: "標準時間/個", cell: (r) => `${formatNumber(r.step.minutesPerUnit, 2)}分`, align: "right" },
                      { header: "加工費/個", cell: (r) => formatYen(Math.round(r.cost)), align: "right", hideBelow: "md" },
                    ]}
                  />
                </Panel>
              </div>
              <Panel title="原価の目安" description={`材料の単価と工程のチャージから計算（段取費は代表ロット ${formatNumber(lot)}個で按分）`}>
                <dl className="grid gap-px overflow-hidden rounded-md border bg-border text-sm sm:grid-cols-3 lg:grid-cols-6">
                  {[
                    { label: "材料費", value: formatYen(Math.round(estimate.material)) },
                    { label: "加工費", value: formatYen(Math.round(estimate.processing)) },
                    { label: "段取費", value: formatYen(Math.round(estimate.setup)) },
                    { label: "間接費", value: formatYen(Math.round(estimate.overhead)) },
                    { label: "原価の目安", value: formatYen(estimate.total), strong: true },
                    {
                      label: "標準原価との差",
                      value: `${product.standardCost - estimate.total >= 0 ? "+" : ""}${formatYen(product.standardCost - estimate.total)}`,
                      warn: Math.abs(product.standardCost - estimate.total) > estimate.total * 0.1,
                    },
                  ].map((c) => (
                    <div key={c.label} className="bg-card px-3 py-2">
                      <dt className="text-xs text-muted-foreground">{c.label}</dt>
                      <dd className={cn("num mt-0.5", c.strong && "font-semibold", c.warn && "font-medium text-amber-700")}>{c.value}</dd>
                    </div>
                  ))}
                </dl>
              </Panel>
            </div>
          ),
        },
        {
          value: "orders",
          label: `受注残・生産（${orderLines.length}・${productionOrders.length}）`,
          content: (
            <div className="grid gap-4 xl:grid-cols-2">
              <Panel title="受注残" description="まだ出荷していない受注の明細（納期の近い順）">
                <RelatedTable
                  rows={orderLines}
                  limit={20}
                  getKey={(r) => r.line.id}
                  href={(r) => `/orders/${r.order.id}`}
                  empty="未出荷の受注はありません"
                  moreHref={`/orders?product=${product.id}`}
                  columns={[
                    { header: "受注番号", cell: (r) => <span className="num font-medium">{r.order.number}</span> },
                    { header: "顧客", cell: (r) => <span className="line-clamp-1">{nameById(db.customers, r.order.customerId)}</span>, hideBelow: "md" },
                    {
                      header: "納期",
                      cell: (r) => <span className={cn("num", r.line.confirmedDate < today && "font-medium text-red-700")}>{formatDate(r.line.confirmedDate)}</span>,
                    },
                    { header: "残数", cell: (r) => formatQty(r.remaining, unit), align: "right" },
                  ]}
                />
              </Panel>
              <Panel title="進行中の生産指示" description="完了・取消を除く（完了予定の近い順）">
                <RelatedTable
                  rows={productionOrders}
                  limit={20}
                  getKey={(o) => o.id}
                  href={(o) => `/production/${o.id}`}
                  empty="進行中の生産指示はありません"
                  moreHref={`/production?product=${product.id}`}
                  columns={[
                    { header: "指示番号", cell: (o) => <span className="num font-medium">{o.number}</span> },
                    { header: "完了予定", cell: (o) => <span className={cn("num", o.plannedEnd < today && "font-medium text-red-700")}>{formatDate(o.plannedEnd)}</span> },
                    { header: "数量", cell: (o) => formatQty(o.quantity, unit), align: "right" },
                    { header: "完成", cell: (o) => formatNumber(completed.get(o.id) ?? 0, 3), align: "right", hideBelow: "sm" },
                    { header: "状態", cell: (o) => <StatusBadge status={PRODUCTION_STATUS[o.status]} /> },
                  ]}
                />
              </Panel>
            </div>
          ),
        },
      ]}
    />
  );
}
