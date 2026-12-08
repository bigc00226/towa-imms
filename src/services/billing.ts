import { taxAmount } from "@/lib/calculations/money";
import { closingDayMatches, dueDateFor } from "@/lib/calculations/payment-terms";
import { formatDate, formatYen } from "@/lib/formatting";
import { nextNumber } from "@/lib/numbering";
import { cancelWithReasonSchema, type CancelWithReasonInput } from "@/lib/validation/common";
import {
  closeBillingSchema,
  invoiceSchema,
  paymentAllocationsSchema,
  paymentSchema,
  updatePaymentSchema,
  type CloseBillingInput,
  type InvoiceInput,
  type PaymentAllocationsInput,
  type PaymentInput,
  type UpdatePaymentInput,
} from "@/lib/validation/billing";
import { invoiceBalance, paidAmountOf } from "@/selectors/billing";
import type { ID, ISODate } from "@/types/common";
import type { Database } from "@/types/database";
import type { Invoice, Payment, PaymentAllocation } from "@/types/transactions";
import { DomainError, ensure, getOrThrow, newAudited, parseInput, todayOf, touch, writeAudit, type Service, type ServiceContext } from "./core";

export type { CloseBillingInput, InvoiceInput, PaymentAllocationsInput, PaymentInput, UpdatePaymentInput } from "@/lib/validation/billing";

function dateOf(iso: ISODate): Date {
  return new Date(`${iso}T00:00:00`);
}

function customerLabel(db: Database, customerId: ID): string {
  const c = db.customers.find((x) => x.id === customerId);
  return c ? c.shortName || c.name : "";
}

/* ───────── 請求 ───────── */

function issueInvoice(db: Database, input: InvoiceInput, ctx: ServiceContext): ID {
  const customer = db.customers.find((c) => c.id === input.customerId);
  if (!customer) throw new DomainError("顧客が見つかりません", { field: "customerId" });
  ensure(input.closingDate <= todayOf(ctx), "締日が来てから請求書を作成してください（締日に未来の日付は入力できません）", "closingDate");
  const seen = new Set<ID>();
  const sales = input.saleIds.map((id) => {
    ensure(!seen.has(id), "同じ売上を2回選んでいます", "saleIds");
    seen.add(id);
    const sale = db.sales.find((s) => s.id === id);
    if (!sale) throw new DomainError("選んだ売上が見つかりません（取り消された可能性があります）", { field: "saleIds" });
    ensure(sale.customerId === customer.id, `売上 ${sale.number} は別の顧客の売上です`, "saleIds");
    ensure(!sale.invoiceId, `売上 ${sale.number} はすでに請求書に含まれています`, "saleIds");
    ensure(sale.salesDate <= input.closingDate, `売上 ${sale.number} の売上日（${formatDate(sale.salesDate)}）が締日より後です`, "saleIds");
    return sale;
  });
  const rates = new Set(sales.map((s) => s.taxRate));
  ensure(rates.size === 1, "税率の違う売上は同じ請求書にまとめられません", "saleIds");
  const taxRate = sales[0]!.taxRate;
  const term = getOrThrow(db.paymentTerms, customer.paymentTermId, "支払条件");
  const subtotal = sales.reduce((s, x) => s + x.subtotal, 0);
  // 消費税は請求書ごとに1回だけ端数処理する（インボイス制度の方式）
  const tax = taxAmount(subtotal, taxRate, db.settings.taxRounding);
  const id = ctx.newId();
  const invoice: Invoice = {
    ...newAudited(ctx, id),
    number: nextNumber(db.counters, "invoice", dateOf(input.issueDate)),
    customerId: customer.id,
    issueDate: input.issueDate,
    closingDate: input.closingDate,
    dueDate: dueDateFor(input.closingDate, term),
    saleIds: [...sales].sort((a, b) => a.salesDate.localeCompare(b.salesDate) || a.number.localeCompare(b.number)).map((s) => s.id),
    subtotal,
    taxRate,
    tax,
    total: subtotal + tax,
    state: "issued",
    note: input.note,
  };
  db.invoices.push(invoice);
  for (const s of sales) {
    s.invoiceId = id;
    touch(s, ctx);
  }
  writeAudit(db, ctx, {
    entityType: "invoice",
    entityId: id,
    entityLabel: invoice.number,
    action: "発行",
    summary: `${customer.shortName || customer.name} 宛に請求書を発行（締日 ${formatDate(input.closingDate)}・売上 ${sales.length} 件・${formatYen(invoice.total)}）`,
  });
  return id;
}

/** 顧客を選んで請求書を作る */
export const createInvoice: Service<InvoiceInput, ID> = (db, raw, ctx) => issueInvoice(db, parseInput(invoiceSchema, raw), ctx);

export { closingDayMatches } from "@/lib/calculations/payment-terms";

/** 請求締め：締日が一致する顧客（または指定した顧客）ごとに、締日までの未請求売上をまとめて請求書を作る。作った請求のIDを返す */
export const closeBilling: Service<CloseBillingInput, ID[]> = (db, raw, ctx) => {
  const input = parseInput(closeBillingSchema, raw);
  ensure(input.closingDate <= todayOf(ctx), "締日が来てから請求書を作成してください（締日に未来の日付は入力できません）", "closingDate");
  const created: ID[] = [];
  const targets = db.customers.filter((c) => {
    if (input.customerIds) return input.customerIds.includes(c.id);
    const term = db.paymentTerms.find((t) => t.id === c.paymentTermId);
    return term ? closingDayMatches(term.closingDay, input.closingDate) : false;
  });
  for (const customer of targets) {
    const saleIds = db.sales
      .filter((s) => s.customerId === customer.id && !s.invoiceId && s.salesDate <= input.closingDate)
      .sort((a, b) => a.salesDate.localeCompare(b.salesDate))
      .map((s) => s.id);
    if (saleIds.length === 0) continue;
    created.push(issueInvoice(db, { customerId: customer.id, closingDate: input.closingDate, issueDate: input.issueDate, saleIds, note: "" }, ctx));
  }
  return created;
};

export const cancelInvoice: Service<CancelWithReasonInput, void> = (db, raw, ctx) => {
  const input = parseInput(cancelWithReasonSchema, raw);
  const invoice = getOrThrow(db.invoices, input.id, "請求");
  ensure(invoice.state === "issued", "この請求はすでに取り消されています");
  const paid = paidAmountOf(db, invoice.id);
  if (paid > 0) {
    const numbers = db.payments.filter((p) => p.allocations.some((a) => a.invoiceId === invoice.id)).map((p) => p.number);
    throw new DomainError(`入金（${numbers.join("・")}）を消し込んだ請求は取り消せません。先に入金の消込を外してください`);
  }
  invoice.state = "cancelled";
  invoice.note = [invoice.note, `【取消】${input.reason}`].filter(Boolean).join("\n");
  for (const s of db.sales) {
    if (s.invoiceId === invoice.id) {
      s.invoiceId = null;
      touch(s, ctx);
    }
  }
  touch(invoice, ctx);
  writeAudit(db, ctx, { entityType: "invoice", entityId: invoice.id, entityLabel: invoice.number, action: "取消", summary: `請求を取消（${input.reason}）。対象の売上 ${invoice.saleIds.length} 件は未請求に戻りました` });
};

/* ───────── 入金・消込 ───────── */

/** 請求ごとの、指定した入金を除いた消込額 */
function paidByOthers(db: Database, invoiceId: ID, excludePaymentId?: ID): number {
  let total = 0;
  for (const p of db.payments) {
    if (p.id === excludePaymentId) continue;
    for (const a of p.allocations) if (a.invoiceId === invoiceId) total += a.amount;
  }
  return total;
}

/** 支払期限の古い順に、入金額＋手数料の範囲で請求を消し込む */
export function autoAllocate(db: Database, customerId: ID, capacity: number, excludePaymentId?: ID): PaymentAllocation[] {
  const result: PaymentAllocation[] = [];
  let remaining = capacity;
  const open = db.invoices
    .filter((i) => i.customerId === customerId && i.state === "issued")
    .map((i) => ({ invoice: i, balance: invoiceBalance(i, paidByOthers(db, i.id, excludePaymentId)) }))
    .filter((x) => x.balance > 0)
    .sort((a, b) => a.invoice.dueDate.localeCompare(b.invoice.dueDate) || a.invoice.number.localeCompare(b.invoice.number));
  for (const { invoice, balance } of open) {
    if (remaining <= 0) break;
    const amount = Math.min(balance, remaining);
    result.push({ invoiceId: invoice.id, amount });
    remaining -= amount;
  }
  return result;
}

/**
 * 消込を確かめ、0円の行を除いた消込を返す。
 * エラーは画面の行（allocations.{i}.amount）に出すため、受け取った配列の位置で示す。
 */
function validateAllocations(db: Database, customerId: ID, allocations: PaymentAllocation[], capacity: number, excludePaymentId?: ID): PaymentAllocation[] {
  const seen = new Set<ID>();
  let total = 0;
  allocations.forEach((a, i) => {
    if (a.amount === 0) return;
    const field = `allocations.${i}.amount`;
    ensure(!seen.has(a.invoiceId), "同じ請求を2回消し込もうとしています", field);
    seen.add(a.invoiceId);
    const invoice = db.invoices.find((x) => x.id === a.invoiceId);
    if (!invoice) throw new DomainError("消し込む請求が見つかりません", { field });
    ensure(invoice.customerId === customerId, `請求 ${invoice.number} は別の顧客の請求です`, field);
    ensure(invoice.state === "issued", `請求 ${invoice.number} は取り消されています`, field);
    const balance = invoiceBalance(invoice, paidByOthers(db, invoice.id, excludePaymentId));
    ensure(a.amount <= balance, `請求 ${invoice.number} の請求残高（${formatYen(balance)}）を超えています`, field);
    total += a.amount;
  });
  ensure(total <= capacity, `消込額の合計（${formatYen(total)}）が入金額と振込手数料の合計（${formatYen(capacity)}）を超えています`, "allocations");
  return allocations.filter((a) => a.amount > 0);
}

function validatePayment(db: Database, input: PaymentInput, ctx: ServiceContext, current?: Payment): PaymentAllocation[] {
  const customer = db.customers.find((c) => c.id === input.customerId);
  if (!customer) throw new DomainError("顧客が見つかりません", { field: "customerId" });
  if (current && current.customerId !== input.customerId) {
    ensure(current.allocations.length === 0 || (input.allocations ?? []).every((a) => a.amount === 0 || db.invoices.find((x) => x.id === a.invoiceId)?.customerId === input.customerId), "顧客を変えるときは、消込を外してください", "customerId");
  }
  ensure(input.date <= todayOf(ctx), "入金日に未来の日付は入力できません", "date");
  ensure(input.fee <= input.amount, "振込手数料が入金額を超えています", "fee");
  const capacity = input.amount + input.fee;
  const allocations = input.allocations ?? autoAllocate(db, customer.id, capacity, current?.id);
  return validateAllocations(db, customer.id, allocations, capacity, current?.id);
}

function allocationSummary(capacity: number, allocations: PaymentAllocation[]): string {
  const allocated = allocations.reduce((s, a) => s + a.amount, 0);
  return `消込 ${formatYen(allocated)}${capacity - allocated > 0 ? `・未消込 ${formatYen(capacity - allocated)}` : ""}`;
}

export const registerPayment: Service<PaymentInput, ID> = (db, raw, ctx) => {
  const input = parseInput(paymentSchema, raw);
  const allocations = validatePayment(db, input, ctx);
  const id = ctx.newId();
  const payment: Payment = {
    ...newAudited(ctx, id),
    number: nextNumber(db.counters, "payment", dateOf(input.date)),
    customerId: input.customerId,
    date: input.date,
    amount: input.amount,
    fee: input.fee,
    method: input.method,
    bankAccount: input.bankAccount,
    allocations,
    note: input.note,
  };
  db.payments.push(payment);
  writeAudit(db, ctx, {
    entityType: "payment",
    entityId: id,
    entityLabel: payment.number,
    action: "登録",
    summary: `${customerLabel(db, input.customerId)} から ${formatYen(input.amount)} 入金（${allocationSummary(input.amount + input.fee, allocations)}）`,
  });
  return id;
};

/** 入金の変更（入金日・金額・手数料・方法・口座・消込） */
export const updatePayment: Service<UpdatePaymentInput, void> = (db, raw, ctx) => {
  const input = parseInput(updatePaymentSchema, raw);
  const payment = getOrThrow(db.payments, input.id, "入金");
  const allocations = validatePayment(db, input, ctx, payment);
  const changes: string[] = [];
  if (payment.date !== input.date) changes.push(`入金日 ${formatDate(payment.date)}→${formatDate(input.date)}`);
  if (payment.amount !== input.amount) changes.push(`入金額 ${formatYen(payment.amount)}→${formatYen(input.amount)}`);
  if (payment.fee !== input.fee) changes.push(`手数料 ${formatYen(payment.fee)}→${formatYen(input.fee)}`);
  if (payment.customerId !== input.customerId) changes.push(`顧客 ${customerLabel(db, payment.customerId)}→${customerLabel(db, input.customerId)}`);
  Object.assign(payment, {
    customerId: input.customerId,
    date: input.date,
    amount: input.amount,
    fee: input.fee,
    method: input.method,
    bankAccount: input.bankAccount,
    allocations,
    note: input.note,
  });
  touch(payment, ctx);
  writeAudit(db, ctx, {
    entityType: "payment",
    entityId: payment.id,
    entityLabel: payment.number,
    action: "変更",
    summary: [...changes, allocationSummary(input.amount + input.fee, allocations)].join("・"),
  });
};

/** 消込だけを変更する */
export const updatePaymentAllocations: Service<PaymentAllocationsInput, void> = (db, raw, ctx) => {
  const input = parseInput(paymentAllocationsSchema, raw);
  const payment = getOrThrow(db.payments, input.paymentId, "入金");
  const allocations = validateAllocations(db, payment.customerId, input.allocations, payment.amount + payment.fee, payment.id);
  payment.allocations = allocations;
  touch(payment, ctx);
  writeAudit(db, ctx, { entityType: "payment", entityId: payment.id, entityLabel: payment.number, action: "消込", summary: `消込を変更（${allocationSummary(payment.amount + payment.fee, allocations)}）` });
};

export const deletePayment: Service<{ id: ID }, void> = (db, input, ctx) => {
  const payment = getOrThrow(db.payments, input.id, "入金");
  db.payments.splice(db.payments.indexOf(payment), 1);
  const numbers = payment.allocations.map((a) => db.invoices.find((i) => i.id === a.invoiceId)?.number).filter(Boolean);
  writeAudit(db, ctx, {
    entityType: "payment",
    entityId: payment.id,
    entityLabel: payment.number,
    action: "削除",
    summary: `入金を削除（${customerLabel(db, payment.customerId)}・${formatYen(payment.amount)}）${numbers.length > 0 ? `。請求 ${numbers.join("・")} の消込を外しました` : ""}`,
  });
  // 消込を外した請求にも記録を残す
  for (const a of payment.allocations) {
    const invoice = db.invoices.find((i) => i.id === a.invoiceId);
    if (invoice) writeAudit(db, ctx, { entityType: "invoice", entityId: invoice.id, entityLabel: invoice.number, action: "消込解除", summary: `入金 ${payment.number} の削除で ${formatYen(a.amount)} の消込を外しました` });
  }
};
