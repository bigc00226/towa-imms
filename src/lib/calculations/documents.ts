import type { RoundingMode } from "@/types/database";
import { lineAmount, marginRate, sumBy, taxAmount } from "./money";

/** 粗利率がこれを下回ったら注意を出す（原価割れは別に赤で示す） */
export const LOW_MARGIN_RATE = 0.1;

export interface PricedLine {
  quantity: number;
  unitPrice: number;
  unitCost?: number;
}

export interface LineTotals {
  amount: number;
  cost: number;
  grossProfit: number;
  marginRate: number;
}

export interface DocumentTotals {
  /** 税抜合計 */
  subtotal: number;
  /** 原価合計 */
  costTotal: number;
  /** 粗利 */
  grossProfit: number;
  /** 利益率（0〜1） */
  marginRate: number;
  tax: number;
  /** 税込合計 */
  total: number;
}

export function calcLine(line: PricedLine): LineTotals {
  const amount = lineAmount(line.quantity, line.unitPrice);
  const cost = lineAmount(line.quantity, line.unitCost ?? 0);
  return { amount, cost, grossProfit: amount - cost, marginRate: marginRate(amount, cost) };
}

/**
 * 伝票の合計。消費税は伝票（請求書）ごとに税抜合計へ1回だけ端数処理する（インボイス制度の方式）。
 */
export function calcDocumentTotals(
  lines: readonly PricedLine[],
  taxRatePercent: number,
  rounding: RoundingMode,
): DocumentTotals {
  const calculated = lines.map(calcLine);
  const subtotal = sumBy(calculated, (l) => l.amount);
  const costTotal = sumBy(calculated, (l) => l.cost);
  const tax = taxAmount(subtotal, taxRatePercent, rounding);
  return {
    subtotal,
    costTotal,
    grossProfit: subtotal - costTotal,
    marginRate: marginRate(subtotal, costTotal),
    tax,
    total: subtotal + tax,
  };
}
