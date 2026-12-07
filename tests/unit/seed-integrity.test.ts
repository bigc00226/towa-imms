import { describe, expect, it } from "vitest";
import { createInitialData } from "@/data/initial-data";
import { calcDocumentTotals } from "@/lib/calculations/documents";
import { taxAmount } from "@/lib/calculations/money";
import { hmToMinutes, overlaps } from "@/lib/calculations/time";
import { isBusinessDay, toISODate } from "@/lib/dates";
import { buildPaidIndex, unallocatedOf } from "@/selectors/billing";
import { buildAllocationIndex, buildStockIndex } from "@/selectors/inventory";
import { purchaseOrderStatus, receivedQtyOfLine } from "@/selectors/purchasing";
import { salesOrderStatus, shippedQtyOfLine } from "@/selectors/sales";
import type { Database } from "@/types/database";

/**
 * 初期データは基準日（初回起動日）によって中身が変わるため、
 * 年末年始・夏季休暇明け・期首・休日など、いくつかの基準日で作って整合性を確かめる。
 */
const BASE_DATES: [string, Date][] = [
  ["平日（12月）", new Date(2026, 11, 8, 10, 30)],
  ["年始の休み明け", new Date(2027, 0, 4, 9, 0)],
  ["夏季休暇明け", new Date(2026, 7, 17, 8, 45)],
  ["期首", new Date(2027, 3, 1, 13, 0)],
  ["振替休日", new Date(2026, 4, 6, 11, 0)],
  ["日曜日", new Date(2027, 1, 28, 15, 0)],
];

function duplicates(values: string[]): string[] {
  const seen = new Set<string>();
  const dup = new Set<string>();
  for (const v of values) (seen.has(v) ? dup : seen).add(v);
  return [...dup];
}

function checkIntegrity(db: Database, now: Date): string[] {
  const problems: string[] = [];
  const today = toISODate(now);
  const nowISO = now.toISOString();
  const ids = <T extends { id: string }>(xs: T[]) => new Set(xs.map((x) => x.id));
  const customers = ids(db.customers);
  const suppliers = ids(db.suppliers);
  const products = ids(db.products);
  const materials = ids(db.materials);
  const employees = ids(db.employees);
  const locations = ids(db.locations);
  const invoices = new Map(db.invoices.map((i) => [i.id, i]));
  const sales = new Map(db.sales.map((s) => [s.id, s]));

  // 伝票番号の重複
  const numbered: [string, { number: string }[]][] = [
    ["見積", db.quotations],
    ["受注", db.salesOrders],
    ["発注", db.purchaseOrders],
    ["入荷", db.receipts],
    ["生産指示", db.productionOrders],
    ["作業実績", db.workRecords],
    ["入出庫", db.inventoryTransactions],
    ["出荷", db.shipments],
    ["売上", db.sales],
    ["請求", db.invoices],
    ["入金", db.payments],
  ];
  for (const [label, rows] of numbered) {
    const dup = duplicates(rows.map((r) => r.number));
    if (dup.length) problems.push(`${label}の番号が重複：${dup.slice(0, 3).join(", ")}`);
  }

  // 在庫：保管場所ごとにも品目ごとにもマイナスにならない
  const stock = buildStockIndex(db.inventoryTransactions);
  for (const [key, qty] of stock.byLocation) if (qty < 0) problems.push(`在庫がマイナス：${key} = ${qty}`);
  for (const tx of db.inventoryTransactions) {
    if (!locations.has(tx.locationId)) problems.push(`入出庫 ${tx.number} の保管場所がない`);
    if (!(tx.itemType === "material" ? materials : products).has(tx.itemId)) problems.push(`入出庫 ${tx.number} の品目がない`);
    if (tx.createdAt > nowISO) problems.push(`入出庫 ${tx.number} が未来に登録されている`);
  }

  // 受注：出荷数は受注数以下、引当数は在庫を超えない
  const allocation = buildAllocationIndex(db);
  for (const [productId, allocated] of allocation) {
    const onHand = stock.byItem.get(`product:${productId}`) ?? 0;
    if (allocated > onHand + 1e-9) problems.push(`製品 ${productId} の引当 ${allocated} が在庫 ${onHand} を超えている`);
  }
  for (const so of db.salesOrders) {
    if (!customers.has(so.customerId)) problems.push(`受注 ${so.number} の顧客がない`);
    if (so.orderDate > today) problems.push(`受注 ${so.number} の受注日が未来`);
    for (const line of so.lines) {
      if (!products.has(line.productId)) problems.push(`受注 ${so.number} の製品がない`);
      const shipped = shippedQtyOfLine(db, line.id);
      if (shipped > line.quantity) problems.push(`受注 ${so.number} の出荷数 ${shipped} が受注数 ${line.quantity} を超えている`);
      if (line.allocatedQty < 0 || line.allocatedQty > line.quantity - shipped + 1e-9) problems.push(`受注 ${so.number} の引当数 ${line.allocatedQty} が不正`);
    }
  }

  // 発注：入荷数は発注数以下
  for (const po of db.purchaseOrders) {
    if (!suppliers.has(po.supplierId)) problems.push(`発注 ${po.number} の仕入先がない`);
    for (const line of po.lines) {
      if (!materials.has(line.materialId)) problems.push(`発注 ${po.number} の材料がない`);
      const received = receivedQtyOfLine(db, line.id);
      if (received > line.quantity + 1e-9) problems.push(`発注 ${po.number} の入荷数 ${received} が発注数 ${line.quantity} を超えている`);
    }
  }

  // 作業実績：同じ人の同じ時間帯に重ならない、出勤している時間の中にある
  const attendance = new Map(db.attendance.map((a) => [`${a.employeeId}|${a.date}`, a]));
  const byPersonDay = new Map<string, typeof db.workRecords>();
  for (const r of db.workRecords) {
    if (!employees.has(r.employeeId)) problems.push(`作業実績 ${r.number} の作業者がない`);
    if (r.date > today) problems.push(`作業実績 ${r.number} の日付が未来`);
    const key = `${r.employeeId}|${r.date}`;
    byPersonDay.set(key, [...(byPersonDay.get(key) ?? []), r]);
    const a = attendance.get(key);
    if (a) {
      if (!a.clockIn) problems.push(`作業実績 ${r.number} の日に出勤していない（${a.kind}）`);
      else if (hmToMinutes(r.startTime) < hmToMinutes(a.clockIn)) problems.push(`作業実績 ${r.number} が出勤前に始まっている`);
      if (a.clockOut && hmToMinutes(r.endTime) > hmToMinutes(a.clockOut)) problems.push(`作業実績 ${r.number} が退勤後に終わっている`);
    }
  }
  for (const rs of byPersonDay.values()) {
    for (let i = 0; i < rs.length; i++) {
      for (let j = i + 1; j < rs.length; j++) {
        const a = rs[i]!;
        const b = rs[j]!;
        if (overlaps(a.startTime, a.endTime, b.startTime, b.endTime)) problems.push(`作業実績 ${a.number} と ${b.number} の時間が重なっている`);
      }
    }
  }

  // 勤怠：退勤は出勤より後。退勤していないのは今日の分だけ
  for (const a of db.attendance) {
    if (a.date > today) problems.push(`勤怠 ${a.employeeId} ${a.date} が未来`);
    if (a.clockIn && a.clockOut && hmToMinutes(a.clockOut) <= hmToMinutes(a.clockIn)) problems.push(`勤怠 ${a.employeeId} ${a.date} の退勤が出勤より前`);
    if (a.clockIn && !a.clockOut && a.date !== today) problems.push(`勤怠 ${a.employeeId} ${a.date} の退勤が抜けている`);
  }

  // 売上：出荷と対応し、金額は明細の合計
  for (const s of db.sales) {
    const shipment = db.shipments.find((x) => x.id === s.shipmentId);
    if (!shipment || shipment.saleId !== s.id) problems.push(`売上 ${s.number} の出荷と対応していない`);
    const total = calcDocumentTotals(s.lines, s.taxRate, db.settings.taxRounding).subtotal;
    if (total !== s.subtotal) problems.push(`売上 ${s.number} の金額 ${s.subtotal} が明細の合計 ${total} と違う`);
    if (s.invoiceId && !invoices.has(s.invoiceId)) problems.push(`売上 ${s.number} の請求がない`);
  }

  // 請求：税抜額は売上の合計、税は1回だけ端数処理、入金の消込は請求額以下
  const paid = buildPaidIndex(db);
  for (const inv of db.invoices) {
    if (inv.state === "cancelled") continue;
    const subtotal = inv.saleIds.reduce((sum, id) => sum + (sales.get(id)?.subtotal ?? Number.NaN), 0);
    if (subtotal !== inv.subtotal) problems.push(`請求 ${inv.number} の税抜額 ${inv.subtotal} が売上の合計 ${subtotal} と違う`);
    if (inv.tax !== taxAmount(inv.subtotal, inv.taxRate, db.settings.taxRounding)) problems.push(`請求 ${inv.number} の消費税が違う`);
    if (inv.total !== inv.subtotal + inv.tax) problems.push(`請求 ${inv.number} の合計が違う`);
    if ((paid.get(inv.id) ?? 0) > inv.total) problems.push(`請求 ${inv.number} に請求額を超えて消し込んでいる`);
    for (const id of inv.saleIds) if (sales.get(id)?.invoiceId !== inv.id) problems.push(`請求 ${inv.number} と売上の対応が片方だけ`);
  }
  for (const p of db.payments) {
    if (unallocatedOf(p) < 0) problems.push(`入金 ${p.number} の消込額が入金額を超えている`);
    for (const a of p.allocations) {
      const inv = invoices.get(a.invoiceId);
      if (!inv) problems.push(`入金 ${p.number} の消込先の請求がない`);
      else if (inv.customerId !== p.customerId) problems.push(`入金 ${p.number} を別の顧客の請求に消し込んでいる`);
    }
    if (p.date > today) problems.push(`入金 ${p.number} の日付が未来`);
  }

  // 登録日時は現在より前
  const audited: [string, { createdAt: string }[]][] = [
    ["見積", db.quotations],
    ["受注", db.salesOrders],
    ["生産指示", db.productionOrders],
    ["出荷", db.shipments],
    ["請求", db.invoices],
  ];
  for (const [label, rows] of audited) {
    const future = rows.filter((r) => r.createdAt > nowISO);
    if (future.length) problems.push(`${label}に未来の登録日時がある（${future.length}件）`);
  }
  for (const log of db.auditLogs) if (log.at > nowISO) problems.push(`操作ログに未来の日時がある：${log.summary}`);

  return problems;
}

describe("初期データ", () => {
  for (const [label, now] of BASE_DATES) {
    it(`基準日が${label}（${toISODate(now)}）でも作成でき、整合性が保たれる`, () => {
      const db = createInitialData(now);
      expect(checkIntegrity(db, now)).toEqual([]);

      // 指示書の件数の目安を満たす
      expect(db.customers.length).toBeGreaterThanOrEqual(15);
      expect(db.suppliers.length).toBeGreaterThanOrEqual(10);
      expect(db.employees.length).toBeGreaterThanOrEqual(20);
      expect(db.products.length).toBeGreaterThanOrEqual(30);
      expect(db.materials.length).toBeGreaterThanOrEqual(25);
      expect(db.quotations.length).toBeGreaterThanOrEqual(30);
      expect(db.salesOrders.length).toBeGreaterThanOrEqual(25);
      expect(db.purchaseOrders.length).toBeGreaterThanOrEqual(20);
      expect(db.productionOrders.length).toBeGreaterThanOrEqual(20);
      expect(db.workRecords.length).toBeGreaterThanOrEqual(100);
      expect(db.inventoryTransactions.length).toBeGreaterThanOrEqual(100);
      expect(db.invoices.length).toBeGreaterThanOrEqual(20);

      // 今日の時点で進行中の業務が残っている
      const open = db.salesOrders.filter((o) => !["completed", "cancelled"].includes(salesOrderStatus(db, o)));
      expect(open.length).toBeGreaterThanOrEqual(3);
      expect(db.productionOrders.some((p) => p.status === "in_progress" || p.status === "released")).toBe(true);
      expect(db.purchaseOrders.some((p) => purchaseOrderStatus(db, p) === "ordered" || purchaseOrderStatus(db, p) === "partially_received")).toBe(true);
      expect(db.invoices.some((i) => i.state === "issued" && (buildPaidIndex(db).get(i.id) ?? 0) < i.total)).toBe(true);
      // 営業日なら今日の出勤打刻がある（休日にはない）
      const businessDay = isBusinessDay(now, new Set(db.settings.companyHolidays));
      expect(db.attendance.some((x) => x.date === toISODate(now) && x.clockIn !== null)).toBe(businessDay);
    }, 60_000);
  }

  it("同じ基準日なら毎回同じデータになる", () => {
    const now = new Date(2026, 11, 8, 10, 30);
    const a = createInitialData(now);
    const b = createInitialData(now);
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
  }, 60_000);
});
