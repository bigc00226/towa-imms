"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { Ban, FileText, Truck } from "lucide-react";
import { toast } from "sonner";
import { Callout } from "@/components/common/callout";
import { useConfirm } from "@/components/common/confirm-dialog";
import { DescriptionList, RecordMeta, RecordNotFound } from "@/components/common/detail-parts";
import { RecordTabs } from "@/components/common/record-tabs";
import { Stat, StatGrid } from "@/components/common/stat";
import { StatusBadge } from "@/components/common/status-badge";
import { Panel } from "@/components/dashboard/panel";
import { PageHeader } from "@/components/layout/page-header";
import { MarginText } from "@/components/sales/sales-parts";
import { Button } from "@/components/ui/button";
import { useBreadcrumbLabel } from "@/hooks/use-breadcrumb-label";
import { lineAmount, marginRate, taxAmount } from "@/lib/calculations/money";
import { formatDate, formatNumber, formatPercent, formatQty, formatYen } from "@/lib/formatting";
import { SALE_BILLING } from "@/lib/status";
import { saleCost } from "@/selectors/shipping-views";
import { cancelSale } from "@/services/shipping";
import { useDb, useDbStore, useRun } from "@/stores/db-store";
import type { Sale } from "@/types/transactions";

export function SaleDetailView() {
  const { id } = useParams<{ id: string }>();
  const sale = useDb((db) => db.sales.find((s) => s.id === id));
  if (!sale) {
    return (
      <>
        <PageHeader title="売上詳細" />
        <RecordNotFound listHref="/sales" listLabel="売上一覧" noun="売上" />
        <p className="mt-3 text-center text-xs text-muted-foreground">取り消した売上は一覧から外れます。取消の記録は出荷の変更履歴に残っています。</p>
      </>
    );
  }
  return <SaleDetail sale={sale} />;
}

function SaleDetail({ sale }: { sale: Sale }) {
  useBreadcrumbLabel(sale.number);
  const run = useRun();
  const router = useRouter();
  const confirm = useConfirm();
  const db = useDbStore((s) => s.db);
  const customer = db.customers.find((c) => c.id === sale.customerId);
  const order = db.salesOrders.find((o) => o.id === sale.salesOrderId);
  const shipment = db.shipments.find((s) => s.id === sale.shipmentId);
  const invoice = sale.invoiceId ? db.invoices.find((i) => i.id === sale.invoiceId) : undefined;
  const rep = order?.salesRepId ? db.employees.find((e) => e.id === order.salesRepId) : undefined;
  const tax = taxAmount(sale.subtotal, sale.taxRate, db.settings.taxRounding);
  const cost = saleCost(sale);
  const gross = sale.subtotal - cost;

  const cancel = async () => {
    const reason = await confirm({
      title: "売上を取り消しますか？",
      description: `${sale.number}（税抜 ${formatYen(sale.subtotal)}）を取り消します。出荷 ${shipment?.number ?? ""} は「売上未確定」に戻り、売上日を直して確定し直せます。`,
      reason: { label: "取消理由", placeholder: "例：売上日の誤り" },
      confirmLabel: "取り消す",
      destructive: true,
    });
    if (reason === false) return;
    const result = run(cancelSale, { id: sale.id, reason });
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    toast.success(`売上 ${sale.number} を取り消しました`);
    router.push(shipment ? `/shipments/${shipment.id}` : "/sales");
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="num">{sale.number}</span>
            <StatusBadge status={invoice ? SALE_BILLING.billed : SALE_BILLING.unbilled} />
          </span>
        }
        description={
          <span className="flex flex-wrap gap-x-3">
            <span>{customer?.name}</span>
            <span className="num">売上日 {formatDate(sale.salesDate)}</span>
          </span>
        }
        actions={
          <>
            {shipment && (
              <Button asChild variant="outline" size="sm">
                <Link href={`/shipments/${shipment.id}`}>
                  <Truck className="size-3.5" />
                  出荷を見る
                </Link>
              </Button>
            )}
            {invoice ? (
              <Button asChild variant="outline" size="sm">
                <Link href={`/invoices/${invoice.id}`}>
                  <FileText className="size-3.5" />
                  請求書を見る
                </Link>
              </Button>
            ) : (
              <Button variant="outline" size="sm" onClick={() => void cancel()}>
                <Ban className="size-3.5" />
                売上を取り消す
              </Button>
            )}
          </>
        }
      />
      {invoice ? (
        <Callout tone="success" title={`請求書 ${invoice.number}（締日 ${formatDate(invoice.closingDate)}）に載っています`}>
          この売上を直すときは、先に請求書を取り消してください。
        </Callout>
      ) : (
        <Callout tone="info" title="まだ請求書に載っていません">
          顧客の締日に請求書を作ると、この売上が載ります。売上日や数量の誤りは、売上を取り消して確定し直します。
        </Callout>
      )}
      <StatGrid>
        <Stat label="税抜金額" value={formatYen(sale.subtotal)} note={`${sale.lines.length}明細`} />
        <Stat label="消費税" value={formatYen(tax)} note={`税率 ${sale.taxRate}%`} />
        <Stat label="税込金額" value={formatYen(sale.subtotal + tax)} />
        <Stat label="粗利" value={formatYen(gross)} tone={gross < 0 ? "danger" : "default"} note={`粗利率 ${formatPercent(marginRate(sale.subtotal, cost))}（原価 ${formatYen(cost)}）`} />
      </StatGrid>
      <RecordTabs
        tabs={[
          {
            value: "lines",
            label: `明細（${sale.lines.length}）`,
            content: (
              <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
                <section className="overflow-x-auto rounded-lg border bg-card" aria-label="売上明細">
                  <table className="w-full min-w-[720px] text-sm">
                    <thead className="bg-muted/60 text-xs text-muted-foreground">
                      <tr>
                        <th className="px-3 py-2 text-left font-medium">品番</th>
                        <th className="px-3 py-2 text-left font-medium">品名</th>
                        <th className="px-3 py-2 text-right font-medium">数量</th>
                        <th className="px-3 py-2 text-right font-medium">単価</th>
                        <th className="px-3 py-2 text-right font-medium">金額</th>
                        <th className="px-3 py-2 text-right font-medium">原価</th>
                        <th className="px-3 py-2 text-right font-medium">粗利率</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {sale.lines.map((l) => {
                        const product = db.products.find((p) => p.id === l.productId);
                        const unit = db.units.find((u) => u.id === product?.unitId)?.name ?? "";
                        const lineCost = lineAmount(l.quantity, l.unitCost);
                        return (
                          <tr key={l.id}>
                            <td className="num px-3 py-2">
                              {product ? (
                                <Link href={`/masters/products/${product.id}`} className="hover:text-primary hover:underline">
                                  {product.code}
                                </Link>
                              ) : (
                                "—"
                              )}
                            </td>
                            <td className="px-3 py-2">{l.itemName}</td>
                            <td className="num px-3 py-2 text-right">{formatQty(l.quantity, unit)}</td>
                            <td className="num px-3 py-2 text-right">{formatYen(l.unitPrice)}</td>
                            <td className="num px-3 py-2 text-right font-medium">{formatYen(l.amount)}</td>
                            <td className="num px-3 py-2 text-right text-muted-foreground">{formatYen(lineCost)}</td>
                            <td className="px-3 py-2 text-right">
                              <MarginText rate={marginRate(l.amount, lineCost)} amount={l.amount} />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot className="border-t bg-muted/30 text-sm">
                      <tr>
                        <td colSpan={4} className="px-3 py-1.5 text-right text-xs text-muted-foreground">
                          小計（税抜）
                        </td>
                        <td className="num px-3 py-1.5 text-right font-semibold">{formatYen(sale.subtotal)}</td>
                        <td className="num px-3 py-1.5 text-right text-muted-foreground">{formatYen(cost)}</td>
                        <td />
                      </tr>
                      <tr>
                        <td colSpan={4} className="px-3 py-1.5 text-right text-xs text-muted-foreground">
                          消費税（{sale.taxRate}%）
                        </td>
                        <td className="num px-3 py-1.5 text-right">{formatYen(tax)}</td>
                        <td colSpan={2} />
                      </tr>
                      <tr>
                        <td colSpan={4} className="px-3 py-1.5 text-right text-xs text-muted-foreground">
                          合計（税込）
                        </td>
                        <td className="num px-3 py-1.5 text-right font-semibold">{formatYen(sale.subtotal + tax)}</td>
                        <td colSpan={2} />
                      </tr>
                    </tfoot>
                  </table>
                </section>
                <Panel title="売上の情報">
                  <div className="p-4">
                    <DescriptionList
                      columns={1}
                      items={[
                        { label: "顧客", value: customer ? <Link href={`/masters/customers/${customer.id}`} className="hover:text-primary hover:underline">{customer.name}</Link> : "—" },
                        { label: "売上日", value: <span className="num">{formatDate(sale.salesDate)}</span> },
                        { label: "受注", value: order ? <Link href={`/orders/${order.id}`} className="num hover:text-primary hover:underline">{order.number}</Link> : "—" },
                        { label: "出荷", value: shipment ? <Link href={`/shipments/${shipment.id}`} className="num hover:text-primary hover:underline">{shipment.number}</Link> : "—" },
                        { label: "出荷日・納品日", value: <span className="num">{formatDate(shipment?.shipDate) || "—"}・{formatDate(shipment?.deliveryDate) || "—"}</span> },
                        { label: "請求", value: invoice ? <Link href={`/invoices/${invoice.id}`} className="num hover:text-primary hover:underline">{invoice.number}</Link> : "未請求" },
                        { label: "営業担当", value: rep?.name ?? "—" },
                        { label: "数量の合計", value: <span className="num">{formatNumber(sale.lines.reduce((s, l) => s + l.quantity, 0), 3)}</span> },
                      ]}
                    />
                    <RecordMeta record={sale} className="mt-4" />
                  </div>
                </Panel>
              </div>
            ),
          },
        ]}
        history={{ entityType: "sale", entityId: sale.id }}
      />
    </div>
  );
}
