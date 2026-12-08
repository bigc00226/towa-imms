"use client";

import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { ChevronDown, ListChecks, Pencil, Trash2, Users } from "lucide-react";
import { toast } from "sonner";
import { Callout } from "@/components/common/callout";
import { useConfirm } from "@/components/common/confirm-dialog";
import { DescriptionList, RecordMeta, RecordNotFound } from "@/components/common/detail-parts";
import { RecordTabs } from "@/components/common/record-tabs";
import { Stat, StatGrid } from "@/components/common/stat";
import { StatusBadge } from "@/components/common/status-badge";
import { Panel } from "@/components/dashboard/panel";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useBreadcrumbLabel } from "@/hooks/use-breadcrumb-label";
import { formatDate, formatYen } from "@/lib/formatting";
import { PAYMENT_ALLOCATION } from "@/lib/status";
import { cn } from "@/lib/utils";
import { invoiceBalance, paidAmountOf, unallocatedOf } from "@/selectors/billing";
import { openInvoicesOf } from "@/selectors/billing-views";
import { deletePayment, updatePaymentAllocations } from "@/services/billing";
import { useDb, useDbStore, useRun, useToday } from "@/stores/db-store";
import type { PaymentAllocation } from "@/types/transactions";
import type { Payment } from "@/types/transactions";
import { PaymentForm } from "./payment-form";

function usePaymentFromUrl(): Payment | undefined {
  const { id } = useParams<{ id: string }>();
  return useDb((db) => db.payments.find((p) => p.id === id));
}

const NOT_FOUND = <RecordNotFound listHref="/payments" listLabel="入金一覧" noun="入金" />;

export function PaymentNewView() {
  const searchParams = useSearchParams();
  return (
    <>
      <PageHeader title="入金の登録" description="顧客を選ぶと残高のある請求が出ます。消込額を入れるか「期限の古い順に消し込む」を押して、請求に消し込みます。" />
      <PaymentForm presetCustomerId={searchParams.get("customer")} presetInvoiceId={searchParams.get("invoice")} />
    </>
  );
}

export function PaymentEditView() {
  const payment = usePaymentFromUrl();
  useBreadcrumbLabel(payment?.number);
  if (!payment) {
    return (
      <>
        <PageHeader title="入金の変更" />
        {NOT_FOUND}
      </>
    );
  }
  return (
    <>
      <PageHeader title="入金の変更" description={`${payment.number}：入金日・金額・消込を変更できます。`} />
      <PaymentForm payment={payment} />
    </>
  );
}

export function PaymentDetailView() {
  const payment = usePaymentFromUrl();
  if (!payment) {
    return (
      <>
        <PageHeader title="入金の詳細" />
        {NOT_FOUND}
      </>
    );
  }
  return <PaymentDetail payment={payment} />;
}

function PaymentDetail({ payment: p }: { payment: Payment }) {
  useBreadcrumbLabel(p.number);
  const run = useRun();
  const today = useToday();
  const db = useDbStore((s) => s.db);
  const customer = db.customers.find((c) => c.id === p.customerId);
  const allocated = p.allocations.reduce((s, a) => s + a.amount, 0);
  const unallocated = unallocatedOf(p);
  const open = openInvoicesOf(db, p.customerId, today, p);
  // この入金でまだ消し込める請求（残高 − この入金の消込額 > 0）
  const room = open.map((o) => ({ o, room: o.balance - (p.allocations.find((a) => a.invoiceId === o.invoice.id)?.amount ?? 0) })).filter((x) => x.room > 0);

  /** 未消込の額を、支払期限の古い請求から消し込む */
  const allocateRest = () => {
    let remaining = unallocated;
    const next: PaymentAllocation[] = p.allocations.map((a) => ({ ...a }));
    for (const { o, room: r } of room) {
      if (remaining <= 0) break;
      const take = Math.min(r, remaining);
      const existing = next.find((a) => a.invoiceId === o.invoice.id);
      if (existing) existing.amount += take;
      else next.push({ invoiceId: o.invoice.id, amount: take });
      remaining -= take;
    }
    const result = run(updatePaymentAllocations, { paymentId: p.id, allocations: next });
    if (result.ok) toast.success(`未消込の ${formatYen(unallocated - remaining)} を請求に消し込みました`);
    else toast.error(result.error);
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="num">{p.number}</span>
            <StatusBadge status={unallocated > 0 ? PAYMENT_ALLOCATION.partial : PAYMENT_ALLOCATION.done} />
          </span>
        }
        description={
          <span className="flex flex-wrap gap-x-3">
            <span>{customer?.name}</span>
            <span className="num">入金日 {formatDate(p.date)}</span>
          </span>
        }
        actions={<PaymentActions payment={p} />}
      />
      {unallocated > 0 &&
        (room.length > 0 ? (
          <Callout
            tone="warning"
            title={`未消込の入金が ${formatYen(unallocated)} あります`}
            action={
              <Button size="sm" onClick={allocateRest}>
                <ListChecks className="size-3.5" />
                期限の古い請求に消し込む
              </Button>
            }
          >
            この顧客には残高のある請求が {room.length}件 あります（{room.map((x) => x.o.invoice.number).join("・")}）。
          </Callout>
        ) : (
          <Callout tone="info" title={`未消込の入金が ${formatYen(unallocated)} あります`}>
            消し込める請求がありません。次の請求書を作った後に、「期限の古い請求に消し込む」か「変更」で消し込みます。
          </Callout>
        ))}
      <StatGrid>
        <Stat label="入金額" value={formatYen(p.amount)} note={p.method} />
        <Stat label="振込手数料" value={formatYen(p.fee)} note="当社負担（消込に含める）" />
        <Stat label="消込額" value={formatYen(allocated)} note={`${p.allocations.length}件の請求`} />
        <Stat label="未消込" value={formatYen(unallocated)} tone={unallocated > 0 ? "warning" : "default"} note={unallocated > 0 ? "請求への消込が必要です" : "すべて消し込んでいます"} />
      </StatGrid>
      <RecordTabs
        tabs={[
          {
            value: "allocations",
            label: `消込（${p.allocations.length}）`,
            content: (
              <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
                <section className="overflow-x-auto rounded-lg border bg-card" aria-label="消し込んだ請求">
                  {p.allocations.length === 0 ? (
                    <p className="px-4 py-8 text-center text-sm text-muted-foreground">まだ請求に消し込んでいません。</p>
                  ) : (
                    <table className="w-full min-w-[640px] text-sm">
                      <thead className="bg-muted/60 text-xs text-muted-foreground">
                        <tr>
                          <th className="px-3 py-2 text-left font-medium">請求番号</th>
                          <th className="px-3 py-2 text-left font-medium">請求日</th>
                          <th className="px-3 py-2 text-left font-medium">支払期限</th>
                          <th className="px-3 py-2 text-right font-medium">請求額</th>
                          <th className="px-3 py-2 text-right font-medium">この入金の消込額</th>
                          <th className="px-3 py-2 text-right font-medium">請求の残高</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {p.allocations.map((a) => {
                          const inv = db.invoices.find((i) => i.id === a.invoiceId);
                          if (!inv) return null;
                          const balance = invoiceBalance(inv, paidAmountOf(db, inv.id));
                          return (
                            <tr key={a.invoiceId}>
                              <td className="num px-3 py-2">
                                <Link href={`/invoices/${inv.id}`} className="hover:text-primary hover:underline">
                                  {inv.number}
                                </Link>
                              </td>
                              <td className="num px-3 py-2">{formatDate(inv.issueDate)}</td>
                              <td className="num px-3 py-2">{formatDate(inv.dueDate)}</td>
                              <td className="num px-3 py-2 text-right">{formatYen(inv.total)}</td>
                              <td className="num px-3 py-2 text-right font-medium">{formatYen(a.amount)}</td>
                              <td className={cn("num px-3 py-2 text-right", balance === 0 ? "text-emerald-700" : "text-amber-700")}>{balance === 0 ? "入金済み" : formatYen(balance)}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                      <tfoot className="border-t bg-muted/30 text-sm">
                        <tr>
                          <td colSpan={4} className="px-3 py-1.5 text-right text-xs text-muted-foreground">
                            消込の合計
                          </td>
                          <td className="num px-3 py-1.5 text-right font-semibold">{formatYen(allocated)}</td>
                          <td />
                        </tr>
                      </tfoot>
                    </table>
                  )}
                </section>
                <Panel title="入金の情報">
                  <div className="p-4">
                    <DescriptionList
                      columns={1}
                      items={[
                        { label: "顧客", value: customer ? <Link href={`/masters/customers/${customer.id}`} className="hover:text-primary hover:underline">{customer.name}</Link> : "—" },
                        { label: "入金日", value: <span className="num">{formatDate(p.date)}</span> },
                        { label: "入金方法", value: p.method },
                        { label: "入金口座", value: p.bankAccount || "—" },
                        { label: "入金額＋手数料", value: <span className="num">{formatYen(p.amount + p.fee)}</span> },
                        { label: "備考", value: p.note ? <span className="whitespace-pre-wrap">{p.note}</span> : "—" },
                      ]}
                    />
                    <RecordMeta record={p} className="mt-4" />
                  </div>
                </Panel>
              </div>
            ),
          },
        ]}
        history={{ entityType: "payment", entityId: p.id }}
      />
    </div>
  );
}

function PaymentActions({ payment: p }: { payment: Payment }) {
  const run = useRun();
  const router = useRouter();
  const confirm = useConfirm();
  const invoices = useDb((db) => db.invoices);

  const remove = async () => {
    const numbers = p.allocations.map((a) => invoices.find((i) => i.id === a.invoiceId)?.number).filter(Boolean);
    const ok = await confirm({
      title: "入金を削除しますか？",
      description: `${p.number}（${formatYen(p.amount)}）を削除します。${numbers.length > 0 ? `請求 ${numbers.join("・")} の消込も外れ、残高が元に戻ります。` : ""}削除の記録は操作ログに残ります。`,
      confirmLabel: "削除する",
      destructive: true,
    });
    if (!ok) return;
    const result = run(deletePayment, { id: p.id });
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    toast.success(`入金 ${p.number} を削除しました`);
    router.push("/payments");
  };

  return (
    <>
      <Button asChild variant="outline" size="sm">
        <Link href={`/payments/${p.id}/edit`}>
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
          <DropdownMenuItem asChild>
            <Link href={`/masters/customers/${p.customerId}`}>
              <Users className="size-4" />
              顧客を見る
            </Link>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => void remove()}>
            <Trash2 className="size-4" />
            入金を削除
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
