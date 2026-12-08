import { taxAmount } from "@/lib/calculations/money";
import { closingDayMatches, describePaymentTerm, dueDateFor } from "@/lib/calculations/payment-terms";
import { daysBetween } from "@/lib/dates";
import type { ID, ISODate } from "@/types/common";
import type { Database } from "@/types/database";
import type { Customer } from "@/types/masters";
import type { Invoice, InvoiceStatus, Payment, Sale } from "@/types/transactions";
import { buildPaidIndex, invoiceBalance, invoiceStatus, isOverdue, unallocatedOf } from "./billing";
import { memoByDb } from "./memo";

/* ───────── 請求 ───────── */

export interface InvoicePaymentLine {
  paymentId: ID;
  number: string;
  date: ISODate;
  amount: number;
}

export interface InvoiceRow {
  invoice: Invoice;
  customerName: string;
  customerCode: string;
  paid: number;
  balance: number;
  status: InvoiceStatus;
  overdue: boolean;
  /** 支払期限を過ぎた日数（期限超過のときだけ） */
  overdueDays: number;
  payments: InvoicePaymentLine[];
  lastPaidAt: ISODate | null;
}

export const invoiceRows = memoByDb((db: Database, today: ISODate): InvoiceRow[] => {
  const customers = new Map(db.customers.map((c) => [c.id, c]));
  const paid = buildPaidIndex(db);
  const paymentsByInvoice = new Map<ID, InvoicePaymentLine[]>();
  for (const p of db.payments) {
    for (const a of p.allocations) {
      const list = paymentsByInvoice.get(a.invoiceId) ?? [];
      list.push({ paymentId: p.id, number: p.number, date: p.date, amount: a.amount });
      paymentsByInvoice.set(a.invoiceId, list);
    }
  }
  return db.invoices.map((invoice) => {
    const customer = customers.get(invoice.customerId);
    const amount = paid.get(invoice.id) ?? 0;
    const overdue = isOverdue(invoice, amount, today);
    const payments = (paymentsByInvoice.get(invoice.id) ?? []).sort((a, b) => a.date.localeCompare(b.date));
    return {
      invoice,
      customerName: customer?.name ?? "",
      customerCode: customer?.code ?? "",
      paid: amount,
      balance: invoiceBalance(invoice, amount),
      status: invoiceStatus(invoice, amount),
      overdue,
      overdueDays: overdue ? daysBetween(invoice.dueDate, today) : 0,
      payments,
      lastPaidAt: payments.at(-1)?.date ?? null,
    };
  });
});

/** 入金を消し込める請求（残高のある請求。変更中の入金が消し込んでいる請求も含める） */
export interface OpenInvoice {
  invoice: Invoice;
  /** ほかの入金の消込額 */
  paidByOthers: number;
  /** ほかの入金を引いた残高（この入金で消し込める上限） */
  balance: number;
  overdue: boolean;
}

export function openInvoicesOf(db: Database, customerId: ID, today: ISODate, payment?: Payment): OpenInvoice[] {
  const keep = new Set(payment?.allocations.map((a) => a.invoiceId) ?? []);
  const paid = new Map<ID, number>();
  for (const p of db.payments) {
    if (p.id === payment?.id) continue;
    for (const a of p.allocations) paid.set(a.invoiceId, (paid.get(a.invoiceId) ?? 0) + a.amount);
  }
  return db.invoices
    .filter((i) => i.customerId === customerId && (i.state === "issued" || keep.has(i.id)))
    .map((invoice) => {
      const others = paid.get(invoice.id) ?? 0;
      const balance = invoiceBalance(invoice, others);
      return { invoice, paidByOthers: others, balance, overdue: invoice.dueDate < today && balance > 0 };
    })
    .filter((x) => x.balance > 0 || keep.has(x.invoice.id))
    .sort((a, b) => a.invoice.dueDate.localeCompare(b.invoice.dueDate) || a.invoice.number.localeCompare(b.invoice.number));
}

/** 未請求の売上（締日までの売上日のもの） */
export function unbilledSalesOf(db: Pick<Database, "sales">, customerId: ID, closingDate: ISODate): Sale[] {
  return db.sales
    .filter((s) => s.customerId === customerId && !s.invoiceId && s.salesDate <= closingDate)
    .sort((a, b) => a.salesDate.localeCompare(b.salesDate) || a.number.localeCompare(b.number));
}

export interface BillingCandidate {
  customer: Customer;
  termLabel: string;
  /** 顧客の締日が指定した締日と一致するか */
  matches: boolean;
  sales: Sale[];
  subtotal: number;
  tax: number;
  total: number;
  dueDate: ISODate;
  /** 売上の税率が混ざっている（1枚の請求書にできない） */
  mixedTax: boolean;
}

/** 請求締めの対象：締日までの未請求の売上がある顧客 */
export const billingCandidates = memoByDb((db: Database, closingDate: ISODate): BillingCandidate[] => {
  const terms = new Map(db.paymentTerms.map((t) => [t.id, t]));
  const byCustomer = new Map<ID, Sale[]>();
  for (const s of db.sales) {
    if (s.invoiceId || s.salesDate > closingDate) continue;
    const list = byCustomer.get(s.customerId) ?? [];
    list.push(s);
    byCustomer.set(s.customerId, list);
  }
  const result: BillingCandidate[] = [];
  for (const customer of db.customers) {
    const sales = byCustomer.get(customer.id);
    const term = terms.get(customer.paymentTermId);
    if (!sales || !term) continue;
    sales.sort((a, b) => a.salesDate.localeCompare(b.salesDate) || a.number.localeCompare(b.number));
    const subtotal = sales.reduce((s, x) => s + x.subtotal, 0);
    const rates = new Set(sales.map((s) => s.taxRate));
    const tax = taxAmount(subtotal, sales[0]!.taxRate, db.settings.taxRounding);
    result.push({
      customer,
      termLabel: describePaymentTerm(term),
      matches: closingDayMatches(term.closingDay, closingDate),
      sales,
      subtotal,
      tax,
      total: subtotal + tax,
      dueDate: dueDateFor(closingDate, term),
      mixedTax: rates.size > 1,
    });
  }
  return result.sort((a, b) => Number(b.matches) - Number(a.matches) || a.customer.code.localeCompare(b.customer.code));
});

/* ───────── 入金 ───────── */

export interface PaymentRow {
  payment: Payment;
  customerName: string;
  /** 入金額＋手数料（消し込める額） */
  capacity: number;
  allocated: number;
  unallocated: number;
  invoiceNumbers: string[];
}

export const paymentRows = memoByDb((db: Database): PaymentRow[] => {
  const customers = new Map(db.customers.map((c) => [c.id, c]));
  const invoices = new Map(db.invoices.map((i) => [i.id, i]));
  return db.payments.map((payment) => {
    const allocated = payment.allocations.reduce((s, a) => s + a.amount, 0);
    return {
      payment,
      customerName: customers.get(payment.customerId)?.name ?? "",
      capacity: payment.amount + payment.fee,
      allocated,
      unallocated: unallocatedOf(payment),
      invoiceNumbers: payment.allocations.map((a) => invoices.get(a.invoiceId)?.number ?? "").filter(Boolean),
    };
  });
});

/* ───────── 売掛金の概要 ───────── */

export interface ReceivableSummary {
  /** 請求残高の合計 */
  balance: number;
  openCount: number;
  overdueAmount: number;
  overdueCount: number;
  /** 未請求の売上（税込の見込み） */
  unbilledTotal: number;
  unbilledCount: number;
  /** 未消込の入金 */
  unallocated: number;
  unallocatedCount: number;
}

export const receivableSummary = memoByDb((db: Database, today: ISODate): ReceivableSummary => {
  const rows = invoiceRows(db, today);
  const open = rows.filter((r) => r.balance > 0);
  const overdue = rows.filter((r) => r.overdue);
  const unbilled = db.sales.filter((s) => !s.invoiceId);
  const unallocated = db.payments.map(unallocatedOf).filter((v) => v > 0);
  return {
    balance: open.reduce((s, r) => s + r.balance, 0),
    openCount: open.length,
    overdueAmount: overdue.reduce((s, r) => s + r.balance, 0),
    overdueCount: overdue.length,
    unbilledTotal: unbilled.reduce((s, x) => s + x.subtotal + taxAmount(x.subtotal, x.taxRate, db.settings.taxRounding), 0),
    unbilledCount: unbilled.length,
    unallocated: unallocated.reduce((s, v) => s + v, 0),
    unallocatedCount: unallocated.length,
  };
});
