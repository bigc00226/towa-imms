"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { ClipboardList, FileText } from "lucide-react";
import { DescriptionList, RecordNotFound } from "@/components/common/detail-parts";
import { RelatedTable } from "@/components/common/related-table";
import { Stat, StatGrid } from "@/components/common/stat";
import { StatusBadge } from "@/components/common/status-badge";
import { Panel } from "@/components/dashboard/panel";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { useBreadcrumbLabel } from "@/hooks/use-breadcrumb-label";
import { formatDate, formatYen } from "@/lib/formatting";
import { INVOICE_STATUS, QUOTATION_STATUS, SALES_ORDER_STATUS } from "@/lib/status";
import { customerOverview } from "@/selectors/masters";
import { useDb, useToday } from "@/stores/db-store";
import type { Customer } from "@/types/masters";
import { MasterDetailShell } from "../master-detail-shell";
import { MASTER_META } from "../master-config";
import { nameById, paymentTermHint } from "../options";
import { CustomerForm } from "./customer-form";

const META = MASTER_META.customers;

function useCustomerFromUrl(): Customer | undefined {
  const { id } = useParams<{ id: string }>();
  return useDb((db) => db.customers.find((c) => c.id === id));
}

export function CustomerNewView() {
  return (
    <>
      <PageHeader title="顧客の新規登録" description="必須の項目を入力して「登録する」を押してください。コードは次の番号を入れてあります。" />
      <CustomerForm />
    </>
  );
}

export function CustomerEditView() {
  const customer = useCustomerFromUrl();
  useBreadcrumbLabel(customer?.name);
  if (!customer) {
    return (
      <>
        <PageHeader title="顧客の編集" />
        <RecordNotFound listHref={META.href} listLabel={META.title} noun={META.noun} />
      </>
    );
  }
  return (
    <>
      <PageHeader title="顧客の編集" description={`${customer.code} ${customer.name}`} />
      <CustomerForm customer={customer} />
    </>
  );
}

export function CustomerDetailView() {
  const customer = useCustomerFromUrl();
  if (!customer) {
    return (
      <>
        <PageHeader title="顧客詳細" />
        <RecordNotFound listHref={META.href} listLabel={META.title} noun={META.noun} />
      </>
    );
  }
  return <CustomerDetail customer={customer} />;
}

function CustomerDetail({ customer }: { customer: Customer }) {
  const today = useToday();
  const overview = useDb((db) => customerOverview(db, customer.id, today));
  const employees = useDb((db) => db.employees);
  const terms = useDb((db) => db.paymentTerms);
  const termHint = useDb((db) => paymentTermHint(db, customer.paymentTermId));
  const { balance } = overview;
  const receivable = balance.invoiced + balance.unbilled;

  return (
    <MasterDetailShell
      collection="customers"
      item={customer}
      subtitle={<span>{customer.kana}</span>}
      extraActions={
        customer.active ? (
          <>
            <Button asChild variant="outline" size="sm">
              <Link href={`/quotations/new?customer=${customer.id}`}>
                <FileText className="size-3.5" />
                見積を作成
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href={`/orders/new?customer=${customer.id}`}>
                <ClipboardList className="size-3.5" />
                受注を登録
              </Link>
            </Button>
          </>
        ) : undefined
      }
      stats={
        <StatGrid>
          <Stat
            label="売掛金残高（税込）"
            value={formatYen(receivable)}
            tone={balance.overdue > 0 ? "danger" : "default"}
            note={balance.overdue > 0 ? `うち入金期限超過 ${formatYen(balance.overdue)}` : `請求済み ${formatYen(balance.invoiced)}・未請求 ${formatYen(balance.unbilled)}`}
          />
          <Stat label="受注残（税込）" value={formatYen(balance.backlog)} note="受注のうち、まだ出荷していない分" />
          <Stat
            label="与信の残り"
            value={formatYen(overview.creditRemaining)}
            tone={overview.creditRemaining < 0 ? "danger" : overview.creditRemaining < customer.creditLimit * 0.1 ? "warning" : "default"}
            note={overview.creditRemaining < 0 ? "与信限度額を超えています" : `限度額 ${formatYen(customer.creditLimit)}・使用 ${formatYen(overview.creditUsed)}`}
          />
          <Stat label="今期の売上（税抜）" value={formatYen(overview.fiscalSales)} note={`直近12か月 ${formatYen(overview.yearSales)}・最終受注 ${overview.lastOrderDate ? formatDate(overview.lastOrderDate) : "なし"}`} />
        </StatGrid>
      }
      info={
        <DescriptionList
          items={[
            { label: "会社名", value: customer.name },
            { label: "略称", value: customer.shortName },
            { label: "住所", value: customer.postalCode || customer.address ? `〒${customer.postalCode} ${customer.address}` : "", wide: true },
            { label: "電話番号", value: <span className="num">{customer.phone}</span> },
            { label: "FAX番号", value: <span className="num">{customer.fax}</span> },
            { label: "先方担当者", value: [customer.contactDept, customer.contactName].filter(Boolean).join(" ") },
            {
              label: "メールアドレス",
              value: customer.email ? (
                <a href={`mailto:${customer.email}`} className="text-primary hover:underline">
                  {customer.email}
                </a>
              ) : (
                ""
              ),
            },
            { label: "支払条件", value: nameById(terms, customer.paymentTermId) ? <>{nameById(terms, customer.paymentTermId)}<span className="block text-xs text-muted-foreground">{termHint}</span></> : "" },
            { label: "担当営業", value: nameById(employees, customer.salesRepId) },
            { label: "与信限度額", value: <span className="num">{formatYen(customer.creditLimit)}</span> },
            { label: "備考", value: customer.note ? <span className="whitespace-pre-wrap">{customer.note}</span> : "", wide: true },
          ]}
        />
      }
      tabs={[
        {
          value: "transactions",
          label: `取引（受注 ${overview.orders.length}件）`,
          content: (
            <div className="grid gap-4 xl:grid-cols-2">
              <Panel title="受注" className="xl:col-span-2">
                <RelatedTable
                  rows={overview.orders}
                  getKey={(r) => r.order.id}
                  href={(r) => `/orders/${r.order.id}`}
                  empty="受注はまだありません"
                  moreHref={`/orders?customer=${customer.id}`}
                  columns={[
                    { header: "受注番号", cell: (r) => <span className="num font-medium">{r.order.number}</span> },
                    { header: "受注日", cell: (r) => <span className="num">{formatDate(r.order.orderDate)}</span> },
                    { header: "客先注文番号", cell: (r) => r.order.customerPoNumber || "—", hideBelow: "md" },
                    { header: "品目", cell: (r) => <span className="line-clamp-1">{r.order.lines.map((l) => l.itemName).join("、")}</span>, hideBelow: "lg" },
                    { header: "金額（税抜）", cell: (r) => formatYen(r.amount), align: "right" },
                    { header: "状態", cell: (r) => <StatusBadge status={SALES_ORDER_STATUS[r.status]} /> },
                  ]}
                />
              </Panel>
              <Panel title="見積">
                <RelatedTable
                  rows={overview.quotations}
                  getKey={(r) => r.quotation.id}
                  href={(r) => `/quotations/${r.quotation.id}`}
                  empty="見積はまだありません"
                  moreHref={`/quotations?customer=${customer.id}`}
                  columns={[
                    { header: "見積番号", cell: (r) => <span className="num font-medium">{r.quotation.number}</span> },
                    { header: "見積日", cell: (r) => <span className="num">{formatDate(r.quotation.issueDate)}</span>, hideBelow: "sm" },
                    { header: "金額（税抜）", cell: (r) => formatYen(r.amount), align: "right" },
                    { header: "状態", cell: (r) => <StatusBadge status={QUOTATION_STATUS[r.quotation.status]} /> },
                  ]}
                />
              </Panel>
              <Panel title="請求">
                <RelatedTable
                  rows={overview.invoices}
                  getKey={(r) => r.invoice.id}
                  href={(r) => `/invoices/${r.invoice.id}`}
                  empty="請求はまだありません"
                  moreHref={`/invoices?customer=${customer.id}`}
                  columns={[
                    { header: "請求番号", cell: (r) => <span className="num font-medium">{r.invoice.number}</span> },
                    { header: "締日", cell: (r) => <span className="num">{formatDate(r.invoice.closingDate)}</span>, hideBelow: "sm" },
                    { header: "請求額", cell: (r) => formatYen(r.invoice.total), align: "right" },
                    { header: "残高", cell: (r) => (r.balance > 0 ? formatYen(r.balance) : "—"), align: "right" },
                    { header: "状態", cell: (r) => <StatusBadge status={r.overdue ? INVOICE_STATUS.overdue : INVOICE_STATUS[r.status]} /> },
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
