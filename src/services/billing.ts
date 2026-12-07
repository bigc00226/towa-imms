import { taxAmount } from "@/lib/calculations/money";
import { dueDateFor } from "@/lib/calculations/payment-terms";
import { formatYen } from "@/lib/formatting";
import { nextNumber } from "@/lib/numbering";
import { invoiceBalance, paidAmountOf } from "@/selectors/billing";
import type { ID, ISODate } from "@/types/common";
import type { Database } from "@/types/database";
import { END_OF_MONTH, type PaymentMethodKind } from "@/types/masters";
import type { Invoice, Payment, PaymentAllocation } from "@/types/transactions";
import {
  ensure,
  ensureNonNegative,
  ensurePositive,
  getOrThrow,
  newAudited,
  touch,
  writeAudit,
  type Service,
} from "./core";

function dateOf(iso: ISODate): Date {
  return new Date(`${iso}T00:00:00`);
}

export interface InvoiceInput {
  customerId: ID;
  closingDate: ISODate;
  issueDate: ISODate;
  saleIds: ID[];
  note: string;
}

export const createInvoice: Service<InvoiceInput, ID> = (db, input, ctx) => {
  const customer = getOrThrow(db.customers, input.customerId, "顧客");
  ensure(input.saleIds.length > 0, "請求する売上を1件以上選んでください");
  ensure(input.issueDate >= input.closingDate, "請求日は締日以降にしてください");
  const sales = input.saleIds.map((id) => getOrThrow(db.sales, id, "売上"));
  for (const s of sales) {
    ensure(s.customerId === customer.id, `売上 ${s.number} は別の顧客の売上です`);
    ensure(!s.invoiceId, `売上 ${s.number} はすでに請求書に含まれています`);
    ensure(s.salesDate <= input.closingDate, `売上 ${s.number} の売上日が締日より後です`);
  }
  const rates = new Set(sales.map((s) => s.taxRate));
  ensure(rates.size === 1, "税率の違う売上は同じ請求書にまとめられません");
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
    saleIds: sales.map((s) => s.id),
    subtotal,
    taxRate,
    tax,
    total: subtotal + tax,
    state: "issued",
    note: input.note.trim(),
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
    summary: `${customer.shortName || customer.name} 宛に請求書を発行（売上 ${sales.length} 件・${formatYen(invoice.total)}）`,
  });
  return id;
};

/** 締日が一致する顧客か（末日締めは月末の日付と一致） */
export function closingDayMatches(closingDay: number, closingDate: ISODate): boolean {
  const d = dateOf(closingDate);
  const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  if (closingDay === END_OF_MONTH || closingDay >= lastDay) return d.getDate() === lastDay;
  return d.getDate() === closingDay;
}

/** 請求締め：締日が一致する顧客ごとに、締日までの未請求売上をまとめて請求書を作る */
export const closeBilling: Service<{ closingDate: ISODate; issueDate: ISODate; customerIds?: ID[] }, ID[]> = (db, input, ctx) => {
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
    created.push(createInvoice(db, { customerId: customer.id, closingDate: input.closingDate, issueDate: input.issueDate, saleIds, note: "" }, ctx));
  }
  return created;
};

export const cancelInvoice: Service<{ id: ID; reason: string }, void> = (db, input, ctx) => {
  const invoice = getOrThrow(db.invoices, input.id, "請求");
  ensure(invoice.state === "issued", "この請求はすでに取り消されています");
  ensure(paidAmountOf(db, invoice.id) === 0, "入金を消し込んだ請求は取り消せません。先に消込を解除してください");
  ensure(input.reason.trim().length > 0, "取消理由を入力してください");
  invoice.state = "cancelled";
  invoice.note = [invoice.note, `【取消】${input.reason.trim()}`].filter(Boolean).join("\n");
  for (const s of db.sales) {
    if (s.invoiceId === invoice.id) {
      s.invoiceId = null;
      touch(s, ctx);
    }
  }
  touch(invoice, ctx);
  writeAudit(db, ctx, { entityType: "invoice", entityId: invoice.id, entityLabel: invoice.number, action: "取消", summary: `請求を取消（${input.reason.trim()}）。対象の売上は未請求に戻りました` });
};

/* ───────── 入金・消込 ───────── */

export interface PaymentInput {
  customerId: ID;
  date: ISODate;
  amount: number;
  fee: number;
  method: PaymentMethodKind;
  bankAccount: string;
  /** 省略時は支払期限の古い請求から自動で消し込む */
  allocations?: PaymentAllocation[];
  note: string;
}

/** 支払期限の古い順に、入金額＋手数料の範囲で請求を消し込む */
export function autoAllocate(db: Database, customerId: ID, capacity: number, excludePaymentId?: ID): PaymentAllocation[] {
  const result: PaymentAllocation[] = [];
  let remaining = capacity;
  const open = db.invoices
    .filter((i) => i.customerId === customerId && i.state === "issued")
    .map((i) => {
      const paid = db.payments
        .filter((p) => p.id !== excludePaymentId)
        .reduce((s, p) => s + p.allocations.filter((a) => a.invoiceId === i.id).reduce((x, a) => x + a.amount, 0), 0);
      return { invoice: i, balance: invoiceBalance(i, paid) };
    })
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

function validateAllocations(db: Database, customerId: ID, allocations: PaymentAllocation[], capacity: number, excludePaymentId?: ID): void {
  const seen = new Set<ID>();
  let total = 0;
  for (const a of allocations) {
    ensure(!seen.has(a.invoiceId), "同じ請求を2回消し込もうとしています");
    seen.add(a.invoiceId);
    ensure(Number.isInteger(a.amount) && a.amount > 0, "消込額は1円以上の整数で入力してください");
    const invoice = getOrThrow(db.invoices, a.invoiceId, "請求");
    ensure(invoice.customerId === customerId, `請求 ${invoice.number} は別の顧客の請求です`);
    ensure(invoice.state === "issued", `請求 ${invoice.number} は取り消されています`);
    const paidByOthers = db.payments
      .filter((p) => p.id !== excludePaymentId)
      .reduce((s, p) => s + p.allocations.filter((x) => x.invoiceId === invoice.id).reduce((y, x) => y + x.amount, 0), 0);
    const balance = invoiceBalance(invoice, paidByOthers);
    ensure(a.amount <= balance, `請求 ${invoice.number} の消込額が請求残高（${formatYen(balance)}）を超えています`);
    total += a.amount;
  }
  ensure(total <= capacity, `消込額の合計（${formatYen(total)}）が入金額と手数料の合計（${formatYen(capacity)}）を超えています`);
}

export const registerPayment: Service<PaymentInput, ID> = (db, input, ctx) => {
  const customer = getOrThrow(db.customers, input.customerId, "顧客");
  ensurePositive(input.amount, "入金額");
  ensure(Number.isInteger(input.amount), "入金額は円単位の整数で入力してください");
  ensureNonNegative(input.fee, "振込手数料");
  ensure(Number.isInteger(input.fee), "振込手数料は円単位の整数で入力してください");
  const capacity = input.amount + input.fee;
  const allocations = input.allocations ?? autoAllocate(db, customer.id, capacity);
  validateAllocations(db, customer.id, allocations, capacity);
  const id = ctx.newId();
  const payment: Payment = {
    ...newAudited(ctx, id),
    number: nextNumber(db.counters, "payment", dateOf(input.date)),
    customerId: customer.id,
    date: input.date,
    amount: input.amount,
    fee: input.fee,
    method: input.method,
    bankAccount: input.bankAccount.trim(),
    allocations,
    note: input.note.trim(),
  };
  db.payments.push(payment);
  const allocated = allocations.reduce((s, a) => s + a.amount, 0);
  writeAudit(db, ctx, {
    entityType: "payment",
    entityId: id,
    entityLabel: payment.number,
    action: "登録",
    summary: `${customer.shortName || customer.name} から ${formatYen(input.amount)} 入金（消込 ${formatYen(allocated)}${capacity - allocated > 0 ? `・未消込 ${formatYen(capacity - allocated)}` : ""}）`,
  });
  return id;
};

export const updatePaymentAllocations: Service<{ paymentId: ID; allocations: PaymentAllocation[] }, void> = (db, input, ctx) => {
  const payment = getOrThrow(db.payments, input.paymentId, "入金");
  validateAllocations(db, payment.customerId, input.allocations, payment.amount + payment.fee, payment.id);
  payment.allocations = input.allocations;
  touch(payment, ctx);
  writeAudit(db, ctx, { entityType: "payment", entityId: payment.id, entityLabel: payment.number, action: "消込", summary: `消込を更新（${formatYen(input.allocations.reduce((s, a) => s + a.amount, 0))}）` });
};

export const deletePayment: Service<{ id: ID }, void> = (db, input, ctx) => {
  const payment = getOrThrow(db.payments, input.id, "入金");
  db.payments.splice(db.payments.indexOf(payment), 1);
  writeAudit(db, ctx, { entityType: "payment", entityId: payment.id, entityLabel: payment.number, action: "削除", summary: `入金を削除（${formatYen(payment.amount)}）。消込も解除されました` });
};
