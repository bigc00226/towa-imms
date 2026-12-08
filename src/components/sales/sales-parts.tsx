"use client";

import { TriangleAlert } from "lucide-react";
import { LOW_MARGIN_RATE, type DocumentTotals } from "@/lib/calculations/documents";
import { formatDate, formatPercent, formatYen } from "@/lib/formatting";
import { cn } from "@/lib/utils";
import { customerOverview } from "@/selectors/masters";
import { backlogAmount, lastOrderPrices, shippedQtyOfLine } from "@/selectors/sales";
import { useDb, useToday } from "@/stores/db-store";
import type { ID } from "@/types/common";
import type { SalesOrder } from "@/types/transactions";

/** 入力欄の値を数値として読む（未入力・数値でないものは 0） */
export function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** 粗利率（原価割れは赤、低いときは黄色の文字で示す。色だけに頼らず、原価割れは文字でも添える） */
export function MarginText({ rate, amount, className }: { rate: number; amount: number; className?: string }) {
  if (amount <= 0) return <span className={cn("text-muted-foreground", className)}>—</span>;
  return (
    <span className={cn("num", rate < 0 ? "font-medium text-red-700" : rate < LOW_MARGIN_RATE ? "text-amber-700" : "text-muted-foreground", className)}>
      {formatPercent(rate)}
      {rate < 0 && <span className="ml-1 text-[11px]">原価割れ</span>}
    </span>
  );
}

/** 単価の目安（標準単価と、同じ顧客への前回の受注単価） */
export function PriceHint({ productId, customerId, unitPrice }: { productId: ID | undefined; customerId: ID | undefined; unitPrice: number | null | undefined }) {
  const product = useDb((db) => db.products.find((p) => p.id === productId));
  const last = useDb((db) => (customerId && productId ? lastOrderPrices(db).get(`${customerId}:${productId}`) : undefined));
  if (!product) return null;
  const parts: React.ReactNode[] = [];
  if (product.standardPrice !== unitPrice) parts.push(<span key="std">標準 {formatYen(product.standardPrice)}</span>);
  if (last && last.unitPrice !== unitPrice) {
    parts.push(
      <span key="last" title={`${last.orderNumber}（${formatDate(last.orderDate)}）`}>
        前回 {formatYen(last.unitPrice)}
      </span>,
    );
  }
  if (parts.length === 0) return null;
  return <p className="num mt-1 flex flex-wrap gap-x-2 text-[11px] leading-tight text-muted-foreground">{parts}</p>;
}

/** 製品を選んだときに入れる単価（同じ顧客への前回の受注単価、なければ標準単価） */
export function useDefaultPrice() {
  const prices = useDb((db) => lastOrderPrices(db));
  const products = useDb((db) => db.products);
  return (customerId: ID | undefined, productId: ID) => {
    const last = customerId ? prices.get(`${customerId}:${productId}`) : undefined;
    return last?.unitPrice ?? products.find((p) => p.id === productId)?.standardPrice ?? null;
  };
}

/** 伝票の合計（税抜・消費税・税込、原価と粗利） */
export function TotalsSummary({ totals, taxRate, showCost = true, className }: { totals: DocumentTotals; taxRate: number; showCost?: boolean; className?: string }) {
  return (
    <section aria-label="合計" className={cn("rounded-lg border bg-card", className)}>
      <dl className="divide-y text-sm">
        <Row label="小計（税抜）" value={formatYen(totals.subtotal)} />
        <Row label={`消費税（${taxRate}%）`} value={formatYen(totals.tax)} />
        <Row label="合計（税込）" value={formatYen(totals.total)} strong />
        {showCost && (
          <>
            <Row label="原価合計" value={formatYen(totals.costTotal)} muted />
            <Row
              label="粗利"
              value={
                <span className="flex items-baseline justify-end gap-2">
                  <span className={cn(totals.grossProfit < 0 && "text-red-700")}>{formatYen(totals.grossProfit)}</span>
                  <MarginText rate={totals.marginRate} amount={totals.subtotal} className="text-xs" />
                </span>
              }
              muted
            />
          </>
        )}
      </dl>
    </section>
  );
}

function Row({ label, value, strong, muted }: { label: string; value: React.ReactNode; strong?: boolean; muted?: boolean }) {
  return (
    <div className={cn("flex items-baseline justify-between gap-4 px-4 py-2", strong && "bg-muted/40", muted && "text-muted-foreground")}>
      <dt className={cn("text-xs", strong && "font-medium text-foreground")}>{label}</dt>
      <dd className={cn("num text-right", strong ? "text-lg font-semibold text-foreground" : "text-sm")}>{value}</dd>
    </div>
  );
}

/* ───────── 与信 ───────── */

export interface CreditCheck {
  customerName: string;
  limit: number;
  /** この伝票を除いた使用額（売掛金＋他の受注残、税込） */
  usedOthers: number;
  /** この伝票の未出荷分（税込） */
  thisAmount: number;
  /** 登録後の残り */
  remaining: number;
  /** 限度額を超える額（超えなければ 0） */
  over: number;
}

/**
 * 与信の確認。使用額 = 売掛金（請求済み未入金＋未請求）＋受注残（未出荷分）、いずれも税込。
 * 受注の変更では、その受注の今の受注残を使用額から除いて、入力中の内容に置き換える。
 * 与信限度額が 0 の顧客は「未設定」とみなして確かめない。
 */
export function useCreditCheck(customerId: ID | undefined, thisAmount: number, editing?: SalesOrder): CreditCheck | null {
  const today = useToday();
  const customer = useDb((db) => db.customers.find((c) => c.id === customerId));
  const overview = useDb((db) => (customerId ? customerOverview(db, customerId, today) : null));
  const currentBacklog = useDb((db) =>
    editing && !editing.cancelled && editing.customerId === customerId
      ? backlogAmount(
          editing.lines.map((l) => ({ quantity: l.quantity, unitPrice: l.unitPrice, shippedQty: shippedQtyOfLine(db, l.id) })),
          editing.taxRate,
          db.settings.taxRounding,
        )
      : 0,
  );
  if (!customer || !overview || customer.creditLimit <= 0) return null;
  const usedOthers = Math.max(0, overview.creditUsed - currentBacklog);
  const remaining = customer.creditLimit - usedOthers - thisAmount;
  return { customerName: customer.name, limit: customer.creditLimit, usedOthers, thisAmount, remaining, over: Math.max(0, -remaining) };
}

/** 与信の内訳と、超えるときの注意 */
export function CreditSummary({ check, className }: { check: CreditCheck | null; className?: string }) {
  if (!check) return null;
  return (
    <section aria-label="与信の確認" className={cn("rounded-lg border bg-card", check.over > 0 && "border-amber-300", className)}>
      <h3 className="border-b px-4 py-2 text-xs font-semibold">与信の確認</h3>
      <dl className="space-y-1 px-4 py-2.5 text-xs">
        <div className="flex justify-between gap-4">
          <dt className="text-muted-foreground">与信限度額</dt>
          <dd className="num">{formatYen(check.limit)}</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt className="text-muted-foreground">使用中（売掛金＋他の受注残）</dt>
          <dd className="num">{formatYen(check.usedOthers)}</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt className="text-muted-foreground">この受注（未出荷分・税込）</dt>
          <dd className="num">{formatYen(check.thisAmount)}</dd>
        </div>
        <div className="flex justify-between gap-4 border-t pt-1.5 font-medium">
          <dt>登録後の残り</dt>
          <dd className={cn("num", check.remaining < 0 && "text-red-700")}>{formatYen(check.remaining)}</dd>
        </div>
      </dl>
      {check.over > 0 && (
        <p role="alert" className="flex gap-2 border-t border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900">
          <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden />
          <span>与信限度額を {formatYen(check.over)} 超えます。登録するときに確認を求めます。</span>
        </p>
      )}
    </section>
  );
}

/** 与信を超えるときに出す確認の文言 */
export function creditConfirmOptions(check: CreditCheck) {
  return {
    title: "与信限度額を超えます。登録しますか？",
    description: (
      <div className="space-y-1">
        <p>
          {check.customerName} の与信限度額 {formatYen(check.limit)} に対し、登録後の使用額は {formatYen(check.usedOthers + check.thisAmount)} になり、{formatYen(check.over)} 超えます。
        </p>
        <p>上長の承認を得ている場合など、このまま登録するときは「登録する」を押してください。超過したことは変更履歴に残ります。</p>
      </div>
    ),
    confirmLabel: "登録する",
    cancelLabel: "入力に戻る",
  };
}
