"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { ArrowLeftRight, Ban, ChevronDown, FileText, Pencil, Printer, ReceiptJapaneseYen, Truck, FileDown } from "lucide-react";
import { toast } from "sonner";
import { Callout } from "@/components/common/callout";
import { useConfirm } from "@/components/common/confirm-dialog";
import { DescriptionList, RecordMeta, RecordNotFound } from "@/components/common/detail-parts";
import { RecordTabs } from "@/components/common/record-tabs";
import { RelatedTable } from "@/components/common/related-table";
import { Stat, StatGrid } from "@/components/common/stat";
import { StatusBadge } from "@/components/common/status-badge";
import { Panel } from "@/components/dashboard/panel";
import { operationHref } from "@/components/inventory/inventory-parts";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { saveDocumentPdf } from "@/components/print/pdf-download-button";
import { useBreadcrumbLabel } from "@/hooks/use-breadcrumb-label";
import { lineAmount, roundQty, taxAmount } from "@/lib/calculations/money";
import { daysBetween } from "@/lib/dates";
import { formatDate, formatDateTime, formatQty, formatYen } from "@/lib/formatting";
import { INVENTORY_TX_TYPE, SHIPMENT_STATUS } from "@/lib/status";
import { cn } from "@/lib/utils";
import { stockOf } from "@/selectors/inventory";
import { cancelShipment, shipmentBlockers } from "@/services/shipping";
import { useDb, useDbStore, useRun, useToday } from "@/stores/db-store";
import type { Shipment } from "@/types/transactions";
import { ConfirmSaleDialog, ShipDialog } from "./shipment-dialogs";
import { ShipmentForm } from "./shipment-form";

function useShipmentFromUrl(): Shipment | undefined {
  const { id } = useParams<{ id: string }>();
  return useDb((db) => db.shipments.find((s) => s.id === id));
}

const NOT_FOUND = <RecordNotFound listHref="/shipments" listLabel="出荷一覧" noun="出荷" />;

function lastNoteReason(note: string, tag: string): string {
  const lines = note.split("\n").filter((l) => l.startsWith(`【${tag}】`));
  return lines.length ? lines[lines.length - 1]!.slice(tag.length + 2) : "";
}

export function ShipmentNewView() {
  const searchParams = useSearchParams();
  return (
    <>
      <PageHeader title="出荷予定の登録" description="受注を選ぶと、出荷できる残りの数が入ります。出荷予定を登録した後、出荷の当日に「出荷する」で在庫から出庫します。" />
      <ShipmentForm presetOrderId={searchParams.get("order")} />
    </>
  );
}

export function ShipmentEditView() {
  const shipment = useShipmentFromUrl();
  useBreadcrumbLabel(shipment?.number);
  if (!shipment) {
    return (
      <>
        <PageHeader title="出荷予定の変更" />
        {NOT_FOUND}
      </>
    );
  }
  if (shipment.state !== "planned") {
    return (
      <>
        <PageHeader title="出荷予定の変更" description={shipment.number} />
        <Callout
          tone="muted"
          title={shipment.state === "shipped" ? "出荷済みの出荷は変更できません" : "取り消した出荷は変更できません"}
          action={
            <Button asChild variant="outline" size="sm">
              <Link href={`/shipments/${shipment.id}`}>出荷の詳細へ戻る</Link>
            </Button>
          }
        >
          {shipment.state === "shipped" ? "数量を直すときは、出荷を取り消してから登録し直してください（売上確定済みなら先に売上を取り消します）。" : undefined}
        </Callout>
      </>
    );
  }
  return (
    <>
      <PageHeader title="出荷予定の変更" description={`${shipment.number}。変更の内容は変更履歴に残ります。`} />
      <ShipmentForm shipment={shipment} />
    </>
  );
}

export function ShipmentDetailView() {
  const shipment = useShipmentFromUrl();
  if (!shipment) {
    return (
      <>
        <PageHeader title="出荷詳細" />
        {NOT_FOUND}
      </>
    );
  }
  return <ShipmentDetail shipment={shipment} />;
}

type DialogKind = "ship" | "sale" | null;

function ShipmentDetail({ shipment: s }: { shipment: Shipment }) {
  useBreadcrumbLabel(s.number);
  const today = useToday();
  const searchParams = useSearchParams();
  const db = useDbStore((st) => st.db);
  // 「登録して出荷へ進む」から来たときは、出荷のダイアログを開いた状態にする
  const [dialog, setDialog] = useState<DialogKind>(() => (searchParams.get("ship") === "1" && s.state === "planned" ? "ship" : null));
  const order = db.salesOrders.find((o) => o.id === s.salesOrderId);
  const customer = db.customers.find((c) => c.id === s.customerId);
  const location = db.locations.find((l) => l.id === s.locationId);
  const sale = s.saleId ? db.sales.find((x) => x.id === s.saleId) : undefined;
  const invoice = sale?.invoiceId ? db.invoices.find((i) => i.id === sale.invoiceId) : undefined;
  const blockers = shipmentBlockers(db, s);
  const delayed = s.state === "planned" && s.plannedDate < today;
  const transactions = db.inventoryTransactions.filter((t) => t.refType === "shipment" && t.refId === s.id).sort((a, b) => b.datetime.localeCompare(a.datetime));

  const lines = s.lines.map((sl) => {
    const line = order?.lines.find((l) => l.id === sl.salesOrderLineId);
    const product = db.products.find((p) => p.id === sl.productId);
    const unit = db.units.find((u) => u.id === product?.unitId)?.name ?? "";
    return { sl, line, product, unit, amount: lineAmount(sl.quantity, line?.unitPrice ?? 0), atLocation: stockOf(db, "product", sl.productId, s.locationId) };
  });
  const subtotal = lines.reduce((sum, l) => sum + l.amount, 0);
  const tax = taxAmount(subtotal, order?.taxRate ?? db.settings.taxRate, db.settings.taxRounding);
  const quantity = roundQty(lines.reduce((sum, l) => sum + l.sl.quantity, 0));
  const unitLabel = new Set(lines.map((l) => l.unit)).size === 1 ? (lines[0]?.unit ?? "") : "";

  return (
    <div className="space-y-4">
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="num">{s.number}</span>
            <StatusBadge status={SHIPMENT_STATUS[s.state]} />
            {s.state === "shipped" && <StatusBadge status={sale ? { label: "売上確定", tone: "success" } : { label: "売上未確定", tone: "warning" }} />}
          </span>
        }
        description={
          <span className="flex flex-wrap gap-x-3">
            <span>{customer?.name}</span>
            {order && <span className="num">受注 {order.number}</span>}
          </span>
        }
        actions={<ShipmentActions shipment={s} onShip={() => setDialog("ship")} onConfirmSale={() => setDialog("sale")} />}
      />

      {s.state === "cancelled" && (
        <Callout tone="muted" title="取り消した出荷です">
          取消理由：{lastNoteReason(s.note, "取消") || "—"}
        </Callout>
      )}
      {delayed && (
        <Callout tone="danger" title={`出荷予定日（${formatDate(s.plannedDate)}）を ${daysBetween(s.plannedDate, today)}日 過ぎています`}>
          出荷したら「出荷する」で登録してください。予定日が変わったときは「変更」で直します。
        </Callout>
      )}
      {s.state === "planned" && blockers.length > 0 && (
        <Callout
          tone="warning"
          title="このままでは出荷できません"
          action={
            lines[0] && (
              <Button asChild size="sm" variant="outline">
                <Link href={operationHref("transfer", "product", lines[0].sl.productId)}>
                  <ArrowLeftRight className="size-3.5" />
                  在庫移動
                </Link>
              </Button>
            )
          }
        >
          {blockers.join("。")}
        </Callout>
      )}
      {s.state === "planned" && blockers.length === 0 && (
        <Callout
          tone="info"
          title="出荷元の在庫がそろっています"
          action={
            <Button size="sm" onClick={() => setDialog("ship")}>
              <Truck className="size-3.5" />
              出荷する
            </Button>
          }
        >
          出荷したら「出荷する」で登録すると、{location?.name ?? "出荷元"}の在庫から出庫し、受注の引当を消し込みます。
        </Callout>
      )}
      {s.state === "shipped" && !sale && (
        <Callout
          tone="warning"
          title="売上をまだ確定していません"
          action={
            <Button size="sm" onClick={() => setDialog("sale")}>
              <ReceiptJapaneseYen className="size-3.5" />
              売上を確定する
            </Button>
          }
        >
          売上を確定すると、締日の請求書に載ります。
        </Callout>
      )}

      <StatGrid>
        <Stat label="数量" value={formatQty(quantity, unitLabel)} note={`${lines.length}明細`} />
        <Stat label="金額（税抜）" value={formatYen(subtotal)} note={`消費税 ${formatYen(tax)}・税込 ${formatYen(subtotal + tax)}`} />
        <Stat label={s.shipDate ? "出荷日" : "出荷予定日"} value={formatDate(s.shipDate ?? s.plannedDate)} tone={delayed ? "danger" : "default"} note={s.shipDate ? `予定日 ${formatDate(s.plannedDate)}` : delayed ? "予定日を過ぎています" : undefined} />
        <Stat label="売上" value={sale ? sale.number : s.state === "shipped" ? "未確定" : "—"} tone={s.state === "shipped" && !sale ? "warning" : "default"} note={sale ? `売上日 ${formatDate(sale.salesDate)}・${invoice ? `請求 ${invoice.number}` : "未請求"}` : undefined} />
      </StatGrid>

      <RecordTabs
        tabs={[
          {
            value: "info",
            label: `明細（${lines.length}）`,
            content: (
              <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
                <section className="overflow-x-auto rounded-lg border bg-card" aria-label="出荷明細">
                  <table className="w-full min-w-[640px] text-sm">
                    <thead className="bg-muted/60 text-xs text-muted-foreground">
                      <tr>
                        <th className="px-3 py-2 text-left font-medium">品番</th>
                        <th className="px-3 py-2 text-left font-medium">品名</th>
                        <th className="px-3 py-2 text-left font-medium">受注の納期</th>
                        <th className="px-3 py-2 text-right font-medium">数量</th>
                        <th className="px-3 py-2 text-right font-medium">単価</th>
                        <th className="px-3 py-2 text-right font-medium">金額</th>
                        {s.state === "planned" && <th className="px-3 py-2 text-right font-medium">出荷元の在庫</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {lines.map((l) => (
                        <tr key={l.sl.id}>
                          <td className="num px-3 py-2">
                            {l.product ? (
                              <Link href={`/masters/products/${l.product.id}`} className="hover:text-primary hover:underline">
                                {l.product.code}
                              </Link>
                            ) : (
                              "—"
                            )}
                          </td>
                          <td className="px-3 py-2">{l.line?.itemName ?? l.product?.name}</td>
                          <td className="num px-3 py-2">{formatDate(l.line?.confirmedDate)}</td>
                          <td className="num px-3 py-2 text-right font-medium">{formatQty(l.sl.quantity, l.unit)}</td>
                          <td className="num px-3 py-2 text-right">{formatYen(l.line?.unitPrice ?? 0)}</td>
                          <td className="num px-3 py-2 text-right">{formatYen(l.amount)}</td>
                          {s.state === "planned" && <td className={cn("num px-3 py-2 text-right", l.atLocation < l.sl.quantity && "font-medium text-red-700")}>{formatQty(l.atLocation, l.unit)}</td>}
                        </tr>
                      ))}
                    </tbody>
                    <tfoot className="border-t bg-muted/30">
                      <tr>
                        <td colSpan={5} className="px-3 py-2 text-right text-xs text-muted-foreground">
                          小計（税抜）
                        </td>
                        <td className="num px-3 py-2 text-right font-semibold">{formatYen(subtotal)}</td>
                        {s.state === "planned" && <td />}
                      </tr>
                    </tfoot>
                  </table>
                </section>
                <Panel title="出荷の情報">
                  <div className="p-4">
                    <DescriptionList
                      columns={1}
                      items={[
                        { label: "顧客", value: customer ? <Link href={`/masters/customers/${customer.id}`} className="hover:text-primary hover:underline">{customer.name}</Link> : "—" },
                        { label: "受注", value: order ? <Link href={`/orders/${order.id}`} className="num hover:text-primary hover:underline">{order.number}</Link> : "—" },
                        { label: "客先注文番号", value: <span className="num">{order?.customerPoNumber || "—"}</span> },
                        { label: "出荷予定日", value: <span className="num">{formatDate(s.plannedDate)}</span> },
                        { label: "出荷日", value: <span className="num">{formatDate(s.shipDate) || "—"}</span> },
                        { label: "納品日", value: <span className="num">{formatDate(s.deliveryDate) || "—"}</span> },
                        { label: "納品先", value: s.deliveryPlace || "—" },
                        { label: "運送会社", value: s.carrier || "—" },
                        { label: "出荷元", value: location?.name ?? "—" },
                        { label: "売上", value: sale ? <Link href={`/sales/${sale.id}`} className="num hover:text-primary hover:underline">{sale.number}</Link> : "—" },
                        { label: "備考", value: s.note ? <span className="whitespace-pre-wrap">{s.note}</span> : "—" },
                      ]}
                    />
                    <RecordMeta record={s} className="mt-4" />
                  </div>
                </Panel>
              </div>
            ),
          },
          {
            value: "inventory",
            label: `入出庫（${transactions.length}）`,
            content: (
              <Panel title="この出荷の入出庫" description="出荷すると出庫、出荷を取り消すと戻し入れの記録が付きます">
                <RelatedTable
                  rows={transactions}
                  getKey={(t) => t.id}
                  empty="まだ出庫していません"
                  href={(t) => `/inventory/transactions?item=${t.itemId}&period=all`}
                  columns={[
                    { header: "日時", cell: (t) => <span className="num">{formatDateTime(t.datetime)}</span> },
                    { header: "種類", cell: (t) => INVENTORY_TX_TYPE[t.type].label },
                    { header: "製品", cell: (t) => <span className="line-clamp-1">{db.products.find((p) => p.id === t.itemId)?.name}</span> },
                    { header: "保管場所", cell: (t) => db.locations.find((l) => l.id === t.locationId)?.name ?? "", hideBelow: "md" },
                    { header: "数量", cell: (t) => <span className={cn("num", t.quantity < 0 ? "text-red-700" : "text-emerald-700")}>{`${t.quantity > 0 ? "+" : "−"}${Math.abs(t.quantity).toLocaleString("ja-JP")}`}</span>, align: "right" },
                  ]}
                />
              </Panel>
            ),
          },
        ]}
        history={{ entityType: "shipment", entityId: s.id }}
      />
      {dialog === "ship" && <ShipDialog shipment={s} onClose={() => setDialog(null)} />}
      {dialog === "sale" && <ConfirmSaleDialog shipment={s} onClose={() => setDialog(null)} />}
    </div>
  );
}

function ShipmentActions({ shipment: s, onShip, onConfirmSale }: { shipment: Shipment; onShip: () => void; onConfirmSale: () => void }) {
  const run = useRun();
  const confirm = useConfirm();

  const cancel = async () => {
    const reason = await confirm({
      title: "出荷を取り消しますか？",
      description:
        s.state === "shipped"
          ? `${s.number} を取り消します。出庫した製品を出荷元の在庫に戻し、受注の引当も元に戻します。`
          : `${s.number} の出荷予定を取り消します。受注の明細は出荷待ちに戻ります。`,
      reason: { label: "取消理由", placeholder: "例：客先の都合で出荷を延期" },
      confirmLabel: "取り消す",
      destructive: true,
    });
    if (reason === false) return;
    const result = run(cancelShipment, { id: s.id, reason });
    if (result.ok) toast.success(`出荷 ${s.number} を取り消しました`);
    else toast.error(result.error);
  };

  if (s.state === "cancelled") return null;
  return (
    <>
      {s.state === "planned" && (
        <Button size="sm" onClick={onShip}>
          <Truck className="size-3.5" />
          出荷する
        </Button>
      )}
      {s.state === "shipped" && !s.saleId && (
        <Button size="sm" onClick={onConfirmSale}>
          <ReceiptJapaneseYen className="size-3.5" />
          売上を確定
        </Button>
      )}
      <Button asChild variant="outline" size="sm">
        <Link href={`/print/delivery-note/${s.id}`}>
          <Printer className="size-3.5" />
          納品書
        </Link>
      </Button>
      {s.state === "planned" && (
        <Button asChild variant="outline" size="sm">
          <Link href={`/shipments/${s.id}/edit`}>
            <Pencil className="size-3.5" />
            変更
          </Link>
        </Button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm">
            その他
            <ChevronDown className="size-3.5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuItem onSelect={() => void saveDocumentPdf("delivery-note", s.id)}>
            <FileDown className="size-4" />
            納品書をPDFで保存
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem asChild>
            <Link href={`/orders/${s.salesOrderId}`}>
              <FileText className="size-4" />
              受注を見る
            </Link>
          </DropdownMenuItem>
          {s.saleId && (
            <DropdownMenuItem asChild>
              <Link href={`/sales/${s.saleId}`}>
                <ReceiptJapaneseYen className="size-4" />
                売上を見る
              </Link>
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" disabled={Boolean(s.saleId)} onSelect={() => void cancel()}>
            <Ban className="size-4" />
            {s.saleId ? "出荷を取り消す（先に売上を取消）" : "出荷を取り消す"}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
