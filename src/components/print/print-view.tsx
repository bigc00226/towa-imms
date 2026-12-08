"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, Printer } from "lucide-react";
import { EmptyState } from "@/components/common/empty-state";
import { nameById } from "@/components/masters/options";
import { Button } from "@/components/ui/button";
import { calcDocumentTotals, type DocumentTotals } from "@/lib/calculations/documents";
import { lineAmount } from "@/lib/calculations/money";
import { describePaymentTerm } from "@/lib/calculations/payment-terms";
import { formatDate, formatNumber, formatYen } from "@/lib/formatting";
import { cn } from "@/lib/utils";
import { useDb, useDbStore } from "@/stores/db-store";
import type { CompanyProfile } from "@/types/database";
import type { PurchaseOrder, Quotation } from "@/types/transactions";

/** 帳票の種類（URL の [doc]） */
const DOCS = {
  quotation: { label: "見積書", back: (id: string) => `/quotations/${id}`, list: "/quotations", listLabel: "見積一覧" },
  "purchase-order": { label: "注文書", back: (id: string) => `/purchasing/${id}`, list: "/purchasing", listLabel: "発注一覧" },
} as const;
type DocType = keyof typeof DOCS;

const isDocType = (v: string): v is DocType => v in DOCS;

/** 明細の行数がこれより少ないときは空行で埋め、帳票の見た目をそろえる */
const MIN_ROWS = 8;

export function PrintView() {
  const { doc, id } = useParams<{ doc: string; id: string }>();
  const quotation = useDb((db) => (doc === "quotation" ? db.quotations.find((q) => q.id === id) : undefined));
  const po = useDb((db) => (doc === "purchase-order" ? db.purchaseOrders.find((p) => p.id === id) : undefined));

  if (!isDocType(doc)) {
    return (
      <Toolbar title="帳票">
        <Missing title="この帳票は印刷できません" description="URL が正しいか確かめてください。" href="/dashboard" label="ダッシュボードへ" />
      </Toolbar>
    );
  }
  const meta = DOCS[doc];
  const record = doc === "quotation" ? quotation : po;
  if (!record || (doc === "purchase-order" && po?.state === "cancelled")) {
    return (
      <Toolbar title={meta.label}>
        <Missing
          title={record ? "取り消した発注の注文書は印刷できません" : `${meta.label}の元になる伝票が見つかりません`}
          description={record ? "同じ内容で発注し直すときは、発注の詳細画面の「複製して新規作成」を使ってください。" : "削除されたか、URL が間違っている可能性があります。"}
          href={record ? meta.back(id) : meta.list}
          label={record ? "発注の詳細へ" : `${meta.listLabel}へ`}
        />
      </Toolbar>
    );
  }
  return (
    <Toolbar title={`${meta.label}　${record.number}`} backHref={meta.back(id)}>
      {doc === "quotation" && quotation && <QuotationDocument quotation={quotation} />}
      {doc === "purchase-order" && po && <PurchaseOrderDocument po={po} />}
    </Toolbar>
  );
}

function Toolbar({ title, backHref, children }: { title: string; backHref?: string; children: React.ReactNode }) {
  return (
    <>
      <div className="no-print sticky top-0 z-10 border-b bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-[210mm] items-center justify-between gap-3 px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            {backHref && (
              <Button asChild variant="ghost" size="sm">
                <Link href={backHref}>
                  <ArrowLeft className="size-4" />
                  戻る
                </Link>
              </Button>
            )}
            <h1 className="truncate text-sm font-medium">{title}</h1>
          </div>
          {backHref && (
            <Button size="sm" onClick={() => window.print()}>
              <Printer className="size-4" />
              印刷・PDFに保存
            </Button>
          )}
        </div>
      </div>
      {backHref && <p className="no-print mx-auto mt-3 max-w-[210mm] px-4 text-xs text-neutral-600">印刷の画面で送信先を「PDF に保存」にすると PDF ファイルにできます。用紙は A4 縦です。</p>}
      <div className="px-4 py-4 print:p-0">{children}</div>
    </>
  );
}

function Missing({ title, description, href, label }: { title: string; description: string; href: string; label: string }) {
  return (
    <div className="mx-auto max-w-xl rounded-lg border bg-white">
      <EmptyState
        title={title}
        description={description}
        action={
          <Button asChild size="sm" variant="outline">
            <Link href={href}>{label}</Link>
          </Button>
        }
      />
    </div>
  );
}

/** A4 の用紙。画面では影つきの紙、印刷ではそのまま */
function Sheet({ children, label }: { children: React.ReactNode; label: string }) {
  return (
    <article
      aria-label={label}
      className="mx-auto min-h-[297mm] w-[210mm] max-w-full bg-white px-[14mm] py-[12mm] text-[10.5pt] leading-relaxed text-neutral-900 shadow-md print:min-h-0 print:w-auto print:p-0 print:shadow-none"
    >
      {children}
    </article>
  );
}

/** 印刷するときのファイル名（PDF 保存の既定の名前）になるよう、タブの題名を変える */
function useDocumentTitle(title: string) {
  useEffect(() => {
    const before = document.title;
    document.title = title;
    return () => {
      document.title = before;
    };
  }, [title]);
}

function CompanyBlock({ company, person, personLabel }: { company: CompanyProfile; person?: string; personLabel: string }) {
  return (
    <div className="text-[9pt] leading-snug">
      <p className="text-[11.5pt] font-bold">{company.name}</p>
      <p>
        〒{company.postalCode} {company.address}
      </p>
      <p className="num">
        TEL {company.phone}
        {company.fax && `　FAX ${company.fax}`}
      </p>
      {person && (
        <p className="mt-1">
          {personLabel}：{person}
        </p>
      )}
    </div>
  );
}

function DocHeader({ title, numberLabel, number, dateLabel, date, extra }: { title: string; numberLabel: string; number: string; dateLabel: string; date: string; extra?: { label: string; value: string } }) {
  return (
    <header className="mb-6">
      <h2 className="border-b-2 border-double border-neutral-800 pb-1 text-center text-[20pt] font-bold tracking-[0.6em] indent-[0.6em]">{title}</h2>
      <dl className="mt-3 ml-auto grid w-64 grid-cols-[6.5em_1fr] gap-y-0.5 text-[9pt]">
        <dt className="text-neutral-600">{numberLabel}</dt>
        <dd className="num text-right">{number}</dd>
        <dt className="text-neutral-600">{dateLabel}</dt>
        <dd className="num text-right">{formatDate(date)}</dd>
        {extra && (
          <>
            <dt className="text-neutral-600">{extra.label}</dt>
            <dd className="num text-right">{extra.value}</dd>
          </>
        )}
      </dl>
    </header>
  );
}

function AmountBox({ label, totals }: { label: string; totals: DocumentTotals }) {
  return (
    <div className="mt-4 inline-flex items-baseline gap-6 border-b-2 border-neutral-800 pr-2 pb-1">
      <span className="text-[11pt] font-bold">{label}</span>
      <span className="num text-[18pt] font-bold">{formatYen(totals.total)}</span>
      <span className="text-[9pt]">（税込）</span>
    </div>
  );
}

function TotalsTable({ totals, taxRate }: { totals: DocumentTotals; taxRate: number }) {
  return (
    <table className="ml-auto w-72 border-collapse text-[9.5pt]">
      <tbody>
        <tr>
          <th className="border border-neutral-400 bg-neutral-100 px-2 py-1 text-left font-normal">小計（税抜）</th>
          <td className="num border border-neutral-400 px-2 py-1 text-right">{formatYen(totals.subtotal)}</td>
        </tr>
        <tr>
          <th className="border border-neutral-400 bg-neutral-100 px-2 py-1 text-left font-normal">消費税（{taxRate}%）</th>
          <td className="num border border-neutral-400 px-2 py-1 text-right">{formatYen(totals.tax)}</td>
        </tr>
        <tr>
          <th className="border border-neutral-400 bg-neutral-100 px-2 py-1 text-left font-bold">合計（税込）</th>
          <td className="num border border-neutral-400 px-2 py-1 text-right font-bold">{formatYen(totals.total)}</td>
        </tr>
      </tbody>
    </table>
  );
}

interface PrintLine {
  key: string;
  name: React.ReactNode;
  quantity: number;
  unit: string;
  unitPrice: number;
  extra?: React.ReactNode;
}

function LinesTable({ lines, extraHeader }: { lines: PrintLine[]; extraHeader?: string }) {
  const blanks = Math.max(0, MIN_ROWS - lines.length);
  const cell = "border border-neutral-400 px-2 py-1";
  return (
    <table className="mt-5 w-full border-collapse text-[9.5pt]">
      <thead>
        <tr className="bg-neutral-100 whitespace-nowrap">
          <th className={cn(cell, "w-8 font-normal")}>No.</th>
          <th className={cn(cell, "font-normal")}>品名・仕様</th>
          <th className={cn(cell, "w-20 font-normal")}>数量</th>
          <th className={cn(cell, "w-12 font-normal whitespace-nowrap")}>単位</th>
          <th className={cn(cell, "w-24 font-normal")}>単価</th>
          <th className={cn(cell, "w-28 font-normal")}>金額</th>
          {extraHeader && <th className={cn(cell, "w-24 font-normal")}>{extraHeader}</th>}
        </tr>
      </thead>
      <tbody>
        {lines.map((l, i) => (
          <tr key={l.key} className="break-inside-avoid">
            <td className={cn(cell, "num text-center")}>{i + 1}</td>
            <td className={cell}>{l.name}</td>
            <td className={cn(cell, "num text-right")}>{formatNumber(l.quantity, 3)}</td>
            <td className={cn(cell, "text-center")}>{l.unit}</td>
            <td className={cn(cell, "num text-right")}>{formatNumber(l.unitPrice, 2)}</td>
            <td className={cn(cell, "num text-right")}>{formatNumber(lineAmount(l.quantity, l.unitPrice))}</td>
            {extraHeader && <td className={cn(cell, "num text-center")}>{l.extra}</td>}
          </tr>
        ))}
        {Array.from({ length: blanks }, (_, i) => (
          <tr key={`blank-${i}`} aria-hidden>
            <td className={cn(cell, "h-[2.1em]")} />
            <td className={cell} />
            <td className={cell} />
            <td className={cell} />
            <td className={cell} />
            <td className={cell} />
            {extraHeader && <td className={cell} />}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Terms({ items }: { items: { label: string; value: string }[] }) {
  const shown = items.filter((i) => i.value);
  if (shown.length === 0) return null;
  return (
    <dl className="mt-4 grid grid-cols-[7em_1fr] gap-y-1 text-[9.5pt]">
      {shown.map((i) => (
        <div key={i.label} className="contents">
          <dt className="text-neutral-600">{i.label}</dt>
          <dd>{i.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Remarks({ note }: { note: string }) {
  return (
    <section className="mt-5 break-inside-avoid">
      <h3 className="text-[9.5pt] font-bold">備考</h3>
      <div className="mt-1 min-h-[4.5em] border border-neutral-400 px-2 py-1.5 text-[9.5pt] whitespace-pre-wrap">{note}</div>
    </section>
  );
}

/* ───────── 見積書 ───────── */

function QuotationDocument({ quotation: q }: { quotation: Quotation }) {
  const db = useDbStore((s) => s.db);
  const customer = db.customers.find((c) => c.id === q.customerId);
  const totals = calcDocumentTotals(q.lines, q.taxRate, db.settings.taxRounding);
  useDocumentTitle(`見積書_${q.number}_${customer?.name ?? ""}`);
  const lines: PrintLine[] = q.lines.map((l) => {
    const product = db.products.find((p) => p.id === l.productId);
    return {
      key: l.id,
      name: (
        <>
          {l.itemName}
          {l.note && <span className="block text-[8.5pt] text-neutral-600">{l.note}</span>}
        </>
      ),
      quantity: l.quantity,
      unit: nameById(db.units, product?.unitId),
      unitPrice: l.unitPrice,
    };
  });
  return (
    <Sheet label={`見積書 ${q.number}`}>
      <DocHeader title="御見積書" numberLabel="見積番号" number={q.number} dateLabel="見積日" date={q.issueDate} extra={{ label: "有効期限", value: formatDate(q.validUntil) }} />
      <div className="flex items-start justify-between gap-8">
        <div className="min-w-0 flex-1">
          <p className="border-b border-neutral-800 pb-0.5 text-[14pt] font-bold">
            {customer?.name}
            <span className="ml-3 text-[11pt] font-normal">御中</span>
          </p>
          {customer?.contactName && (
            <p className="mt-1 text-[9.5pt]">
              {customer.contactDept && `${customer.contactDept}　`}
              {customer.contactName} 様
            </p>
          )}
          <p className="mt-4 text-[9.5pt]">下記のとおりお見積り申し上げます。</p>
          <p className="mt-2 text-[10.5pt]">
            <span className="mr-3 text-neutral-600">件名</span>
            {q.subject}
          </p>
          <AmountBox label="御見積金額" totals={totals} />
        </div>
        <CompanyBlock company={db.settings.company} person={nameById(db.employees, q.salesRepId)} personLabel="担当" />
      </div>
      <Terms
        items={[
          { label: "納期", value: q.deliveryTerms },
          { label: "受渡場所", value: q.deliveryPlace },
          { label: "お支払条件", value: q.paymentTerms },
          { label: "有効期限", value: formatDate(q.validUntil) },
        ]}
      />
      <LinesTable lines={lines} />
      <div className="mt-3">
        <TotalsTable totals={totals} taxRate={q.taxRate} />
      </div>
      <Remarks note={q.note} />
    </Sheet>
  );
}

/* ───────── 注文書 ───────── */

function PurchaseOrderDocument({ po }: { po: PurchaseOrder }) {
  const db = useDbStore((s) => s.db);
  const supplier = db.suppliers.find((s) => s.id === po.supplierId);
  const term = db.paymentTerms.find((t) => t.id === supplier?.paymentTermId);
  const location = db.locations.find((l) => l.id === po.deliveryLocationId);
  const totals = calcDocumentTotals(
    po.lines.map((l) => ({ quantity: l.quantity, unitPrice: l.unitPrice, unitCost: 0 })),
    po.taxRate,
    db.settings.taxRounding,
  );
  useDocumentTitle(`注文書_${po.number}_${supplier?.name ?? ""}`);
  const lines: PrintLine[] = po.lines.map((l) => {
    const m = db.materials.find((x) => x.id === l.materialId);
    return {
      key: l.id,
      name: (
        <>
          {m?.name}
          <span className="block text-[8.5pt] text-neutral-600">
            {[m?.code, m?.grade, m?.spec].filter(Boolean).join("・")}
            {l.note && `　${l.note}`}
          </span>
        </>
      ),
      quantity: l.quantity,
      unit: nameById(db.units, m?.unitId),
      unitPrice: l.unitPrice,
      extra: formatDate(l.dueDate),
    };
  });
  const company = db.settings.company;
  return (
    <Sheet label={`注文書 ${po.number}`}>
      <DocHeader title="注文書" numberLabel="注文番号" number={po.number} dateLabel="注文日" date={po.orderDate} />
      <div className="flex items-start justify-between gap-8">
        <div className="min-w-0 flex-1">
          <p className="border-b border-neutral-800 pb-0.5 text-[14pt] font-bold">
            {supplier?.name}
            <span className="ml-3 text-[11pt] font-normal">御中</span>
          </p>
          {supplier?.contactName && <p className="mt-1 text-[9.5pt]">{supplier.contactName} 様</p>}
          <p className="mt-4 text-[9.5pt]">下記のとおり注文いたします。納期どおりの納入をお願いいたします。</p>
          <AmountBox label="注文金額" totals={totals} />
        </div>
        <CompanyBlock company={company} person={nameById(db.employees, po.buyerId)} personLabel="購買担当" />
      </div>
      <Terms
        items={[
          { label: "納入場所", value: `${company.name} ${location?.name ?? ""}（${company.address}）` },
          { label: "お支払条件", value: term ? `${describePaymentTerm(term)}・${term.method}` : "" },
          { label: "取引条件", value: supplier?.tradeTerms ?? "" },
        ]}
      />
      <LinesTable lines={lines} extraHeader="納期" />
      <div className="mt-3">
        <TotalsTable totals={totals} taxRate={po.taxRate} />
      </div>
      <Remarks note={po.note} />
      <p className="mt-4 text-[8.5pt] text-neutral-600">※ 納品書には注文番号を記載してください。納期に遅れる場合は、事前に購買担当までご連絡ください。</p>
    </Sheet>
  );
}
