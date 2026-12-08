"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { ArrowRightLeft, ChevronDown, Copy, FileText, Pencil, Send, Trash2, FileDown } from "lucide-react";
import { toast } from "sonner";
import { Callout } from "@/components/common/callout";
import { useConfirm } from "@/components/common/confirm-dialog";
import { DescriptionList, RecordMeta, RecordNotFound } from "@/components/common/detail-parts";
import { RecordTabs } from "@/components/common/record-tabs";
import { Stat, StatGrid } from "@/components/common/stat";
import { StatusBadge } from "@/components/common/status-badge";
import { PageHeader } from "@/components/layout/page-header";
import { nameById } from "@/components/masters/options";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { saveDocumentPdf } from "@/components/print/pdf-download-button";
import { useBreadcrumbLabel } from "@/hooks/use-breadcrumb-label";
import { calcLine, LOW_MARGIN_RATE } from "@/lib/calculations/documents";
import { daysBetween } from "@/lib/dates";
import { formatDate, formatPercent, formatQty, formatYen } from "@/lib/formatting";
import { QUOTATION_STATUS } from "@/lib/status";
import { customerOverview } from "@/selectors/masters";
import { quotationTotals } from "@/selectors/sales";
import { changeQuotationStatus, deleteQuotation, QUOTATION_STATUS_LABEL } from "@/services/sales";
import { useDb, useRun, useToday } from "@/stores/db-store";
import type { Quotation, QuotationStatus } from "@/types/transactions";
import { MarginText, TotalsSummary } from "../sales-parts";
import { ConvertQuotationDialog } from "./convert-dialog";
import { QuotationForm } from "./quotation-form";

function useQuotationFromUrl(): Quotation | undefined {
  const { id } = useParams<{ id: string }>();
  return useDb((db) => db.quotations.find((q) => q.id === id));
}

const NOT_FOUND = <RecordNotFound listHref="/quotations" listLabel="見積一覧" noun="見積" />;

export function QuotationNewView() {
  const searchParams = useSearchParams();
  const copyId = searchParams.get("copy");
  const copyFrom = useDb((db) => (copyId ? db.quotations.find((q) => q.id === copyId) : undefined));
  return (
    <>
      <PageHeader
        title="見積の新規登録"
        description={copyFrom ? `${copyFrom.number} の内容を元に作成します。見積日は今日、有効期限は30日後にしてあります。` : "顧客と明細を入力して「登録する」を押してください。"}
      />
      <QuotationForm key={copyFrom?.id ?? "new"} copyFrom={copyFrom} initialCustomerId={searchParams.get("customer")} />
    </>
  );
}

export function QuotationEditView() {
  const quotation = useQuotationFromUrl();
  const customer = useDb((db) => db.customers.find((c) => c.id === quotation?.customerId));
  useBreadcrumbLabel(quotation?.number);
  if (!quotation) {
    return (
      <>
        <PageHeader title="見積の編集" />
        {NOT_FOUND}
      </>
    );
  }
  if (quotation.status === "won" || quotation.status === "lost") {
    return (
      <>
        <PageHeader title="見積の編集" description={quotation.number} />
        <Callout
          tone="muted"
          title={quotation.status === "won" ? "受注に変換した見積は編集できません" : "失注した見積は編集できません"}
          action={
            <Button asChild variant="outline" size="sm">
              <Link href={`/quotations/${quotation.id}`}>見積の詳細へ戻る</Link>
            </Button>
          }
        >
          {quotation.status === "won" ? "内容を変えるときは、受注を変更してください。" : "内容を変えて出し直すときは、詳細画面の「複製して新規作成」を使ってください。"}
        </Callout>
      </>
    );
  }
  return (
    <>
      <PageHeader title="見積の編集" description={`${quotation.number}・${customer?.name ?? ""}`} />
      <QuotationForm quotation={quotation} />
    </>
  );
}

export function QuotationDetailView() {
  const quotation = useQuotationFromUrl();
  if (!quotation) {
    return (
      <>
        <PageHeader title="見積詳細" />
        {NOT_FOUND}
      </>
    );
  }
  return <QuotationDetail quotation={quotation} />;
}

function QuotationDetail({ quotation: q }: { quotation: Quotation }) {
  useBreadcrumbLabel(q.number);
  const today = useToday();
  const customers = useDb((db) => db.customers);
  const employees = useDb((db) => db.employees);
  const quotations = useDb((db) => db.quotations);
  const orders = useDb((db) => db.salesOrders);
  const totals = useDb((db) => quotationTotals(db).get(q.id));
  const overview = useDb((db) => customerOverview(db, q.customerId, today));
  const customer = customers.find((c) => c.id === q.customerId);
  const order = q.orderId ? orders.find((o) => o.id === q.orderId) : undefined;
  const source = q.copiedFromId ? quotations.find((x) => x.id === q.copiedFromId) : undefined;
  const copies = useMemo(() => quotations.filter((x) => x.copiedFromId === q.id), [quotations, q.id]);
  const [converting, setConverting] = useState(false);
  const days = daysBetween(today, q.validUntil);
  const open = q.status === "submitted" || q.status === "negotiating";
  // 削除した直後（一覧へ移る前）
  if (!totals) return null;

  return (
    <div className="space-y-4">
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="num">{q.number}</span>
            <StatusBadge status={QUOTATION_STATUS[q.status]} />
          </span>
        }
        description={
          <span className="flex flex-wrap gap-x-3">
            <span>{customer?.name}</span>
            <span>{q.subject}</span>
          </span>
        }
        actions={<QuotationActions quotation={q} onConvert={() => setConverting(true)} />}
      />

      {q.status === "draft" && (
        <Callout tone="info" title="作成中の見積です">
          見積書を印刷してお客様に提出したら「提出済みにする」を押してください。提出済み・商談中の見積は受注に変換できます。
        </Callout>
      )}
      {open && days >= 0 && days <= 7 && (
        <Callout tone="warning" title={days === 0 ? "有効期限は今日までです" : `有効期限まであと${days}日です`}>
          期限を過ぎると「期限切れ」になります。延長する場合は「編集」で有効期限を変えてください。
        </Callout>
      )}
      {q.status === "expired" && (
        <Callout
          tone="warning"
          title={`有効期限（${formatDate(q.validUntil)}）を過ぎたため、期限切れになりました`}
          action={
            <Button asChild size="sm" variant="outline">
              <Link href={`/quotations/${q.id}/edit`}>有効期限を延ばす</Link>
            </Button>
          }
        >
          有効期限を今日以降に延ばして保存すると、商談中に戻ります。
        </Callout>
      )}
      {q.status === "lost" && (
        <Callout tone="muted" title="失注した見積です">
          失注理由：{q.lostReason || "（未入力）"}
        </Callout>
      )}
      {q.status === "won" && order && (
        <Callout
          tone="success"
          title={`受注 ${order.number} に変換しました`}
          action={
            <Button asChild size="sm" variant="outline">
              <Link href={`/orders/${order.id}`}>受注を見る</Link>
            </Button>
          }
        >
          受注日 {formatDate(order.orderDate)}
          {order.customerPoNumber && `・客先注文番号 ${order.customerPoNumber}`}
        </Callout>
      )}

      <StatGrid>
        <Stat label="見積金額（税込）" value={formatYen(totals.total)} note={`税抜 ${formatYen(totals.subtotal)}・消費税 ${formatYen(totals.tax)}`} />
        <Stat
          label="粗利"
          value={formatYen(totals.grossProfit)}
          tone={totals.marginRate < 0 ? "danger" : totals.marginRate < LOW_MARGIN_RATE ? "warning" : "default"}
          note={`粗利率 ${formatPercent(totals.marginRate)}・原価 ${formatYen(totals.costTotal)}`}
        />
        <Stat
          label="有効期限"
          value={formatDate(q.validUntil)}
          tone={open && days <= 7 ? "warning" : "default"}
          note={q.status === "won" ? "受注済み" : open ? (days >= 0 ? `あと${days}日` : "期限を過ぎています") : QUOTATION_STATUS_LABEL[q.status]}
        />
        <Stat
          label="顧客の与信の残り"
          value={customer && customer.creditLimit > 0 ? formatYen(overview.creditRemaining) : "未設定"}
          tone={overview.creditRemaining < 0 && (customer?.creditLimit ?? 0) > 0 ? "danger" : "default"}
          note={customer && customer.creditLimit > 0 ? `限度額 ${formatYen(customer.creditLimit)}（売掛金＋受注残で計算）` : "与信限度額が設定されていません"}
        />
      </StatGrid>

      <RecordTabs
        history={{ entityType: "quotation", entityId: q.id }}
        tabs={[
          {
            value: "content",
            label: `見積の内容（明細 ${q.lines.length}行）`,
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
                        { label: "件名", value: q.subject },
                        { label: "担当営業", value: nameById(employees, q.salesRepId) },
                        { label: "見積日", value: <span className="num">{formatDate(q.issueDate)}</span> },
                        { label: "有効期限", value: <span className="num">{formatDate(q.validUntil)}</span> },
                        { label: "納期条件", value: q.deliveryTerms },
                        { label: "受渡場所", value: q.deliveryPlace },
                        { label: "支払条件", value: q.paymentTerms },
                        {
                          label: "受注",
                          value: order ? (
                            <Link href={`/orders/${order.id}`} className="num text-primary hover:underline">
                              {order.number}
                            </Link>
                          ) : (
                            ""
                          ),
                        },
                        {
                          label: "複製元の見積",
                          value: source ? (
                            <Link href={`/quotations/${source.id}`} className="num text-primary hover:underline">
                              {source.number}
                            </Link>
                          ) : (
                            ""
                          ),
                        },
                        {
                          label: "この見積から複製した見積",
                          value: copies.length ? (
                            <span className="flex flex-wrap gap-x-2">
                              {copies.map((c) => (
                                <Link key={c.id} href={`/quotations/${c.id}`} className="num text-primary hover:underline">
                                  {c.number}
                                </Link>
                              ))}
                            </span>
                          ) : (
                            ""
                          ),
                        },
                        ...(q.status === "lost" ? [{ label: "失注理由", value: q.lostReason }] : []),
                        { label: "備考", value: q.note ? <span className="whitespace-pre-wrap">{q.note}</span> : "", wide: true },
                      ]}
                    />
                  </div>
                  <div className="border-t px-4 py-2.5">
                    <RecordMeta record={q} />
                  </div>
                </section>
                <div className="grid grid-cols-1 gap-4 xl:grid-cols-4">
                  <QuotationLinesTable quotation={q} className="xl:col-span-3" />
                  <TotalsSummary totals={totals} taxRate={q.taxRate} className="self-start" />
                </div>
              </div>
            ),
          },
        ]}
      />

      {converting && <ConvertQuotationDialog quotation={q} onClose={() => setConverting(false)} />}
    </div>
  );
}

function QuotationLinesTable({ quotation, className }: { quotation: Quotation; className?: string }) {
  const products = useDb((db) => db.products);
  const units = useDb((db) => db.units);
  return (
    <section aria-label="明細" className={className}>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full min-w-[820px] text-sm">
          <thead className="bg-muted/60 text-xs text-muted-foreground">
            <tr>
              <th className="w-10 px-3 py-2 text-left font-medium">No.</th>
              <th className="px-3 py-2 text-left font-medium">品名・仕様</th>
              <th className="px-3 py-2 text-right font-medium">数量</th>
              <th className="px-3 py-2 text-right font-medium">単価</th>
              <th className="px-3 py-2 text-right font-medium">金額</th>
              <th className="px-3 py-2 text-right font-medium">原価</th>
              <th className="px-3 py-2 text-right font-medium">粗利率</th>
              <th className="px-3 py-2 text-left font-medium">摘要</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {quotation.lines.map((l, i) => {
              const product = products.find((p) => p.id === l.productId);
              const calc = calcLine(l);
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
                  </td>
                  <td className="num px-3 py-2 text-right whitespace-nowrap">{formatQty(l.quantity, nameById(units, product?.unitId))}</td>
                  <td className="num px-3 py-2 text-right">{formatYen(l.unitPrice)}</td>
                  <td className="num px-3 py-2 text-right font-medium">{formatYen(calc.amount)}</td>
                  <td className="num px-3 py-2 text-right text-muted-foreground">{formatYen(calc.cost)}</td>
                  <td className="px-3 py-2 text-right">
                    <MarginText rate={calc.marginRate} amount={calc.amount} />
                  </td>
                  <td className="px-3 py-2 text-xs text-muted-foreground">{l.note}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/* ───────── 操作 ───────── */

const STATUS_ACTION: Partial<Record<QuotationStatus, string>> = {
  submitted: "提出済みにする",
  negotiating: "商談中にする",
  draft: "作成中に戻す",
  lost: "失注にする",
};

function QuotationActions({ quotation: q, onConvert }: { quotation: Quotation; onConvert: () => void }) {
  const run = useRun();
  const router = useRouter();
  const confirm = useConfirm();
  const today = useToday();
  const canConvert = (q.status === "submitted" || q.status === "negotiating") && !q.orderId;
  const editable = q.status !== "won" && q.status !== "lost";
  const expiredValidity = q.validUntil < today;

  const changeStatus = async (status: QuotationStatus) => {
    let lostReason: string | undefined;
    if (status === "lost") {
      const reason = await confirm({
        title: "失注にしますか？",
        description: `${q.number}（${q.subject}）を失注にします。理由は今後の見積の参考になります。`,
        reason: { label: "失注理由", placeholder: "例：価格（他社の見積が約5%安かった）" },
        confirmLabel: "失注にする",
      });
      if (reason === false) return;
      lostReason = reason;
    }
    const result = run(changeQuotationStatus, { id: q.id, status, lostReason });
    if (result.ok) toast.success(`${q.number} を「${QUOTATION_STATUS_LABEL[status]}」にしました`);
    else toast.error(result.error);
  };

  const remove = async () => {
    const ok = await confirm({
      title: "見積を削除しますか？",
      description: `${q.number}（${q.subject}）を削除します。見積番号は欠番になり、元に戻せません。`,
      confirmLabel: "削除する",
      destructive: true,
    });
    if (!ok) return;
    const result = run(deleteQuotation, { id: q.id });
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    toast.success(`見積 ${q.number} を削除しました`);
    router.push("/quotations");
  };

  // その他のメニューに出すステータスの変更（主なボタンにあるものは除く）
  const menuStatuses: QuotationStatus[] = (() => {
    switch (q.status) {
      case "submitted":
        return ["negotiating", "draft", "lost"];
      case "negotiating":
        return ["lost"];
      case "expired":
        return ["lost"];
      case "lost":
        return expiredValidity ? [] : ["negotiating"];
      default:
        return [];
    }
  })();

  return (
    <>
      {canConvert && (
        <Button size="sm" onClick={onConvert}>
          <ArrowRightLeft className="size-4" />
          受注に変換
        </Button>
      )}
      {q.status === "draft" && (
        <Button size="sm" onClick={() => void changeStatus("submitted")}>
          <Send className="size-4" />
          提出済みにする
        </Button>
      )}
      {editable && (
        <Button asChild variant="outline" size="sm">
          <Link href={`/quotations/${q.id}/edit`}>
            <Pencil className="size-3.5" />
            編集
          </Link>
        </Button>
      )}
      <Button asChild variant="outline" size="sm">
        <Link href={`/print/quotation/${q.id}`}>
          <FileText className="size-3.5" />
          見積書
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
          <DropdownMenuItem onSelect={() => void saveDocumentPdf("quotation", q.id)}>
            <FileDown className="size-4" />
            見積書をPDFで保存
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {menuStatuses.map((s) => (
            <DropdownMenuItem key={s} onSelect={() => void changeStatus(s)}>
              {s === "negotiating" && q.status === "lost" ? "商談を再開する" : STATUS_ACTION[s]}
            </DropdownMenuItem>
          ))}
          {menuStatuses.length > 0 && <DropdownMenuSeparator />}
          <DropdownMenuItem asChild>
            <Link href={`/quotations/new?copy=${q.id}`}>
              <Copy className="size-4" />
              複製して新規作成
            </Link>
          </DropdownMenuItem>
          {!q.orderId && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => void remove()}>
                <Trash2 className="size-4" />
                削除
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
