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
import type { Database } from "@/types/database";
import type { Invoice, ProductionOrder, PurchaseOrder, Quotation, Shipment } from "@/types/transactions";
import { roundQty } from "@/lib/calculations/money";
import { formatDuration } from "@/lib/calculations/time";
import { PRIORITY } from "@/lib/status";

/** 帳票の種類（URL の [doc]） */
const DOCS = {
  quotation: { label: "見積書", back: (id: string) => `/quotations/${id}`, list: "/quotations", listLabel: "見積一覧" },
  "purchase-order": { label: "注文書", back: (id: string) => `/purchasing/${id}`, list: "/purchasing", listLabel: "発注一覧" },
  "production-order": { label: "製造指示書", back: (id: string) => `/production/${id}`, list: "/production", listLabel: "生産指示一覧" },
  "delivery-note": { label: "納品書", back: (id: string) => `/shipments/${id}`, list: "/shipments", listLabel: "出荷一覧" },
  invoice: { label: "請求書", back: (id: string) => `/invoices/${id}`, list: "/invoices", listLabel: "請求一覧" },
} as const;
type DocType = keyof typeof DOCS;

const isDocType = (v: string): v is DocType => v in DOCS;

/** 明細の行数がこれより少ないときは空行で埋め、帳票の見た目をそろえる */
const MIN_ROWS = 8;

type PrintRecord =
  | { doc: "quotation"; record: Quotation }
  | { doc: "purchase-order"; record: PurchaseOrder }
  | { doc: "production-order"; record: ProductionOrder }
  | { doc: "delivery-note"; record: Shipment }
  | { doc: "invoice"; record: Invoice };

/** 帳票の元になる伝票。業務データの中のオブジェクトをそのまま返す（同じ入力に同じ参照） */
function findRecord(db: Database, doc: string, id: string): PrintRecord["record"] | undefined {
  switch (doc) {
    case "quotation":
      return db.quotations.find((q) => q.id === id);
    case "purchase-order":
      return db.purchaseOrders.find((p) => p.id === id);
    case "production-order":
      return db.productionOrders.find((p) => p.id === id);
    case "delivery-note":
      return db.shipments.find((s) => s.id === id);
    case "invoice":
      return db.invoices.find((i) => i.id === id);
    default:
      return undefined;
  }
}

/** 取り消した伝票は印刷させない（理由と、代わりにできること） */
function cancelledMessage(doc: DocType, record: PrintRecord["record"]): { title: string; description: string; label: string } | null {
  if (doc === "purchase-order" && (record as PurchaseOrder).state === "cancelled") {
    return { title: "取り消した発注の注文書は印刷できません", description: "同じ内容で発注し直すときは、発注の詳細画面の「複製して新規作成」を使ってください。", label: "発注の詳細へ" };
  }
  if (doc === "production-order" && (record as ProductionOrder).status === "cancelled") {
    return { title: "取り消した生産指示の製造指示書は印刷できません", description: "必要なら、新しい生産指示を登録してください。", label: "生産指示の詳細へ" };
  }
  if (doc === "delivery-note" && (record as Shipment).state === "cancelled") {
    return { title: "取り消した出荷の納品書は印刷できません", description: "出荷し直すときは、新しい出荷予定を登録してください。", label: "出荷の詳細へ" };
  }
  if (doc === "invoice" && (record as Invoice).state === "cancelled") {
    return { title: "取り消した請求の請求書は印刷できません", description: "対象の売上は未請求に戻っています。請求書を作り直してください。", label: "請求の詳細へ" };
  }
  return null;
}

export function PrintView() {
  const { doc, id } = useParams<{ doc: string; id: string }>();
  const record = useDb((db) => findRecord(db, doc, id));

  if (!isDocType(doc)) {
    return (
      <Toolbar title="帳票">
        <Missing title="この帳票は印刷できません" description="URL が正しいか確かめてください。" href="/dashboard" label="ダッシュボードへ" />
      </Toolbar>
    );
  }
  const meta = DOCS[doc];
  const cancelled = record ? cancelledMessage(doc, record) : null;
  if (!record || cancelled) {
    return (
      <Toolbar title={meta.label}>
        <Missing
          title={cancelled ? cancelled.title : `${meta.label}の元になる伝票が見つかりません`}
          description={cancelled ? cancelled.description : "削除されたか、URL が間違っている可能性があります。"}
          href={cancelled ? meta.back(id) : meta.list}
          label={cancelled ? cancelled.label : `${meta.listLabel}へ`}
        />
      </Toolbar>
    );
  }
  return (
    <Toolbar title={`${meta.label}　${record.number}`} backHref={meta.back(id)}>
      {doc === "quotation" && <QuotationDocument quotation={record as Quotation} />}
      {doc === "purchase-order" && <PurchaseOrderDocument po={record as PurchaseOrder} />}
      {doc === "production-order" && <ProductionOrderDocument order={record as ProductionOrder} />}
      {doc === "delivery-note" && <DeliveryNoteDocument shipment={record as Shipment} />}
      {doc === "invoice" && <InvoiceDocument invoice={record as Invoice} />}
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
          <dd className="whitespace-pre-line">{i.value}</dd>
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

/* ───────── 納品書 ───────── */

function DeliveryNoteDocument({ shipment: s }: { shipment: Shipment }) {
  const db = useDbStore((st) => st.db);
  const customer = db.customers.find((c) => c.id === s.customerId);
  const order = db.salesOrders.find((o) => o.id === s.salesOrderId);
  const location = db.locations.find((l) => l.id === s.locationId);
  const rows = s.lines.map((sl) => {
    const line = order?.lines.find((l) => l.id === sl.salesOrderLineId);
    const product = db.products.find((p) => p.id === sl.productId);
    return { sl, line, product };
  });
  const totals = calcDocumentTotals(
    rows.map((r) => ({ quantity: r.sl.quantity, unitPrice: r.line?.unitPrice ?? 0, unitCost: 0 })),
    order?.taxRate ?? db.settings.taxRate,
    db.settings.taxRounding,
  );
  useDocumentTitle(`納品書_${s.number}_${customer?.name ?? ""}`);
  const lines: PrintLine[] = rows.map((r) => ({
    key: r.sl.id,
    name: (
      <>
        {r.line?.itemName ?? r.product?.name}
        <span className="block text-[8.5pt] text-neutral-600">
          {[r.product?.code, r.product?.drawingNo && `図番 ${r.product.drawingNo}`].filter(Boolean).join("・")}
        </span>
      </>
    ),
    quantity: r.sl.quantity,
    unit: nameById(db.units, r.product?.unitId),
    unitPrice: r.line?.unitPrice ?? 0,
  }));
  const deliveryDate = s.deliveryDate ?? s.plannedDate;
  return (
    <Sheet label={`納品書 ${s.number}`}>
      <DocHeader title="納品書" numberLabel="納品書番号" number={s.number} dateLabel="納品日" date={deliveryDate} extra={order ? { label: "受注番号", value: order.number } : undefined} />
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
          <p className="mt-4 text-[9.5pt]">毎度ありがとうございます。下記のとおり納品いたします。</p>
          <AmountBox label="納品金額" totals={totals} />
        </div>
        <CompanyBlock company={db.settings.company} person={nameById(db.employees, order?.salesRepId)} personLabel="担当" />
      </div>
      <Terms
        items={[
          { label: "貴社注文番号", value: order?.customerPoNumber ?? "" },
          { label: "納品先", value: s.deliveryPlace },
          { label: "出荷日", value: s.shipDate ? formatDate(s.shipDate) : `${formatDate(s.plannedDate)}（予定）` },
          { label: "運送", value: s.carrier },
          { label: "出荷元", value: location?.name ?? "" },
        ]}
      />
      <LinesTable lines={lines} />
      <div className="mt-3">
        <TotalsTable totals={totals} taxRate={order?.taxRate ?? db.settings.taxRate} />
      </div>
      <Remarks note={s.note} />
      <div className="mt-6 flex justify-end break-inside-avoid">
        <table className="border-collapse text-center text-[9pt]">
          <tbody>
            <tr>
              <th className="w-28 border border-neutral-500 bg-neutral-100 py-1 font-normal">受領印</th>
            </tr>
            <tr>
              <td className="h-20 border border-neutral-500" />
            </tr>
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-[8.5pt] text-neutral-600">※ 内容をご確認のうえ、受領印をお願いいたします。数量の相違・破損などがありましたら、担当までご連絡ください。</p>
    </Sheet>
  );
}

/* ───────── 請求書（適格請求書） ───────── */

function InvoiceDocument({ invoice: inv }: { invoice: Invoice }) {
  const db = useDbStore((st) => st.db);
  const company = db.settings.company;
  const customer = db.customers.find((c) => c.id === inv.customerId);
  const term = db.paymentTerms.find((t) => t.id === customer?.paymentTermId);
  const sales = inv.saleIds.map((id) => db.sales.find((x) => x.id === id)).filter((x): x is NonNullable<typeof x> => Boolean(x));
  const rows = sales.flatMap((sale) => {
    const shipment = db.shipments.find((sh) => sh.id === sale.shipmentId);
    return sale.lines.map((l) => ({ key: l.id, date: sale.salesDate, slip: shipment?.number ?? sale.number, line: l, unit: nameById(db.units, db.products.find((p) => p.id === l.productId)?.unitId) }));
  });
  useDocumentTitle(`請求書_${inv.number}_${customer?.name ?? ""}`);
  const blanks = Math.max(0, MIN_ROWS - rows.length);
  const cell = "border border-neutral-400 px-2 py-1";
  return (
    <Sheet label={`請求書 ${inv.number}`}>
      <DocHeader title="請求書" numberLabel="請求書番号" number={inv.number} dateLabel="請求日" date={inv.issueDate} extra={{ label: "締日", value: formatDate(inv.closingDate) }} />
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
          <p className="mt-4 text-[9.5pt]">毎度ありがとうございます。下記のとおりご請求申し上げます。</p>
          <div className="mt-4 inline-flex items-baseline gap-6 border-b-2 border-neutral-800 pr-2 pb-1">
            <span className="text-[11pt] font-bold">ご請求金額</span>
            <span className="num text-[18pt] font-bold">{formatYen(inv.total)}</span>
            <span className="text-[9pt]">（税込）</span>
          </div>
        </div>
        <div>
          <CompanyBlock company={company} personLabel="担当" />
          {company.invoiceRegistrationNo && <p className="num mt-1 text-[9pt]">登録番号 {company.invoiceRegistrationNo}</p>}
        </div>
      </div>
      <Terms
        items={[
          { label: "お支払期限", value: formatDate(inv.dueDate) },
          { label: "お支払条件", value: term ? describePaymentTerm(term) : "" },
          { label: "対象期間", value: sales.length > 0 ? `${formatDate(sales[0]!.salesDate)} 〜 ${formatDate(inv.closingDate)}` : "" },
          { label: "お振込先", value: company.bankAccounts.join("\n") },
        ]}
      />
      <table className="mt-5 w-full border-collapse text-[9.5pt]">
        <thead>
          <tr className="bg-neutral-100 whitespace-nowrap">
            <th className={cn(cell, "w-20 font-normal")}>日付</th>
            <th className={cn(cell, "w-28 font-normal")}>納品書番号</th>
            <th className={cn(cell, "font-normal")}>品名</th>
            <th className={cn(cell, "w-16 font-normal")}>数量</th>
            <th className={cn(cell, "w-10 font-normal")}>単位</th>
            <th className={cn(cell, "w-20 font-normal")}>単価</th>
            <th className={cn(cell, "w-24 font-normal")}>金額</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="break-inside-avoid">
              <td className={cn(cell, "num text-center")}>{formatDate(r.date, "MM/dd")}</td>
              <td className={cn(cell, "num")}>{r.slip}</td>
              <td className={cell}>{r.line.itemName}</td>
              <td className={cn(cell, "num text-right")}>{formatNumber(r.line.quantity, 3)}</td>
              <td className={cn(cell, "text-center")}>{r.unit}</td>
              <td className={cn(cell, "num text-right")}>{formatNumber(r.line.unitPrice, 2)}</td>
              <td className={cn(cell, "num text-right")}>{formatNumber(r.line.amount)}</td>
            </tr>
          ))}
          {Array.from({ length: blanks }, (_, i) => (
            <tr key={`blank-${i}`} aria-hidden>
              {Array.from({ length: 7 }, (__, j) => (
                <td key={j} className={cn(cell, j === 0 && "h-[2.1em]")} />
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-3 flex items-start justify-between gap-6">
        <p className="text-[8.5pt] text-neutral-600">消費税は請求書ごとに税率別の合計額から計算しています（端数{db.settings.taxRounding === "floor" ? "切り捨て" : db.settings.taxRounding === "ceil" ? "切り上げ" : "四捨五入"}）。</p>
        <table className="w-80 shrink-0 border-collapse text-[9.5pt]">
          <tbody>
            <tr>
              <th className="border border-neutral-400 bg-neutral-100 px-2 py-1 text-left font-normal">{inv.taxRate}%対象（税抜）</th>
              <td className="num border border-neutral-400 px-2 py-1 text-right">{formatYen(inv.subtotal)}</td>
            </tr>
            <tr>
              <th className="border border-neutral-400 bg-neutral-100 px-2 py-1 text-left font-normal">消費税（{inv.taxRate}%）</th>
              <td className="num border border-neutral-400 px-2 py-1 text-right">{formatYen(inv.tax)}</td>
            </tr>
            <tr>
              <th className="border border-neutral-400 bg-neutral-100 px-2 py-1 text-left font-bold">ご請求金額（税込）</th>
              <td className="num border border-neutral-400 px-2 py-1 text-right font-bold">{formatYen(inv.total)}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <Remarks note={inv.note} />
      <p className="mt-3 text-[8.5pt] text-neutral-600">※ 恐れ入りますが、振込手数料は貴社にてご負担くださいますようお願いいたします。</p>
    </Sheet>
  );
}

/* ───────── 製造指示書 ───────── */

function ProductionOrderDocument({ order }: { order: ProductionOrder }) {
  const db = useDbStore((s) => s.db);
  const product = db.products.find((p) => p.id === order.productId);
  const unit = nameById(db.units, product?.unitId);
  const salesOrder = order.salesOrderId ? db.salesOrders.find((o) => o.id === order.salesOrderId) : undefined;
  const line = salesOrder?.lines.find((l) => l.id === order.salesOrderLineId);
  const customer = salesOrder ? db.customers.find((c) => c.id === salesOrder.customerId) : undefined;
  useDocumentTitle(`製造指示書_${order.number}_${product?.name ?? ""}`);
  const issueDate = (order.releasedAt ? order.releasedAt : order.createdAt).slice(0, 10);
  const info: { label: string; value: string }[] = [
    { label: "製品名", value: product?.name ?? "" },
    { label: "品番・図番", value: [product?.code, product?.drawingNo].filter(Boolean).join("　") },
    { label: "生産数量", value: `${formatNumber(order.quantity)} ${unit}` },
    { label: "開始予定日", value: formatDate(order.plannedStart) },
    { label: "完了予定日", value: formatDate(order.plannedEnd) },
    { label: "受注・納期", value: salesOrder ? `${salesOrder.number}　${customer?.name ?? ""}　納期 ${formatDate(line?.confirmedDate)}` : "見込生産" },
    { label: "担当部署", value: nameById(db.departments, order.departmentId) },
    { label: "生産担当", value: nameById(db.employees, order.managerId) },
  ];
  return (
    <Sheet label={`製造指示書 ${order.number}`}>
      <DocHeader title="製造指示書" numberLabel="指示番号" number={order.number} dateLabel="発行日" date={issueDate} extra={{ label: "優先度", value: PRIORITY[order.priority].label }} />
      <table className="w-full border-collapse text-[9.5pt]">
        <tbody>
          {Array.from({ length: Math.ceil(info.length / 2) }, (_, r) => (
            <tr key={r}>
              {info.slice(r * 2, r * 2 + 2).map((i) => (
                <PrintInfoCell key={i.label} label={i.label} value={i.value} />
              ))}
            </tr>
          ))}
        </tbody>
      </table>

      <h3 className="mt-5 mb-1 text-[10pt] font-bold">工程</h3>
      <table className="w-full border-collapse text-[9pt]">
        <thead>
          <tr className="bg-neutral-100">
            {["工程", "工程名・指示事項", "担当", "予定", "計画工数", "良品", "不良", "確認"].map((h) => (
              <th key={h} className="border border-neutral-500 px-1.5 py-1 font-medium whitespace-nowrap">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {order.steps.map((s) => (
            <tr key={s.id} className="break-inside-avoid">
              <td className="num border border-neutral-500 px-1.5 py-1.5 text-center">{s.seq}</td>
              <td className="border border-neutral-500 px-1.5 py-1.5">
                {nameById(db.processes, s.processId)}
                {s.note && <span className="block text-[8pt] text-neutral-600">{s.note}</span>}
              </td>
              <td className="border border-neutral-500 px-1.5 py-1.5 whitespace-nowrap">{nameById(db.employees, s.assigneeId)}</td>
              <td className="num border border-neutral-500 px-1.5 py-1.5 text-[8pt] whitespace-nowrap">
                {formatDate(s.plannedStart.slice(0, 10), "M/d")} {s.plannedStart.slice(11, 16)}〜
                <br />
                {formatDate(s.plannedEnd.slice(0, 10), "M/d")} {s.plannedEnd.slice(11, 16)}
              </td>
              <td className="num border border-neutral-500 px-1.5 py-1.5 text-right">{formatDuration(s.standardMinutes)}</td>
              <td className="w-14 border border-neutral-500" />
              <td className="w-14 border border-neutral-500" />
              <td className="w-12 border border-neutral-500" />
            </tr>
          ))}
        </tbody>
      </table>

      <h3 className="mt-5 mb-1 text-[10pt] font-bold">使用材料</h3>
      <table className="w-full border-collapse text-[9pt]">
        <thead>
          <tr className="bg-neutral-100">
            {["材料", "材質・規格", "1個あたり", "所要量", "保管場所", "出庫確認"].map((h) => (
              <th key={h} className="border border-neutral-500 px-1.5 py-1 font-medium whitespace-nowrap">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {(product?.bom ?? []).length === 0 ? (
            <tr>
              <td colSpan={6} className="border border-neutral-500 px-1.5 py-2 text-center text-neutral-600">
                材料の登録はありません
              </td>
            </tr>
          ) : (
            product!.bom.map((b) => {
              const m = db.materials.find((x) => x.id === b.materialId);
              const mu = nameById(db.units, m?.unitId);
              return (
                <tr key={b.materialId} className="break-inside-avoid">
                  <td className="border border-neutral-500 px-1.5 py-1.5">
                    {m?.name}
                    <span className="num block text-[8pt] text-neutral-600">{m?.code}</span>
                  </td>
                  <td className="border border-neutral-500 px-1.5 py-1.5">{[m?.grade, m?.spec].filter(Boolean).join("・")}</td>
                  <td className="num border border-neutral-500 px-1.5 py-1.5 text-right whitespace-nowrap">
                    {formatNumber(b.quantityPerUnit, 3)} {mu}
                  </td>
                  <td className="num border border-neutral-500 px-1.5 py-1.5 text-right whitespace-nowrap">
                    {formatNumber(roundQty(b.quantityPerUnit * order.quantity), 3)} {mu}
                  </td>
                  <td className="border border-neutral-500 px-1.5 py-1.5">{nameById(db.locations, m?.locationId)}</td>
                  <td className="w-16 border border-neutral-500" />
                </tr>
              );
            })
          )}
        </tbody>
      </table>

      <Remarks note={order.note} />
      <div className="mt-5 flex justify-end">
        <table className="border-collapse text-[8.5pt]">
          <thead>
            <tr>
              {["作成", "承認", "生産担当"].map((h) => (
                <th key={h} className="w-20 border border-neutral-500 py-0.5 font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr>
              {[0, 1, 2].map((i) => (
                <td key={i} className="h-16 border border-neutral-500" />
              ))}
            </tr>
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-[8.5pt] text-neutral-600">※ 作業の実績は作業実績入力の画面で登録してください。図面・検査基準書は最新版を確認のうえ作業してください。</p>
    </Sheet>
  );
}

function PrintInfoCell({ label, value }: { label: string; value: string }) {
  return (
    <>
      <th className="w-[6.5em] border border-neutral-500 bg-neutral-100 px-1.5 py-1 text-left font-medium whitespace-nowrap">{label}</th>
      <td className="border border-neutral-500 px-1.5 py-1">{value}</td>
    </>
  );
}
