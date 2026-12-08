"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { Ban, ChevronDown, Printer, Users, Wallet, FileDown } from "lucide-react";
import { toast } from "sonner";
import { Callout } from "@/components/common/callout";
import { useConfirm } from "@/components/common/confirm-dialog";
import { DescriptionList, RecordMeta, RecordNotFound } from "@/components/common/detail-parts";
import { RecordTabs } from "@/components/common/record-tabs";
import { RelatedTable } from "@/components/common/related-table";
import { Stat, StatGrid } from "@/components/common/stat";
import { Panel } from "@/components/dashboard/panel";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { saveDocumentPdf } from "@/components/print/pdf-download-button";
import { useBreadcrumbLabel } from "@/hooks/use-breadcrumb-label";
import { describePaymentTerm } from "@/lib/calculations/payment-terms";
import { formatDate, formatYen } from "@/lib/formatting";
import { invoiceRows, type InvoiceRow } from "@/selectors/billing-views";
import { cancelInvoice } from "@/services/billing";
import { useDb, useDbStore, useRun, useToday } from "@/stores/db-store";
import { InvoiceStatusBadges } from "./invoice-list";

export function InvoiceDetailView() {
  const { id } = useParams<{ id: string }>();
  const today = useToday();
  const row = useDb((db) => invoiceRows(db, today).find((r) => r.invoice.id === id));
  if (!row) {
    return (
      <>
        <PageHeader title="請求の詳細" />
        <RecordNotFound listHref="/invoices" listLabel="請求一覧" noun="請求" />
      </>
    );
  }
  return <InvoiceDetail row={row} />;
}

function lastReason(note: string): string {
  const lines = note.split("\n").filter((l) => l.startsWith("【取消】"));
  return lines.length ? lines[lines.length - 1]!.slice(4) : "";
}

function InvoiceDetail({ row }: { row: InvoiceRow }) {
  const inv = row.invoice;
  useBreadcrumbLabel(inv.number);
  const db = useDbStore((s) => s.db);
  const customer = db.customers.find((c) => c.id === inv.customerId);
  const term = db.paymentTerms.find((t) => t.id === customer?.paymentTermId);
  const sales = inv.saleIds.map((sid) => db.sales.find((s) => s.id === sid)).filter((s): s is NonNullable<typeof s> => Boolean(s));
  const cancelled = inv.state === "cancelled";
  const note = inv.note
    .split("\n")
    .filter((l) => !l.startsWith("【取消】"))
    .join("\n");

  return (
    <div className="space-y-4">
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="num">{inv.number}</span>
            <InvoiceStatusBadges row={row} />
          </span>
        }
        description={
          <span className="flex flex-wrap gap-x-3">
            <span>{customer?.name}</span>
            <span className="num">請求日 {formatDate(inv.issueDate)}</span>
            <span className="num">締日 {formatDate(inv.closingDate)}</span>
          </span>
        }
        actions={<InvoiceActions row={row} />}
      />
      {cancelled ? (
        <Callout tone="muted" title="取り消した請求です">
          {lastReason(inv.note) ? `理由：${lastReason(inv.note)}。` : ""}対象だった売上は未請求に戻っています。
        </Callout>
      ) : row.overdue ? (
        <Callout
          tone="danger"
          title={`支払期限（${formatDate(inv.dueDate)}）を ${row.overdueDays}日 過ぎています`}
        >
          残高 {formatYen(row.balance)} が未入金です。入金があれば登録して消し込み、なければ顧客へ確認してください。
        </Callout>
      ) : row.status === "paid" ? (
        <Callout tone="success" title={`入金済みです（${formatDate(row.lastPaidAt)}）`}>
          請求額 {formatYen(inv.total)} をすべて消し込んでいます。
        </Callout>
      ) : row.status === "partially_paid" ? (
        <Callout tone="warning" title={`一部入金です（残高 ${formatYen(row.balance)}）`}>
          残りの入金があったら「入金を登録」で消し込みます。
        </Callout>
      ) : null}
      <StatGrid>
        <Stat label="請求額（税込）" value={formatYen(inv.total)} note={`税抜 ${formatYen(inv.subtotal)}・消費税 ${formatYen(inv.tax)}`} />
        <Stat label="入金済み" value={formatYen(row.paid)} note={`${row.payments.length}件の入金`} />
        <Stat label="残高" value={formatYen(row.balance)} tone={row.overdue ? "danger" : row.balance > 0 ? "warning" : "default"} note={row.balance > 0 ? "未入金の額" : "残高はありません"} />
        <Stat label="支払期限" value={formatDate(inv.dueDate)} tone={row.overdue ? "danger" : "default"} note={term ? describePaymentTerm(term) : undefined} />
      </StatGrid>
      <RecordTabs
        tabs={[
          {
            value: "sales",
            label: `対象の売上（${sales.length}）`,
            content: (
              <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
                <section className="overflow-x-auto rounded-lg border bg-card" aria-label="対象の売上">
                  <table className="w-full min-w-[680px] text-sm">
                    <thead className="bg-muted/60 text-xs text-muted-foreground">
                      <tr>
                        <th className="px-3 py-2 text-left font-medium">売上番号</th>
                        <th className="px-3 py-2 text-left font-medium">売上日</th>
                        <th className="px-3 py-2 text-left font-medium">出荷番号</th>
                        <th className="px-3 py-2 text-left font-medium">品名</th>
                        <th className="px-3 py-2 text-right font-medium">税抜金額</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {sales.map((s) => {
                        const shipment = db.shipments.find((sh) => sh.id === s.shipmentId);
                        return (
                          <tr key={s.id}>
                            <td className="num px-3 py-2">
                              <Link href={`/sales/${s.id}`} className="hover:text-primary hover:underline">
                                {s.number}
                              </Link>
                            </td>
                            <td className="num px-3 py-2">{formatDate(s.salesDate)}</td>
                            <td className="num px-3 py-2">
                              {shipment ? (
                                <Link href={`/shipments/${shipment.id}`} className="hover:text-primary hover:underline">
                                  {shipment.number}
                                </Link>
                              ) : (
                                "—"
                              )}
                            </td>
                            <td className="px-3 py-2">
                              <span className="line-clamp-1 text-muted-foreground">{s.lines.map((l) => l.itemName).join("・")}</span>
                            </td>
                            <td className="num px-3 py-2 text-right">{formatYen(s.subtotal)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot className="border-t bg-muted/30 text-sm">
                      <tr>
                        <td colSpan={4} className="px-3 py-1.5 text-right text-xs text-muted-foreground">
                          小計（税抜）
                        </td>
                        <td className="num px-3 py-1.5 text-right">{formatYen(inv.subtotal)}</td>
                      </tr>
                      <tr>
                        <td colSpan={4} className="px-3 py-1.5 text-right text-xs text-muted-foreground">
                          消費税（{inv.taxRate}%・請求書ごとに計算）
                        </td>
                        <td className="num px-3 py-1.5 text-right">{formatYen(inv.tax)}</td>
                      </tr>
                      <tr>
                        <td colSpan={4} className="px-3 py-1.5 text-right text-xs text-muted-foreground">
                          請求額（税込）
                        </td>
                        <td className="num px-3 py-1.5 text-right font-semibold">{formatYen(inv.total)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </section>
                <Panel title="請求の情報">
                  <div className="p-4">
                    <DescriptionList
                      columns={1}
                      items={[
                        { label: "顧客", value: customer ? <Link href={`/masters/customers/${customer.id}`} className="hover:text-primary hover:underline">{customer.name}</Link> : "—" },
                        { label: "請求日", value: <span className="num">{formatDate(inv.issueDate)}</span> },
                        { label: "締日", value: <span className="num">{formatDate(inv.closingDate)}</span> },
                        { label: "支払期限", value: <span className="num">{formatDate(inv.dueDate)}</span> },
                        { label: "支払条件", value: term ? `${describePaymentTerm(term)}（${term.method}）` : "—" },
                        { label: "税率", value: `${inv.taxRate}%` },
                        { label: "備考", value: note ? <span className="whitespace-pre-wrap">{note}</span> : "—" },
                      ]}
                    />
                    <RecordMeta record={inv} className="mt-4" />
                  </div>
                </Panel>
              </div>
            ),
          },
          {
            value: "payments",
            label: `入金（${row.payments.length}）`,
            content: (
              <Panel title="この請求に消し込んだ入金" description="入金の登録・変更で消込を変えると、この一覧と残高に反映されます">
                <RelatedTable
                  rows={row.payments}
                  getKey={(p) => p.paymentId}
                  empty="まだ入金を消し込んでいません"
                  href={(p) => `/payments/${p.paymentId}`}
                  columns={[
                    { header: "入金番号", cell: (p) => <span className="num">{p.number}</span> },
                    { header: "入金日", cell: (p) => <span className="num">{formatDate(p.date)}</span> },
                    { header: "消込額", cell: (p) => <span className="num">{formatYen(p.amount)}</span>, align: "right" },
                  ]}
                />
              </Panel>
            ),
          },
        ]}
        history={{ entityType: "invoice", entityId: inv.id }}
      />
    </div>
  );
}

function InvoiceActions({ row }: { row: InvoiceRow }) {
  const inv = row.invoice;
  const run = useRun();
  const confirm = useConfirm();
  if (inv.state === "cancelled") return null;

  const cancel = async () => {
    const reason = await confirm({
      title: "請求を取り消しますか？",
      description: `${inv.number}（${formatYen(inv.total)}）を取り消します。対象の売上 ${inv.saleIds.length}件 は未請求に戻り、請求書を作り直せます。`,
      reason: { label: "取消理由", placeholder: "例：宛先の部署名の誤り" },
      confirmLabel: "取り消す",
      destructive: true,
    });
    if (reason === false) return;
    const result = run(cancelInvoice, { id: inv.id, reason });
    if (result.ok) toast.success(`請求 ${inv.number} を取り消しました`);
    else toast.error(result.error);
  };

  return (
    <>
      {row.balance > 0 && (
        <Button asChild size="sm">
          <Link href={`/payments/new?customer=${inv.customerId}&invoice=${inv.id}`}>
            <Wallet className="size-3.5" />
            入金を登録
          </Link>
        </Button>
      )}
      <Button asChild variant="outline" size="sm">
        <Link href={`/print/invoice/${inv.id}`}>
          <Printer className="size-3.5" />
          請求書
        </Link>
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm">
            その他
            <ChevronDown className="size-3.5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuItem onSelect={() => void saveDocumentPdf("invoice", inv.id)}>
            <FileDown className="size-4" />
            請求書をPDFで保存
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem asChild>
            <Link href={`/masters/customers/${inv.customerId}`}>
              <Users className="size-4" />
              顧客を見る
            </Link>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" disabled={row.paid > 0} onSelect={() => void cancel()}>
            <Ban className="size-4" />
            {row.paid > 0 ? "請求を取り消す（先に消込を外す）" : "請求を取り消す"}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
