import { formatDate, formatYen } from "@/lib/formatting";
import type { Database } from "@/types/database";
import { memoByDb } from "./memo";

/**
 * 全体検索（ヘッダーの検索・Ctrl+K）の検索対象。
 * 伝票は番号・取引先名・件名・品名で、マスタはコード・名称・フリガナで探せる。
 */

export type SearchGroupId = "document" | "partner" | "item" | "employee";

export const SEARCH_GROUPS: { id: SearchGroupId; title: string }[] = [
  { id: "document", title: "伝票" },
  { id: "partner", title: "取引先" },
  { id: "item", title: "製品・材料" },
  { id: "employee", title: "社員" },
];

export interface SearchEntry {
  key: string;
  group: SearchGroupId;
  /** 種類（見積・受注・顧客など） */
  kind: string;
  /** 伝票番号・コード */
  code: string;
  title: string;
  sub: string;
  href: string;
  /** 新しい順に並べるための日付（マスタは空） */
  date: string;
  /** 検索用に整えた文字列 */
  text: string;
  /** 一覧画面（「一覧で探す」の移動先） */
  listHref: string;
}

/** 全角・半角、大文字・小文字の違いを無視する */
export function normalizeQuery(value: string): string {
  return value.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

const join = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(" · ");

export const searchIndex = memoByDb((db: Database): SearchEntry[] => {
  const customers = new Map(db.customers.map((c) => [c.id, c]));
  const suppliers = new Map(db.suppliers.map((s) => [s.id, s]));
  const products = new Map(db.products.map((p) => [p.id, p]));
  const entries: SearchEntry[] = [];
  const customerText = (id: string) => {
    const c = customers.get(id);
    return c ? `${c.name} ${c.shortName} ${c.kana} ${c.code}` : "";
  };
  const customerName = (id: string) => customers.get(id)?.name ?? "";
  const productNames = (lines: readonly { productId: string }[]) => lines.map((l) => products.get(l.productId)?.name ?? "").join(" ");

  const push = (e: Omit<SearchEntry, "text"> & { words: string }) => {
    const { words, ...rest } = e;
    entries.push({ ...rest, text: normalizeQuery(`${e.code} ${e.title} ${words}`) });
  };

  for (const q of db.quotations) {
    push({ key: `qt-${q.id}`, group: "document", kind: "見積", code: q.number, title: customerName(q.customerId), sub: join(formatDate(q.issueDate), q.subject), href: `/quotations/${q.id}`, listHref: "/quotations", date: q.issueDate, words: `${customerText(q.customerId)} ${q.subject} ${productNames(q.lines)}` });
  }
  for (const o of db.salesOrders) {
    push({ key: `so-${o.id}`, group: "document", kind: "受注", code: o.number, title: customerName(o.customerId), sub: join(formatDate(o.orderDate), o.customerPoNumber && `注文番号 ${o.customerPoNumber}`, o.cancelled ? "取消" : null), href: `/orders/${o.id}`, listHref: "/orders", date: o.orderDate, words: `${customerText(o.customerId)} ${o.customerPoNumber} ${productNames(o.lines)}` });
  }
  for (const p of db.purchaseOrders) {
    const s = suppliers.get(p.supplierId);
    push({ key: `po-${p.id}`, group: "document", kind: "発注", code: p.number, title: s?.name ?? "", sub: join(formatDate(p.orderDate), p.state === "cancelled" ? "取消" : null), href: `/purchasing/${p.id}`, listHref: "/purchasing", date: p.orderDate, words: s ? `${s.name} ${s.shortName} ${s.kana} ${s.code}` : "" });
  }
  for (const m of db.productionOrders) {
    const p = products.get(m.productId);
    push({ key: `mo-${m.id}`, group: "document", kind: "生産指示", code: m.number, title: p?.name ?? "", sub: join(`${formatDate(m.plannedStart)}〜${formatDate(m.plannedEnd)}`, `${m.quantity.toLocaleString("ja-JP")}個`), href: `/production/${m.id}`, listHref: "/production", date: m.plannedStart, words: p ? `${p.code} ${p.name}` : "" });
  }
  for (const s of db.shipments) {
    push({ key: `sh-${s.id}`, group: "document", kind: "出荷", code: s.number, title: customerName(s.customerId), sub: join(formatDate(s.shipDate ?? s.plannedDate), s.state === "cancelled" ? "取消" : null), href: `/shipments/${s.id}`, listHref: "/shipments", date: s.shipDate ?? s.plannedDate, words: `${customerText(s.customerId)} ${productNames(s.lines)}` });
  }
  for (const s of db.sales) {
    push({ key: `sa-${s.id}`, group: "document", kind: "売上", code: s.number, title: customerName(s.customerId), sub: join(formatDate(s.salesDate), `税抜 ${formatYen(s.subtotal)}`), href: `/sales/${s.id}`, listHref: "/sales", date: s.salesDate, words: `${customerText(s.customerId)} ${productNames(s.lines)}` });
  }
  for (const i of db.invoices) {
    push({ key: `iv-${i.id}`, group: "document", kind: "請求", code: i.number, title: customerName(i.customerId), sub: join(formatDate(i.issueDate), formatYen(i.total), i.state === "cancelled" ? "取消" : null), href: `/invoices/${i.id}`, listHref: "/invoices", date: i.issueDate, words: customerText(i.customerId) });
  }
  for (const p of db.payments) {
    push({ key: `pm-${p.id}`, group: "document", kind: "入金", code: p.number, title: customerName(p.customerId), sub: join(formatDate(p.date), formatYen(p.amount)), href: `/payments/${p.id}`, listHref: "/payments", date: p.date, words: customerText(p.customerId) });
  }
  for (const st of db.stocktakes) {
    push({ key: `st-${st.id}`, group: "document", kind: "棚卸", code: st.number, title: `${formatDate(st.date)} の棚卸`, sub: `${st.lines.length}品目`, href: `/inventory/stocktaking?id=${st.id}`, listHref: "/inventory/stocktaking", date: st.date, words: "" });
  }

  for (const c of db.customers) {
    push({ key: `cu-${c.id}`, group: "partner", kind: "顧客", code: c.code, title: c.name, sub: join(c.address, c.active ? null : "無効"), href: `/masters/customers/${c.id}`, listHref: "/masters/customers", date: "", words: `${c.shortName} ${c.kana} ${c.contactName} ${c.phone}` });
  }
  for (const s of db.suppliers) {
    push({ key: `su-${s.id}`, group: "partner", kind: "仕入先", code: s.code, title: s.name, sub: join(s.address, s.active ? null : "無効"), href: `/masters/suppliers/${s.id}`, listHref: "/masters/suppliers", date: "", words: `${s.shortName} ${s.kana} ${s.phone}` });
  }
  for (const p of db.products) {
    push({ key: `pr-${p.id}`, group: "item", kind: "製品", code: p.code, title: p.name, sub: join(p.category, p.drawingNo && `図番 ${p.drawingNo}`, p.active ? null : "無効"), href: `/masters/products/${p.id}`, listHref: "/masters/products", date: "", words: `${p.category} ${p.drawingNo}` });
  }
  for (const m of db.materials) {
    push({ key: `ma-${m.id}`, group: "item", kind: "材料", code: m.code, title: m.name, sub: join(m.grade, m.spec, m.active ? null : "無効"), href: `/masters/materials/${m.id}`, listHref: "/masters/materials", date: "", words: `${m.grade} ${m.spec}` });
  }
  const departments = new Map(db.departments.map((d) => [d.id, d.name]));
  for (const e of db.employees) {
    push({ key: `em-${e.id}`, group: "employee", kind: "社員", code: e.code, title: e.name, sub: join(departments.get(e.departmentId), e.position, e.active ? null : "退職"), href: `/masters/employees/${e.id}`, listHref: "/masters/employees", date: "", words: `${e.kana}` });
  }
  return entries;
});

export interface SearchResultGroup {
  id: SearchGroupId;
  title: string;
  entries: SearchEntry[];
  /** 一致した件数（表示は上限まで） */
  total: number;
}

/**
 * 検索語（空白区切りはすべてを含むもの）で探す。
 * 番号・コードが一致・前方一致するものを先に、伝票は新しいものから並べる。
 */
export function searchEntries(index: readonly SearchEntry[], query: string, limit = 5): SearchResultGroup[] {
  const q = normalizeQuery(query);
  if (!q) return [];
  const words = q.split(" ");
  const score = (e: SearchEntry) => {
    const code = e.code.toLowerCase();
    if (code === q) return 0;
    if (code.startsWith(q)) return 1;
    if (normalizeQuery(e.title).startsWith(q)) return 2;
    return 3;
  };
  const hits = index.filter((e) => words.every((w) => e.text.includes(w)));
  return SEARCH_GROUPS.map((g) => {
    const list = hits.filter((e) => e.group === g.id).sort((a, b) => score(a) - score(b) || (a.date < b.date ? 1 : a.date > b.date ? -1 : 0) || a.code.localeCompare(b.code, "ja", { numeric: true }));
    return { ...g, entries: list.slice(0, limit), total: list.length };
  }).filter((g) => g.total > 0);
}
