"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Ban, ChevronDown, Pencil, Trash2, Truck } from "lucide-react";
import { toast } from "sonner";
import { Callout } from "@/components/common/callout";
import { useConfirm } from "@/components/common/confirm-dialog";
import { DescriptionList, RecordMeta, RecordNotFound } from "@/components/common/detail-parts";
import { RecordTabs } from "@/components/common/record-tabs";
import { RelatedTable } from "@/components/common/related-table";
import { Stat, StatGrid } from "@/components/common/stat";
import { StatusBadge } from "@/components/common/status-badge";
import { Panel } from "@/components/dashboard/panel";
import { PageHeader } from "@/components/layout/page-header";
import { nameById } from "@/components/masters/options";
import { MaterialNeedsTable, type MaterialNeed } from "@/components/purchasing/material-needs";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useBreadcrumbLabel } from "@/hooks/use-breadcrumb-label";
import { calcDocumentTotals, LOW_MARGIN_RATE } from "@/lib/calculations/documents";
import { roundQty } from "@/lib/calculations/money";
import { daysBetween } from "@/lib/dates";
import { formatDate, formatNumber, formatPercent, formatQty, formatYen } from "@/lib/formatting";
import { PRODUCTION_STATUS, SALES_ORDER_STATUS, SHIPMENT_STATUS } from "@/lib/status";
import { cn } from "@/lib/utils";
import { productStockRows } from "@/selectors/masters";
import { lineFulfillment, salesOrderStatus } from "@/selectors/sales";
import { cancelSalesOrder, deleteSalesOrder } from "@/services/sales";
import { useDb, useDbStore, useRun, useToday } from "@/stores/db-store";
import { shippableOrders } from "@/selectors/shipping-views";
import type { SalesOrder, SalesOrderLine } from "@/types/transactions";
import { MarginText, TotalsSummary } from "../sales-parts";
import { AllocationDialog } from "./allocation-dialog";
import { OrderForm } from "./order-form";

function useOrderFromUrl(): SalesOrder | undefined {
  const { id } = useParams<{ id: string }>();
  return useDb((db) => db.salesOrders.find((o) => o.id === id));
}

const NOT_FOUND = <RecordNotFound listHref="/orders" listLabel="受注一覧" noun="受注" />;

export function OrderNewView() {
  const searchParams = useSearchParams();
  return (
    <>
      <PageHeader title="受注の新規登録" description="見積のない受注（リピート品・電話での注文など）を登録します。見積がある場合は、見積の詳細画面の「受注に変換」を使ってください。" />
      <OrderForm initialCustomerId={searchParams.get("customer")} />
    </>
  );
}

export function OrderEditView() {
  const order = useOrderFromUrl();
  const customer = useDb((db) => db.customers.find((c) => c.id === order?.customerId));
  useBreadcrumbLabel(order?.number);
  if (!order) {
    return (
      <>
        <PageHeader title="受注の変更" />
        {NOT_FOUND}
      </>
    );
  }
  if (order.cancelled) {
    return (
      <>
        <PageHeader title="受注の変更" description={order.number} />
        <Callout
          tone="muted"
          title="取り消した受注は変更できません"
          action={
            <Button asChild variant="outline" size="sm">
              <Link href={`/orders/${order.id}`}>受注の詳細へ戻る</Link>
            </Button>
          }
        >
          取消理由：{order.cancelReason}
        </Callout>
      </>
    );
  }
  return (
    <>
      <PageHeader title="受注の変更" description={`${order.number}・${customer?.name ?? ""}。変更した項目は、変更前と変更後の値を変更履歴に残します。`} />
      <OrderForm order={order} />
    </>
  );
}

export function OrderDetailView() {
  const order = useOrderFromUrl();
  if (!order) {
    return (
      <>
        <PageHeader title="受注詳細" />
        {NOT_FOUND}
      </>
    );
  }
  return <OrderDetail order={order} />;
}

function OrderDetail({ order }: { order: SalesOrder }) {
  useBreadcrumbLabel(order.number);
  const today = useToday();
  const db = useDbStore((s) => s.db);
  const status = useDb((d) => salesOrderStatus(d, order));
  const customer = db.customers.find((c) => c.id === order.customerId);
  const quotation = order.quotationId ? db.quotations.find((q) => q.id === order.quotationId) : undefined;
  const totals = calcDocumentTotals(order.lines, order.taxRate, db.settings.taxRounding);
  const fulfillment = useMemo(() => new Map(order.lines.map((l) => [l.id, lineFulfillment(db, l)])), [db, order.lines]);
  const productions = useMemo(() => db.productionOrders.filter((p) => p.salesOrderId === order.id), [db.productionOrders, order.id]);
  const shipments = useMemo(() => db.shipments.filter((s) => s.salesOrderId === order.id), [db.shipments, order.id]);
  const sales = useMemo(() => db.sales.filter((s) => s.salesOrderId === order.id), [db.sales, order.id]);

  const shippedQty = order.lines.reduce((s, l) => s + Math.min(l.quantity, fulfillment.get(l.id)?.shippedQty ?? 0), 0);
  const orderedQty = order.lines.reduce((s, l) => s + l.quantity, 0);
  const openLines = order.lines.filter((l) => (fulfillment.get(l.id)?.remainingQty ?? 0) > 0);
  const delayed = order.cancelled ? [] : openLines.filter((l) => l.confirmedDate < today);
  const nextDue = order.cancelled ? null : (openLines.map((l) => l.confirmedDate).sort()[0] ?? null);
  const unarranged = order.cancelled ? [] : order.lines.filter((l) => (fulfillment.get(l.id)?.unarrangedQty ?? 0) > 0);

  const needs: MaterialNeed[] = unarranged.flatMap((l) => {
    const product = db.products.find((p) => p.id === l.productId);
    const qty = fulfillment.get(l.id)?.unarrangedQty ?? 0;
    return (product?.bom ?? []).map((b) => ({ materialId: b.materialId, required: roundQty(b.quantityPerUnit * qty) }));
  });

  return (
    <div className="space-y-4">
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="num">{order.number}</span>
            <StatusBadge status={SALES_ORDER_STATUS[status]} />
          </span>
        }
        description={
          <span className="flex flex-wrap gap-x-3">
            <span>{customer?.name}</span>
            {order.customerPoNumber && <span className="num">客先注文番号 {order.customerPoNumber}</span>}
          </span>
        }
        actions={<OrderActions order={order} />}
      />

      {order.cancelled && (
        <Callout tone="muted" title="取り消した受注です">
          取消理由：{order.cancelReason}
        </Callout>
      )}
      {delayed.length > 0 && (
        <Callout tone="danger" title={`確定納期を過ぎて出荷が終わっていない明細が ${delayed.length}件 あります`}>
          {delayed.map((l) => `${l.itemName}（納期 ${formatDate(l.confirmedDate)}・残 ${formatNumber(fulfillment.get(l.id)?.remainingQty ?? 0, 3)}）`).join("、")}
        </Callout>
      )}
      {!order.cancelled && unarranged.length > 0 && (
        <Callout tone="info" title={`まだ手配していない明細が ${unarranged.length}件 あります`}>
          在庫があれば明細の「引当」で確保してください。在庫が足りない分は明細の「生産指示」から手配します。材料の不足は「材料の所要量」タブで確かめられます。
        </Callout>
      )}

      <StatGrid>
        <Stat label="受注金額（税込）" value={formatYen(totals.total)} note={`税抜 ${formatYen(totals.subtotal)}・消費税 ${formatYen(totals.tax)}`} />
        <Stat
          label="出荷の進み具合"
          value={order.cancelled ? "—" : formatPercent(orderedQty ? shippedQty / orderedQty : 0, 0)}
          note={`出荷済 ${formatNumber(shippedQty, 3)} ／ 受注 ${formatNumber(orderedQty, 3)}（数量の合計）`}
        />
        <Stat
          label="次の納期"
          value={nextDue ? formatDate(nextDue) : "—"}
          tone={delayed.length > 0 ? "danger" : nextDue && daysBetween(today, nextDue) <= 3 ? "warning" : "default"}
          note={nextDue ? (delayed.length > 0 ? `${daysBetween(nextDue, today)}日遅れています` : `あと${daysBetween(today, nextDue)}日`) : order.cancelled ? "取消" : "すべて出荷済み"}
        />
        <Stat
          label="粗利"
          value={formatYen(totals.grossProfit)}
          tone={totals.marginRate < 0 ? "danger" : totals.marginRate < LOW_MARGIN_RATE ? "warning" : "default"}
          note={`粗利率 ${formatPercent(totals.marginRate)}・原価 ${formatYen(totals.costTotal)}`}
        />
      </StatGrid>

      <RecordTabs
        history={{ entityType: "salesOrder", entityId: order.id }}
        tabs={[
          {
            value: "lines",
            label: `明細・手配（${order.lines.length}行）`,
            content: (
              <div className="space-y-4">
                <section className="rounded-lg border bg-card" aria-label="基本情報">
                  <div className="p-4">
                    <DescriptionList
                      columns={3}
                      items={[
                        {
                          label: "顧客",
                          value: customer ? (
                            <Link href={`/masters/customers/${customer.id}`} className="text-primary hover:underline">
                              {customer.name}
                            </Link>
                          ) : (
                            ""
                          ),
                        },
                        { label: "客先注文番号", value: <span className="num">{order.customerPoNumber}</span> },
                        { label: "受注日", value: <span className="num">{formatDate(order.orderDate)}</span> },
                        { label: "営業担当", value: nameById(db.employees, order.salesRepId) },
                        { label: "生産担当", value: nameById(db.employees, order.productionManagerId) },
                        { label: "納入先", value: order.deliveryPlace },
                        {
                          label: "元の見積",
                          value: quotation ? (
                            <Link href={`/quotations/${quotation.id}`} className="num text-primary hover:underline">
                              {quotation.number}
                            </Link>
                          ) : (
                            "見積なし"
                          ),
                        },
                        { label: "税率", value: `${order.taxRate}%` },
                        { label: "備考", value: order.note ? <span className="whitespace-pre-wrap">{order.note}</span> : "", wide: true },
                      ]}
                    />
                  </div>
                  <div className="border-t px-4 py-2.5">
                    <RecordMeta record={order} />
                  </div>
                </section>
                <OrderLinesTable order={order} />
                <div className="grid gap-4 lg:grid-cols-3">
                  <p className="text-xs leading-relaxed text-muted-foreground lg:col-span-2">
                    <b className="font-medium text-foreground">引当</b>：在庫からこの受注のために確保した数。<b className="font-medium text-foreground">生産中</b>：生産指示で作っていて、まだ完成していない数。
                    <b className="font-medium text-foreground">未手配</b>：引当も生産指示もしていない数。出荷済の数が受注数量に届くと出荷完了、売上を確定すると完了になります。
                  </p>
                  <TotalsSummary totals={totals} taxRate={order.taxRate} />
                </div>
              </div>
            ),
          },
          {
            value: "materials",
            label: "材料の所要量",
            content: (
              <Panel title="未手配分をつくるのに必要な材料" description="製品マスタの材料構成と未手配の数から計算しています">
                <MaterialNeedsTable needs={needs} empty={order.cancelled ? "取り消した受注です" : "未手配の明細はありません（すべて引当済み・生産手配済み・出荷済み）"} />
              </Panel>
            ),
          },
          {
            value: "related",
            label: `関連伝票（${productions.length + shipments.length + sales.length + (quotation ? 1 : 0)}）`,
            content: (
              <div className="grid gap-4 xl:grid-cols-2">
                <Panel title="生産指示">
                  <RelatedTable
                    rows={productions}
                    getKey={(p) => p.id}
                    href={(p) => `/production/${p.id}`}
                    empty="生産指示はありません"
                    columns={[
                      { header: "指示番号", cell: (p) => <span className="num font-medium">{p.number}</span> },
                      { header: "製品", cell: (p) => <span className="line-clamp-1">{nameById(db.products, p.productId)}</span>, hideBelow: "md" },
                      { header: "数量", cell: (p) => formatNumber(p.quantity, 3), align: "right" },
                      { header: "完了予定", cell: (p) => <span className="num">{formatDate(p.plannedEnd)}</span>, hideBelow: "sm" },
                      { header: "状態", cell: (p) => <StatusBadge status={PRODUCTION_STATUS[p.status]} /> },
                    ]}
                  />
                </Panel>
                <Panel title="出荷">
                  <RelatedTable
                    rows={shipments}
                    getKey={(s) => s.id}
                    href={(s) => `/shipments/${s.id}`}
                    empty="出荷はまだありません"
                    columns={[
                      { header: "出荷番号", cell: (s) => <span className="num font-medium">{s.number}</span> },
                      { header: "出荷日", cell: (s) => <span className="num">{formatDate(s.shipDate ?? s.plannedDate)}</span> },
                      { header: "数量", cell: (s) => formatNumber(s.lines.reduce((n, l) => n + l.quantity, 0), 3), align: "right" },
                      { header: "状態", cell: (s) => <StatusBadge status={SHIPMENT_STATUS[s.state]} /> },
                    ]}
                  />
                </Panel>
                <Panel title="売上" className="xl:col-span-2">
                  <RelatedTable
                    rows={sales}
                    getKey={(s) => s.id}
                    href={(s) => `/sales/${s.id}`}
                    empty="売上はまだありません"
                    columns={[
                      { header: "売上番号", cell: (s) => <span className="num font-medium">{s.number}</span> },
                      { header: "売上日", cell: (s) => <span className="num">{formatDate(s.salesDate)}</span> },
                      { header: "金額（税抜）", cell: (s) => formatYen(s.subtotal), align: "right" },
                      { header: "請求", cell: (s) => (s.invoiceId ? (db.invoices.find((i) => i.id === s.invoiceId)?.number ?? "請求済み") : "未請求") },
                    ]}
                  />
                </Panel>
              </div>
            ),
          },
        ]}
      />
    </div>
  );
}

function OrderLinesTable({ order }: { order: SalesOrder }) {
  const today = useToday();
  const db = useDbStore((s) => s.db);
  const stock = useDb((d) => productStockRows(d));
  const [dialog, setDialog] = useState<{ line: SalesOrderLine; mode: "allocate" | "release" } | null>(null);

  return (
    <section aria-label="明細" className="overflow-x-auto rounded-lg border bg-card">
      <table className="w-full min-w-[1080px] text-sm">
        <thead className="bg-muted/60 text-xs text-muted-foreground">
          <tr>
            <th className="w-10 px-3 py-2 text-left font-medium">No.</th>
            <th className="px-3 py-2 text-left font-medium">品名</th>
            <th className="px-3 py-2 text-right font-medium">受注数量</th>
            <th className="px-3 py-2 text-right font-medium">単価・金額</th>
            <th className="px-3 py-2 text-left font-medium">納期</th>
            <th className="px-3 py-2 text-right font-medium">引当</th>
            <th className="px-3 py-2 text-right font-medium">生産中</th>
            <th className="px-3 py-2 text-right font-medium">出荷済</th>
            <th className="px-3 py-2 text-right font-medium">未手配</th>
            <th className="px-3 py-2 text-right font-medium">手配</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {order.lines.map((l, i) => {
            const product = db.products.find((p) => p.id === l.productId);
            const unit = nameById(db.units, product?.unitId);
            const f = lineFulfillment(db, l);
            const free = Math.max(0, stock.get(l.productId)?.free ?? 0);
            const need = Math.max(0, roundQty(f.remainingQty - l.allocatedQty));
            const late = !order.cancelled && f.remainingQty > 0 && l.confirmedDate < today;
            const amount = Math.floor(l.quantity * l.unitPrice + 1e-7);
            return (
              <tr key={l.id} className="align-top">
                <td className="num px-3 py-2 text-muted-foreground">{i + 1}</td>
                <td className="px-3 py-2">
                  <p>{l.itemName}</p>
                  {product && (
                    <Link href={`/masters/products/${product.id}`} className="num text-xs text-muted-foreground hover:text-primary hover:underline">
                      {product.code}
                    </Link>
                  )}
                  {l.note && <p className="text-xs text-muted-foreground">{l.note}</p>}
                </td>
                <td className="num px-3 py-2 text-right whitespace-nowrap">{formatQty(l.quantity, unit)}</td>
                <td className="num px-3 py-2 text-right whitespace-nowrap">
                  <p>{formatYen(amount)}</p>
                  <p className="text-xs text-muted-foreground">
                    @{formatYen(l.unitPrice)}・<MarginText rate={amount ? (amount - l.quantity * l.unitCost) / amount : 0} amount={amount} />
                  </p>
                </td>
                <td className="num px-3 py-2 whitespace-nowrap">
                  <p className={cn(late && "font-medium text-red-700")}>
                    {formatDate(l.confirmedDate)}
                    {late && <span className="ml-1 text-[11px]">遅延</span>}
                  </p>
                  {l.requestedDate !== l.confirmedDate && <p className="text-xs text-muted-foreground">希望 {formatDate(l.requestedDate)}</p>}
                </td>
                <td className="num px-3 py-2 text-right">{l.allocatedQty ? formatNumber(l.allocatedQty, 3) : "—"}</td>
                <td className="num px-3 py-2 text-right">{f.inProductionQty ? formatNumber(f.inProductionQty, 3) : "—"}</td>
                <td className="num px-3 py-2 text-right">{f.shippedQty ? formatNumber(f.shippedQty, 3) : "—"}</td>
                <td className={cn("num px-3 py-2 text-right", f.unarrangedQty > 0 && !order.cancelled && "font-medium text-amber-700")}>{f.unarrangedQty && !order.cancelled ? formatNumber(f.unarrangedQty, 3) : "—"}</td>
                <td className="px-3 py-1.5 text-right whitespace-nowrap">
                  {!order.cancelled && (
                    <div className="flex flex-col items-end gap-1">
                      <div className="flex gap-1">
                        {f.unarrangedQty > 0 && product?.active && (
                          <Button asChild size="xs" variant="outline">
                            <Link href={`/production/new?line=${l.id}`} aria-label={`${l.itemName}の生産指示を作成`}>
                              生産指示
                            </Link>
                          </Button>
                        )}
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          disabled={need <= 0 || free <= 0}
                          title={need <= 0 ? "出荷残はすべて引当済みです" : free <= 0 ? "出荷可能な在庫がありません" : undefined}
                          onClick={() => setDialog({ line: l, mode: "allocate" })}
                          aria-label={`${l.itemName}に在庫を引き当てる`}
                        >
                          引当
                        </Button>
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          disabled={l.allocatedQty <= 0}
                          onClick={() => setDialog({ line: l, mode: "release" })}
                          aria-label={`${l.itemName}の引当を解除する`}
                        >
                          解除
                        </Button>
                      </div>
                      <span className="num text-[11px] text-muted-foreground">出荷可能在庫 {formatQty(free, unit)}</span>
                    </div>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {dialog && <AllocationDialog order={order} line={dialog.line} mode={dialog.mode} onClose={() => setDialog(null)} />}
    </section>
  );
}

/* ───────── 操作 ───────── */

function OrderActions({ order }: { order: SalesOrder }) {
  const run = useRun();
  const canShip = useDb((db) => shippableOrders(db).some((o) => o.id === order.id));
  const router = useRouter();
  const confirm = useConfirm();

  const cancel = async () => {
    const reason = await confirm({
      title: "受注を取り消しますか？",
      description: (
        <div className="space-y-1">
          <p>{order.number} を取り消します。引当は解除され、計画中の生産指示と出荷予定も取り消します。</p>
          <p>受注の記録は「取消」として残ります。</p>
        </div>
      ),
      reason: { label: "取消理由", placeholder: "例：先方の計画変更により注文取消" },
      confirmLabel: "取り消す",
      destructive: true,
    });
    if (reason === false) return;
    const result = run(cancelSalesOrder, { id: order.id, reason });
    if (result.ok) toast.success(`受注 ${order.number} を取り消しました`);
    else toast.error(result.error);
  };

  const remove = async () => {
    const ok = await confirm({
      title: "受注を削除しますか？",
      description: `${order.number} を削除します。入力の誤りなどで登録した受注にだけ使ってください（受注番号は欠番になります）。${order.quotationId ? "元の見積は「商談中」に戻ります。" : ""}`,
      confirmLabel: "削除する",
      destructive: true,
    });
    if (!ok) return;
    const result = run(deleteSalesOrder, { id: order.id });
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    toast.success(`受注 ${order.number} を削除しました`);
    router.push("/orders");
  };

  if (order.cancelled) return null;
  return (
    <>
      {canShip && (
        <Button asChild size="sm">
          <Link href={`/shipments/new?order=${order.id}`}>
            <Truck className="size-3.5" />
            出荷予定を作る
          </Link>
        </Button>
      )}
      <Button asChild variant="outline" size="sm">
        <Link href={`/orders/${order.id}/edit`}>
          <Pencil className="size-3.5" />
          変更
        </Link>
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm">
            その他
            <ChevronDown className="size-3.5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          <DropdownMenuItem onSelect={() => void cancel()}>
            <Ban className="size-4" />
            受注を取り消す
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => void remove()}>
            <Trash2 className="size-4" />
            削除
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
