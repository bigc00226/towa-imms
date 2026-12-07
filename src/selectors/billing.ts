import type { ID, ISODate } from "@/types/common";
import type { Database } from "@/types/database";
import type { Invoice, InvoiceStatus, Payment } from "@/types/transactions";

/** 請求ごとの消込済額 */
export function paidAmountOf(db: Pick<Database, "payments">, invoiceId: ID): number {
  let total = 0;
  for (const p of db.payments) for (const a of p.allocations) if (a.invoiceId === invoiceId) total += a.amount;
  return total;
}

export function buildPaidIndex(db: Pick<Database, "payments">): Map<ID, number> {
  const map = new Map<ID, number>();
  for (const p of db.payments) for (const a of p.allocations) map.set(a.invoiceId, (map.get(a.invoiceId) ?? 0) + a.amount);
  return map;
}

/** 請求残高 = 請求額 − 消込額 */
export function invoiceBalance(invoice: Invoice, paid: number): number {
  if (invoice.state === "cancelled") return 0;
  return invoice.total - paid;
}

export function invoiceStatus(invoice: Invoice, paid: number): InvoiceStatus {
  if (invoice.state === "cancelled") return "cancelled";
  if (paid >= invoice.total) return "paid";
  if (paid > 0) return "partially_paid";
  return "issued";
}

/** 支払期限を過ぎて残高があるか */
export function isOverdue(invoice: Invoice, paid: number, today: ISODate): boolean {
  return invoice.state !== "cancelled" && invoice.dueDate < today && invoiceBalance(invoice, paid) > 0;
}

/** 入金のうち、まだ請求に消し込んでいない額（入金額＋手数料 − 消込合計） */
export function unallocatedOf(payment: Payment): number {
  const allocated = payment.allocations.reduce((s, a) => s + a.amount, 0);
  return payment.amount + payment.fee - allocated;
}
