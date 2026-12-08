/**
 * 帳票（見積書・注文書・製造指示書・納品書・請求書）の内容。
 * 画面の印刷プレビュー（HTML）と PDF 保存は、どちらもここで作った内容を描くだけにして、
 * 金額・明細・記載事項が食い違わないようにする。
 */
import { calcDocumentTotals } from "@/lib/calculations/documents";
import { lineAmount, roundQty } from "@/lib/calculations/money";
import { describePaymentTerm } from "@/lib/calculations/payment-terms";
import { formatDuration } from "@/lib/calculations/time";
import { formatDate, formatNumber, formatYen } from "@/lib/formatting";
import { PRIORITY } from "@/lib/status";
import type { Database } from "@/types/database";
import type { Invoice, ProductionOrder, PurchaseOrder, Quotation, Shipment } from "@/types/transactions";

export const DOC_TYPES = {
  quotation: { label: "見積書", back: (id: string) => `/quotations/${id}`, list: "/quotations", listLabel: "見積一覧" },
  "purchase-order": { label: "注文書", back: (id: string) => `/purchasing/${id}`, list: "/purchasing", listLabel: "発注一覧" },
  "production-order": { label: "製造指示書", back: (id: string) => `/production/${id}`, list: "/production", listLabel: "生産指示一覧" },
  "delivery-note": { label: "納品書", back: (id: string) => `/shipments/${id}`, list: "/shipments", listLabel: "出荷一覧" },
  invoice: { label: "請求書", back: (id: string) => `/invoices/${id}`, list: "/invoices", listLabel: "請求一覧" },
} as const;
export type DocType = keyof typeof DOC_TYPES;

export const isDocType = (v: string): v is DocType => v in DOC_TYPES;

/** 明細の行数がこれより少ないときは空行で埋め、帳票の見た目をそろえる */
export const MIN_ROWS = 8;

export interface DocPair {
  label: string;
  value: string;
}

export interface DocCell {
  text: string;
  /** 2行目（品番・仕様など、小さい文字で出す） */
  sub?: string;
}

export interface DocColumn {
  header: string;
  /** 幅（用紙の幅に対する %）。指定しない列が残りの幅を使う */
  width?: number;
  align?: "left" | "center" | "right";
}

export interface DocTable {
  title?: string;
  columns: DocColumn[];
  rows: DocCell[][];
  /** 行がこれより少ないときは空行で埋める */
  minRows?: number;
  /** 行がないときの表示（空行で埋めない表） */
  emptyText?: string;
  /** 記入欄の行（空欄を高めにとる） */
  tall?: boolean;
}

export interface DocModel {
  docType: DocType;
  /** 帳票の種類（見積書・請求書など） */
  label: string;
  number: string;
  /** 印刷・PDF 保存のファイル名（拡張子なし） */
  fileBase: string;
  /** 帳票の題名（御見積書 など） */
  title: string;
  /** 右上の番号・日付 */
  meta: DocPair[];
  /** 宛先と金額（見積書・注文書・納品書・請求書） */
  party?: {
    recipient: string;
    attention?: string;
    greeting: string;
    subject?: string;
    amountLabel: string;
    amount: number;
  };
  /** 発行元（自社） */
  issuer?: {
    name: string;
    lines: string[];
    person?: string;
    registrationNo?: string;
  };
  /** 項目と内容の表（製造指示書） */
  info?: DocPair[];
  terms: DocPair[];
  tables: DocTable[];
  totals?: { rows: { label: string; value: string; strong?: boolean }[]; note?: string };
  note: string;
  stamps?: string[];
  footnote?: string;
}

/** 帳票の元になる伝票。業務データの中のオブジェクトをそのまま返す（同じ入力に同じ参照） */
export function findDocumentRecord(db: Database, doc: string, id: string): Quotation | PurchaseOrder | ProductionOrder | Shipment | Invoice | undefined {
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

/** 取り消した伝票は帳票にしない（理由と、代わりにできること） */
export function cancelledDocumentMessage(doc: DocType, record: NonNullable<ReturnType<typeof findDocumentRecord>>): { title: string; description: string; label: string } | null {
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

/** 帳票の内容を作る。伝票がない・取り消した伝票なら null */
export function buildDocument(db: Database, doc: DocType, id: string): DocModel | null {
  const record = findDocumentRecord(db, doc, id);
  if (!record || cancelledDocumentMessage(doc, record)) return null;
  switch (doc) {
    case "quotation":
      return quotationDocument(db, record as Quotation);
    case "purchase-order":
      return purchaseOrderDocument(db, record as PurchaseOrder);
    case "production-order":
      return productionOrderDocument(db, record as ProductionOrder);
    case "delivery-note":
      return deliveryNoteDocument(db, record as Shipment);
    case "invoice":
      return invoiceDocument(db, record as Invoice);
  }
}

/** ファイル名に使えない文字を除く */
export function safeFileName(name: string): string {
  return name.replace(/[\\/:*?"<>|]/g, "").replace(/\s+/g, " ").trim();
}

const nameOf = (items: readonly { id: string; name: string }[], id: string | null | undefined) => (id ? (items.find((x) => x.id === id)?.name ?? "") : "");

function issuerOf(db: Database, person?: { label: string; name: string }, withRegistration = false): DocModel["issuer"] {
  const c = db.settings.company;
  return {
    name: c.name,
    lines: [`〒${c.postalCode} ${c.address}`, `TEL ${c.phone}${c.fax ? `　FAX ${c.fax}` : ""}`],
    person: person?.name ? `${person.label}：${person.name}` : undefined,
    registrationNo: withRegistration && c.invoiceRegistrationNo ? `登録番号 ${c.invoiceRegistrationNo}` : undefined,
  };
}

function attentionOf(contactDept: string | undefined, contactName: string | undefined): string | undefined {
  if (!contactName) return undefined;
  return `${contactDept ? `${contactDept}　` : ""}${contactName} 様`;
}

/** 品名・数量・単位・単価・金額の明細（見積書・注文書・納品書） */
const LINE_COLUMNS: DocColumn[] = [
  { header: "No.", width: 6, align: "center" },
  { header: "品名・仕様" },
  { header: "数量", width: 12, align: "right" },
  { header: "単位", width: 7, align: "center" },
  { header: "単価", width: 13, align: "right" },
  { header: "金額", width: 15, align: "right" },
];

interface LineInput {
  name: string;
  sub?: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  extra?: string;
}

function linesTable(lines: LineInput[], extraHeader?: string): DocTable {
  const columns: DocColumn[] = extraHeader ? [...LINE_COLUMNS, { header: extraHeader, width: 12, align: "center" }] : LINE_COLUMNS;
  return {
    columns,
    rows: lines.map((l, i) => [
      { text: String(i + 1) },
      { text: l.name, sub: l.sub || undefined },
      { text: formatNumber(l.quantity, 3) },
      { text: l.unit },
      { text: formatNumber(l.unitPrice, 2) },
      { text: formatNumber(lineAmount(l.quantity, l.unitPrice)) },
      ...(extraHeader ? [{ text: l.extra ?? "" }] : []),
    ]),
    minRows: MIN_ROWS,
  };
}

function totalsRows(subtotal: number, tax: number, total: number, taxRate: number, totalLabel = "合計（税込）"): NonNullable<DocModel["totals"]>["rows"] {
  return [
    { label: "小計（税抜）", value: formatYen(subtotal) },
    { label: `消費税（${taxRate}%）`, value: formatYen(tax) },
    { label: totalLabel, value: formatYen(total), strong: true },
  ];
}

function quotationDocument(db: Database, q: Quotation): DocModel {
  const customer = db.customers.find((c) => c.id === q.customerId);
  const totals = calcDocumentTotals(q.lines, q.taxRate, db.settings.taxRounding);
  return {
    docType: "quotation",
    label: "見積書",
    number: q.number,
    fileBase: safeFileName(`見積書_${q.number}_${customer?.name ?? ""}`),
    title: "御見積書",
    meta: [
      { label: "見積番号", value: q.number },
      { label: "見積日", value: formatDate(q.issueDate) },
      { label: "有効期限", value: formatDate(q.validUntil) },
    ],
    party: {
      recipient: customer?.name ?? "",
      attention: attentionOf(customer?.contactDept, customer?.contactName),
      greeting: "下記のとおりお見積り申し上げます。",
      subject: q.subject,
      amountLabel: "御見積金額",
      amount: totals.total,
    },
    issuer: issuerOf(db, { label: "担当", name: nameOf(db.employees, q.salesRepId) }),
    terms: [
      { label: "納期", value: q.deliveryTerms },
      { label: "受渡場所", value: q.deliveryPlace },
      { label: "お支払条件", value: q.paymentTerms },
      { label: "有効期限", value: formatDate(q.validUntil) },
    ].filter((t) => t.value),
    tables: [
      linesTable(
        q.lines.map((l) => {
          const product = db.products.find((p) => p.id === l.productId);
          return { name: l.itemName, sub: l.note, quantity: l.quantity, unit: nameOf(db.units, product?.unitId), unitPrice: l.unitPrice };
        }),
      ),
    ],
    totals: { rows: totalsRows(totals.subtotal, totals.tax, totals.total, q.taxRate) },
    note: q.note,
  };
}

function purchaseOrderDocument(db: Database, po: PurchaseOrder): DocModel {
  const supplier = db.suppliers.find((s) => s.id === po.supplierId);
  const term = db.paymentTerms.find((t) => t.id === supplier?.paymentTermId);
  const location = db.locations.find((l) => l.id === po.deliveryLocationId);
  const company = db.settings.company;
  const totals = calcDocumentTotals(
    po.lines.map((l) => ({ quantity: l.quantity, unitPrice: l.unitPrice, unitCost: 0 })),
    po.taxRate,
    db.settings.taxRounding,
  );
  return {
    docType: "purchase-order",
    label: "注文書",
    number: po.number,
    fileBase: safeFileName(`注文書_${po.number}_${supplier?.name ?? ""}`),
    title: "注文書",
    meta: [
      { label: "注文番号", value: po.number },
      { label: "注文日", value: formatDate(po.orderDate) },
    ],
    party: {
      recipient: supplier?.name ?? "",
      attention: supplier?.contactName ? `${supplier.contactName} 様` : undefined,
      greeting: "下記のとおり注文いたします。納期どおりの納入をお願いいたします。",
      amountLabel: "注文金額",
      amount: totals.total,
    },
    issuer: issuerOf(db, { label: "購買担当", name: nameOf(db.employees, po.buyerId) }),
    terms: [
      { label: "納入場所", value: `${company.name} ${location?.name ?? ""}（${company.address}）` },
      { label: "お支払条件", value: term ? `${describePaymentTerm(term)}・${term.method}` : "" },
      { label: "取引条件", value: supplier?.tradeTerms ?? "" },
    ].filter((t) => t.value),
    tables: [
      linesTable(
        po.lines.map((l) => {
          const m = db.materials.find((x) => x.id === l.materialId);
          return {
            name: m?.name ?? "",
            sub: [[m?.code, m?.grade, m?.spec].filter(Boolean).join("・"), l.note].filter(Boolean).join("　"),
            quantity: l.quantity,
            unit: nameOf(db.units, m?.unitId),
            unitPrice: l.unitPrice,
            extra: formatDate(l.dueDate),
          };
        }),
        "納期",
      ),
    ],
    totals: { rows: totalsRows(totals.subtotal, totals.tax, totals.total, po.taxRate) },
    note: po.note,
    footnote: "※ 納品書には注文番号を記載してください。納期に遅れる場合は、事前に購買担当までご連絡ください。",
  };
}

function deliveryNoteDocument(db: Database, s: Shipment): DocModel {
  const customer = db.customers.find((c) => c.id === s.customerId);
  const order = db.salesOrders.find((o) => o.id === s.salesOrderId);
  const location = db.locations.find((l) => l.id === s.locationId);
  const taxRate = order?.taxRate ?? db.settings.taxRate;
  const rows = s.lines.map((sl) => {
    const line = order?.lines.find((l) => l.id === sl.salesOrderLineId);
    const product = db.products.find((p) => p.id === sl.productId);
    return { sl, line, product };
  });
  const totals = calcDocumentTotals(
    rows.map((r) => ({ quantity: r.sl.quantity, unitPrice: r.line?.unitPrice ?? 0, unitCost: 0 })),
    taxRate,
    db.settings.taxRounding,
  );
  return {
    docType: "delivery-note",
    label: "納品書",
    number: s.number,
    fileBase: safeFileName(`納品書_${s.number}_${customer?.name ?? ""}`),
    title: "納品書",
    meta: [
      { label: "納品書番号", value: s.number },
      { label: "納品日", value: formatDate(s.deliveryDate ?? s.plannedDate) },
      ...(order ? [{ label: "受注番号", value: order.number }] : []),
    ],
    party: {
      recipient: customer?.name ?? "",
      attention: attentionOf(customer?.contactDept, customer?.contactName),
      greeting: "毎度ありがとうございます。下記のとおり納品いたします。",
      amountLabel: "納品金額",
      amount: totals.total,
    },
    issuer: issuerOf(db, { label: "担当", name: nameOf(db.employees, order?.salesRepId) }),
    terms: [
      { label: "貴社注文番号", value: order?.customerPoNumber ?? "" },
      { label: "納品先", value: s.deliveryPlace },
      { label: "出荷日", value: s.shipDate ? formatDate(s.shipDate) : `${formatDate(s.plannedDate)}（予定）` },
      { label: "運送", value: s.carrier },
      { label: "出荷元", value: location?.name ?? "" },
    ].filter((t) => t.value),
    tables: [
      linesTable(
        rows.map((r) => ({
          name: r.line?.itemName ?? r.product?.name ?? "",
          sub: [r.product?.code, r.product?.drawingNo && `図番 ${r.product.drawingNo}`].filter(Boolean).join("・"),
          quantity: r.sl.quantity,
          unit: nameOf(db.units, r.product?.unitId),
          unitPrice: r.line?.unitPrice ?? 0,
        })),
      ),
    ],
    totals: { rows: totalsRows(totals.subtotal, totals.tax, totals.total, taxRate) },
    note: s.note,
    stamps: ["受領印"],
    footnote: "※ 内容をご確認のうえ、受領印をお願いいたします。数量の相違・破損などがありましたら、担当までご連絡ください。",
  };
}

const ROUNDING_LABEL = { floor: "切り捨て", ceil: "切り上げ", round: "四捨五入" } as const;

function invoiceDocument(db: Database, inv: Invoice): DocModel {
  const company = db.settings.company;
  const customer = db.customers.find((c) => c.id === inv.customerId);
  const term = db.paymentTerms.find((t) => t.id === customer?.paymentTermId);
  const sales = inv.saleIds.map((id) => db.sales.find((x) => x.id === id)).filter((x): x is NonNullable<typeof x> => Boolean(x));
  const rows = sales.flatMap((sale) => {
    const shipment = db.shipments.find((sh) => sh.id === sale.shipmentId);
    return sale.lines.map((l) => ({ date: sale.salesDate, slip: shipment?.number ?? sale.number, line: l, unit: nameOf(db.units, db.products.find((p) => p.id === l.productId)?.unitId) }));
  });
  return {
    docType: "invoice",
    label: "請求書",
    number: inv.number,
    fileBase: safeFileName(`請求書_${inv.number}_${customer?.name ?? ""}`),
    title: "請求書",
    meta: [
      { label: "請求書番号", value: inv.number },
      { label: "請求日", value: formatDate(inv.issueDate) },
      { label: "締日", value: formatDate(inv.closingDate) },
    ],
    party: {
      recipient: customer?.name ?? "",
      attention: attentionOf(customer?.contactDept, customer?.contactName),
      greeting: "毎度ありがとうございます。下記のとおりご請求申し上げます。",
      amountLabel: "ご請求金額",
      amount: inv.total,
    },
    issuer: issuerOf(db, undefined, true),
    terms: [
      { label: "お支払期限", value: formatDate(inv.dueDate) },
      { label: "お支払条件", value: term ? describePaymentTerm(term) : "" },
      { label: "対象期間", value: sales.length > 0 ? `${formatDate(sales[0]!.salesDate)} 〜 ${formatDate(inv.closingDate)}` : "" },
      { label: "お振込先", value: company.bankAccounts.join("\n") },
    ].filter((t) => t.value),
    tables: [
      {
        columns: [
          { header: "日付", width: 9, align: "center" },
          { header: "納品書番号", width: 16 },
          { header: "品名" },
          { header: "数量", width: 10, align: "right" },
          { header: "単位", width: 6, align: "center" },
          { header: "単価", width: 11, align: "right" },
          { header: "金額", width: 13, align: "right" },
        ],
        rows: rows.map((r) => [
          { text: formatDate(r.date, "MM/dd") },
          { text: r.slip },
          { text: r.line.itemName },
          { text: formatNumber(r.line.quantity, 3) },
          { text: r.unit },
          { text: formatNumber(r.line.unitPrice, 2) },
          { text: formatNumber(r.line.amount) },
        ]),
        minRows: MIN_ROWS,
      },
    ],
    totals: {
      rows: [
        { label: `${inv.taxRate}%対象（税抜）`, value: formatYen(inv.subtotal) },
        { label: `消費税（${inv.taxRate}%）`, value: formatYen(inv.tax) },
        { label: "ご請求金額（税込）", value: formatYen(inv.total), strong: true },
      ],
      note: `消費税は請求書ごとに税率別の合計額から計算しています（端数${ROUNDING_LABEL[db.settings.taxRounding]}）。`,
    },
    note: inv.note,
    footnote: "※ 恐れ入りますが、振込手数料は貴社にてご負担くださいますようお願いいたします。",
  };
}

function productionOrderDocument(db: Database, order: ProductionOrder): DocModel {
  const product = db.products.find((p) => p.id === order.productId);
  const unit = nameOf(db.units, product?.unitId);
  const salesOrder = order.salesOrderId ? db.salesOrders.find((o) => o.id === order.salesOrderId) : undefined;
  const line = salesOrder?.lines.find((l) => l.id === order.salesOrderLineId);
  const customer = salesOrder ? db.customers.find((c) => c.id === salesOrder.customerId) : undefined;
  const issueDate = (order.releasedAt ? order.releasedAt : order.createdAt).slice(0, 10);
  const bom = product?.bom ?? [];
  return {
    docType: "production-order",
    label: "製造指示書",
    number: order.number,
    fileBase: safeFileName(`製造指示書_${order.number}_${product?.name ?? ""}`),
    title: "製造指示書",
    meta: [
      { label: "指示番号", value: order.number },
      { label: "発行日", value: formatDate(issueDate) },
      { label: "優先度", value: PRIORITY[order.priority].label },
    ],
    info: [
      { label: "製品名", value: product?.name ?? "" },
      { label: "品番・図番", value: [product?.code, product?.drawingNo].filter(Boolean).join("　") },
      { label: "生産数量", value: `${formatNumber(order.quantity)} ${unit}` },
      { label: "開始予定日", value: formatDate(order.plannedStart) },
      { label: "完了予定日", value: formatDate(order.plannedEnd) },
      { label: "受注・納期", value: salesOrder ? `${salesOrder.number}　${customer?.name ?? ""}　納期 ${formatDate(line?.confirmedDate)}` : "見込生産" },
      { label: "担当部署", value: nameOf(db.departments, order.departmentId) },
      { label: "生産担当", value: nameOf(db.employees, order.managerId) },
    ],
    terms: [],
    tables: [
      {
        title: "工程",
        tall: true,
        columns: [
          { header: "工程", width: 6, align: "center" },
          { header: "工程名・指示事項" },
          { header: "担当", width: 13 },
          { header: "予定", width: 15 },
          { header: "計画工数", width: 10, align: "right" },
          { header: "良品", width: 9 },
          { header: "不良", width: 9 },
          { header: "確認", width: 8 },
        ],
        rows: order.steps.map((s) => [
          { text: String(s.seq) },
          { text: nameOf(db.processes, s.processId), sub: s.note || undefined },
          { text: nameOf(db.employees, s.assigneeId) },
          { text: `${formatDate(s.plannedStart.slice(0, 10), "M/d")} ${s.plannedStart.slice(11, 16)}〜\n${formatDate(s.plannedEnd.slice(0, 10), "M/d")} ${s.plannedEnd.slice(11, 16)}` },
          { text: formatDuration(s.standardMinutes) },
          { text: "" },
          { text: "" },
          { text: "" },
        ]),
      },
      {
        title: "使用材料",
        tall: true,
        emptyText: "材料の登録はありません",
        columns: [
          { header: "材料" },
          { header: "材質・規格", width: 22 },
          { header: "1個あたり", width: 13, align: "right" },
          { header: "所要量", width: 14, align: "right" },
          { header: "保管場所", width: 14 },
          { header: "出庫確認", width: 10 },
        ],
        rows: bom.map((b) => {
          const m = db.materials.find((x) => x.id === b.materialId);
          const mu = nameOf(db.units, m?.unitId);
          return [
            { text: m?.name ?? "", sub: m?.code },
            { text: [m?.grade, m?.spec].filter(Boolean).join("・") },
            { text: `${formatNumber(b.quantityPerUnit, 3)} ${mu}` },
            { text: `${formatNumber(roundQty(b.quantityPerUnit * order.quantity), 3)} ${mu}` },
            { text: nameOf(db.locations, m?.locationId) },
            { text: "" },
          ];
        }),
      },
    ],
    note: order.note,
    stamps: ["作成", "承認", "生産担当"],
    footnote: "※ 作業の実績は作業実績入力の画面で登録してください。図面・検査基準書は最新版を確認のうえ作業してください。",
  };
}
