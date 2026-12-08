import { closingDateFor } from "@/lib/calculations/payment-terms";
import { addBusinessDays, parseDate, toISODate } from "@/lib/dates";
import { formatDate, formatYen } from "@/lib/formatting";
import type { ID, ISODate } from "@/types/common";
import type { Database } from "@/types/database";
import { buildPaidIndex, invoiceBalance, isOverdue, unallocatedOf } from "./billing";
import { buildStockIndex, itemKey } from "./inventory";
import { memoByDb } from "./memo";
import { buildReceivedIndex } from "./purchasing";
import { buildShippedIndex, isLineDelayed } from "./sales";

/**
 * 対応が必要な業務の通知。保存せず、業務データから毎回判定する
 * （対応すれば、その場で通知から消える）。
 */
export type NoticeSeverity = "critical" | "warning" | "info";

export type NoticeCategory = "納期" | "在庫" | "購買" | "生産" | "工数" | "出荷" | "請求" | "見積" | "勤怠" | "棚卸";

export interface Notice {
  id: string;
  severity: NoticeSeverity;
  category: NoticeCategory;
  title: string;
  detail: string;
  href: string;
  /** 並べ替えに使う日付（期限・予定日） */
  date: ISODate;
}

const SEVERITY_RANK: Record<NoticeSeverity, number> = { critical: 0, warning: 1, info: 2 };

const md = (d: ISODate) => formatDate(d, "M/d");

export const businessNotices = memoByDb((db: Database, today: ISODate): Notice[] => {
  const notices: Notice[] = [];
  const holidays = new Set(db.settings.companyHolidays);
  const soon = toISODate(addBusinessDays(parseDate(today), 3, holidays));
  const customerName = new Map(db.customers.map((c) => [c.id, c.shortName || c.name]));
  const shipped = buildShippedIndex(db);

  // 納期：確定納期を過ぎて出荷が終わっていない受注、納期が迫っているのに出荷の準備ができていない受注
  for (const order of db.salesOrders) {
    if (order.cancelled) continue;
    const delayed = order.lines.filter((l) => isLineDelayed(l, shipped.get(l.id) ?? 0, today));
    if (delayed.length > 0) {
      const due = delayed.map((l) => l.confirmedDate).sort()[0]!;
      notices.push({
        id: `delay-${order.id}`,
        severity: "critical",
        category: "納期",
        title: `納期遅延 ${order.number}`,
        detail: `${customerName.get(order.customerId) ?? ""}・確定納期 ${md(due)}（未出荷 ${delayed.length}明細）`,
        href: `/orders/${order.id}`,
        date: due,
      });
      continue;
    }
    const tight = order.lines.filter((l) => {
      const remaining = l.quantity - (shipped.get(l.id) ?? 0);
      return remaining > 0 && l.confirmedDate >= today && l.confirmedDate <= soon && l.allocatedQty < remaining;
    });
    if (tight.length > 0) {
      const due = tight.map((l) => l.confirmedDate).sort()[0]!;
      notices.push({
        id: `due-soon-${order.id}`,
        severity: "warning",
        category: "納期",
        title: `納期間近・未完成 ${order.number}`,
        detail: `${customerName.get(order.customerId) ?? ""}・確定納期 ${md(due)}。出荷できる製品がまだそろっていません`,
        href: `/orders/${order.id}`,
        date: due,
      });
    }
  }

  // 在庫：安全在庫を割った材料、発注点を割って発注残でも足りない材料
  const stock = buildStockIndex(db.inventoryTransactions);
  const received = buildReceivedIndex(db);
  const onOrder = new Map<ID, number>();
  for (const po of db.purchaseOrders) {
    if (po.state !== "ordered") continue;
    for (const l of po.lines) onOrder.set(l.materialId, (onOrder.get(l.materialId) ?? 0) + Math.max(0, l.quantity - (received.get(l.id) ?? 0)));
  }
  const unitName = new Map(db.units.map((u) => [u.id, u.name]));
  for (const m of db.materials) {
    if (!m.active) continue;
    const qty = stock.byItem.get(itemKey("material", m.id)) ?? 0;
    const incoming = onOrder.get(m.id) ?? 0;
    const unit = unitName.get(m.unitId) ?? "";
    if (qty < m.safetyStock) {
      notices.push({
        id: `stock-short-${m.id}`,
        severity: "critical",
        category: "在庫",
        title: `材料の在庫不足 ${m.name}`,
        detail: `在庫 ${qty}${unit}（安全在庫 ${m.safetyStock}${unit}）${incoming > 0 ? `・発注残 ${incoming}${unit}` : "・発注残なし"}`,
        href: `/inventory/materials?focus=${m.id}`,
        date: today,
      });
    } else if (qty <= m.reorderPoint && qty + incoming <= m.reorderPoint) {
      notices.push({
        id: `stock-reorder-${m.id}`,
        severity: "warning",
        category: "在庫",
        title: `発注点を下回った材料 ${m.name}`,
        detail: `在庫 ${qty}${unit}（発注点 ${m.reorderPoint}${unit}）。発注を検討してください`,
        href: `/inventory/materials?focus=${m.id}`,
        date: today,
      });
    }
  }

  // 購買：納入予定日を過ぎても入荷していない発注
  const supplierName = new Map(db.suppliers.map((s) => [s.id, s.shortName || s.name]));
  for (const po of db.purchaseOrders) {
    if (po.state !== "ordered") continue;
    const late = po.lines.filter((l) => l.dueDate < today && (received.get(l.id) ?? 0) < l.quantity);
    if (late.length === 0) continue;
    const due = late.map((l) => l.dueDate).sort()[0]!;
    notices.push({
      id: `po-late-${po.id}`,
      severity: "warning",
      category: "購買",
      title: `入荷遅れ ${po.number}`,
      detail: `${supplierName.get(po.supplierId) ?? ""}・納入予定 ${md(due)}。仕入先に納期を確認してください`,
      href: `/purchasing/${po.id}`,
      date: due,
    });
  }

  // 生産：中断中の指示、開始予定日を過ぎても着手していない指示
  for (const o of db.productionOrders) {
    if (o.status === "on_hold") {
      notices.push({
        id: `prod-hold-${o.id}`,
        severity: "warning",
        category: "生産",
        title: `生産指示の中断 ${o.number}`,
        detail: o.note.split("\n").reverse().find((l) => l.startsWith("【中断】"))?.replace("【中断】", "理由：") ?? "中断の理由を確認してください",
        href: `/production/${o.id}`,
        date: o.plannedEnd,
      });
    } else if ((o.status === "planned" || o.status === "released") && o.plannedStart < today) {
      notices.push({
        id: `prod-late-${o.id}`,
        severity: "warning",
        category: "生産",
        title: `未着手 ${o.number}`,
        detail: `開始予定 ${md(o.plannedStart)} を過ぎています${o.status === "planned" ? "（製造指示が未発行）" : ""}`,
        href: `/production/${o.id}`,
        date: o.plannedStart,
      });
    }
  }

  // 出荷：予定日を迎えた出荷予定
  for (const s of db.shipments) {
    if (s.state !== "planned" || s.plannedDate > today) continue;
    const past = s.plannedDate < today;
    notices.push({
      id: `ship-${s.id}`,
      severity: past ? "warning" : "info",
      category: "出荷",
      title: `${past ? "出荷予定日を過ぎた出荷" : "本日の出荷"} ${s.number}`,
      detail: `${customerName.get(s.customerId) ?? ""}・出荷予定 ${md(s.plannedDate)}`,
      href: `/shipments/${s.id}`,
      date: s.plannedDate,
    });
  }

  // 出荷：出荷したのに売上を確定していない出荷（請求の締めに入らない）
  for (const s of db.shipments) {
    if (s.state !== "shipped" || s.saleId || !s.shipDate) continue;
    notices.push({
      id: `unsold-${s.id}`,
      severity: s.shipDate < today ? "warning" : "info",
      category: "出荷",
      title: `売上の未確定 ${s.number}`,
      detail: `${customerName.get(s.customerId) ?? ""}・${md(s.shipDate)} 出荷。売上を確定すると請求の対象になります`,
      href: `/shipments/${s.id}`,
      date: s.shipDate,
    });
  }

  // 請求：支払期限を過ぎた請求、締日を過ぎたのに請求書を作っていない売上
  const paid = buildPaidIndex(db);
  for (const inv of db.invoices) {
    const amount = paid.get(inv.id) ?? 0;
    if (!isOverdue(inv, amount, today)) continue;
    notices.push({
      id: `inv-overdue-${inv.id}`,
      severity: "critical",
      category: "請求",
      title: `入金期限超過 ${inv.number}`,
      detail: `${customerName.get(inv.customerId) ?? ""}・期限 ${md(inv.dueDate)}・残高 ${formatYen(invoiceBalance(inv, amount))}`,
      href: `/invoices/${inv.id}`,
      date: inv.dueDate,
    });
  }
  const termOf = new Map(db.paymentTerms.map((t) => [t.id, t]));
  const unbilled = new Map<ID, { count: number; closing: ISODate }>();
  for (const sale of db.sales) {
    if (sale.invoiceId) continue;
    const customer = db.customers.find((c) => c.id === sale.customerId);
    const term = customer ? termOf.get(customer.paymentTermId) : undefined;
    if (!term) continue;
    const closing = closingDateFor(sale.salesDate, term.closingDay);
    if (closing >= today) continue;
    const cur = unbilled.get(sale.customerId);
    unbilled.set(sale.customerId, { count: (cur?.count ?? 0) + 1, closing: cur && cur.closing < closing ? cur.closing : closing });
  }
  for (const [customerId, u] of unbilled) {
    notices.push({
      id: `unbilled-${customerId}`,
      severity: "warning",
      category: "請求",
      title: `請求書の未作成 ${customerName.get(customerId) ?? ""}`,
      detail: `締日 ${md(u.closing)} を過ぎた未請求の売上が ${u.count}件あります`,
      href: `/invoices/new?customer=${customerId}`,
      date: u.closing,
    });
  }

  // 請求：請求に割り当てていない入金（入金の消込が残っている）
  for (const p of db.payments) {
    const rest = unallocatedOf(p);
    if (rest <= 0) continue;
    notices.push({
      id: `unallocated-${p.id}`,
      severity: "warning",
      category: "請求",
      title: `未消込の入金 ${p.number}`,
      detail: `${customerName.get(p.customerId) ?? ""}・${md(p.date)} 入金・未消込 ${formatYen(rest)}`,
      href: `/payments/${p.id}`,
      date: p.date,
    });
  }

  // 見積：有効期限が近い提出済み・商談中の見積
  const weekLater = toISODate(addBusinessDays(parseDate(today), 5, holidays));
  for (const q of db.quotations) {
    if ((q.status !== "submitted" && q.status !== "negotiating") || q.validUntil < today || q.validUntil > weekLater) continue;
    notices.push({
      id: `quote-expiring-${q.id}`,
      severity: "info",
      category: "見積",
      title: `有効期限が近い見積 ${q.number}`,
      detail: `${customerName.get(q.customerId) ?? ""}・有効期限 ${md(q.validUntil)}`,
      href: `/quotations/${q.id}`,
      date: q.validUntil,
    });
  }

  const employeeName = new Map(db.employees.map((e) => [e.id, e.name]));

  // 工数：前日以前に開始したまま終了していない作業（作業時間が正しく記録できない）
  const orderNumber = new Map(db.productionOrders.map((o) => [o.id, o.number]));
  for (const w of db.workSessions) {
    const started = w.startedAt.slice(0, 10);
    if (started >= today) continue;
    notices.push({
      id: `session-${w.id}`,
      severity: "warning",
      category: "工数",
      title: `作業の終了漏れ ${employeeName.get(w.employeeId) ?? ""}`,
      detail: `${orderNumber.get(w.productionOrderId) ?? ""}・${md(started)} に開始した作業が終了していません`,
      href: "/work-records/entry",
      date: started,
    });
  }

  // 勤怠：前日以前の退勤打刻漏れ
  for (const a of db.attendance) {
    if (!a.clockIn || a.clockOut || a.date >= today) continue;
    notices.push({
      id: `att-${a.id}`,
      severity: "warning",
      category: "勤怠",
      title: `退勤の打刻漏れ ${employeeName.get(a.employeeId) ?? ""}`,
      detail: `${md(a.date)} の退勤時刻が登録されていません`,
      href: `/attendance?date=${a.date}`,
      date: a.date,
    });
  }

  // 棚卸：実施中の棚卸
  for (const st of db.stocktakes) {
    if (st.status !== "counting") continue;
    notices.push({
      id: `stocktake-${st.id}`,
      severity: "info",
      category: "棚卸",
      title: `棚卸の実施中 ${st.number}`,
      detail: "実棚数を入力して確定してください",
      href: `/inventory/stocktaking?id=${st.id}`,
      date: st.date,
    });
  }

  return notices.sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || a.date.localeCompare(b.date));
});
