import type { RoundingMode } from "@/types/database";

/** 浮動小数点の誤差（0.1×3 = 0.30000000000000004 など）を吸収する幅 */
const EPS = 1e-7;

/** 円未満の端数処理 */
export function roundYen(value: number, mode: RoundingMode): number {
  switch (mode) {
    case "floor":
      return value >= 0 ? Math.floor(value + EPS) : -Math.floor(-value + EPS);
    case "ceil":
      return value >= 0 ? Math.ceil(value - EPS) : -Math.ceil(-value - EPS);
    case "round":
      return value >= 0 ? Math.round(value + EPS) : -Math.round(-value + EPS);
  }
}

/** 明細金額 = 数量 × 単価（1円未満は切り捨て） */
export function lineAmount(quantity: number, unitPrice: number): number {
  return roundYen(quantity * unitPrice, "floor");
}

/** 消費税額 = 税抜金額 × 税率（端数処理は1回だけ） */
export function taxAmount(subtotal: number, taxRatePercent: number, mode: RoundingMode): number {
  return roundYen((subtotal * taxRatePercent) / 100, mode);
}

/** 利益率 =（売価 − 原価）÷ 売価。売価が0なら0 */
export function marginRate(price: number, cost: number): number {
  if (price === 0) return 0;
  return (price - cost) / price;
}

/** 数量の丸め（小数第3位まで） */
export function roundQty(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export function sum(values: readonly number[]): number {
  let total = 0;
  for (const v of values) total += v;
  return total;
}

export function sumBy<T>(items: readonly T[], pick: (item: T) => number): number {
  let total = 0;
  for (const item of items) total += pick(item);
  return total;
}
