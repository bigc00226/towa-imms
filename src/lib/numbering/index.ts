
/** 伝票の種別と採番の接頭辞 */
export const NUMBER_PREFIX = {
  quotation: "QT",
  salesOrder: "SO",
  purchaseOrder: "PO",
  receipt: "RV",
  productionOrder: "MO",
  workRecord: "WR",
  inventory: "IT",
  stocktake: "ST",
  shipment: "SH",
  sale: "SA",
  invoice: "IV",
  payment: "RC",
} as const;

export type NumberKind = keyof typeof NUMBER_PREFIX;

/**
 * 次の伝票番号を払い出す（例：QT-2612-0001）。連番は月ごとに 1 から。
 * counters を更新するので、業務処理のトランザクションの中で呼ぶこと。
 * 削除した番号は再利用しない。
 */
export function nextNumber(counters: Record<string, number>, kind: NumberKind, date: Date): string {
  const prefix = NUMBER_PREFIX[kind];
  const yymm = `${String(date.getFullYear() % 100).padStart(2, "0")}${String(date.getMonth() + 1).padStart(2, "0")}`;
  const key = `${prefix}-${yymm}`;
  const seq = (counters[key] ?? 0) + 1;
  counters[key] = seq;
  return `${prefix}-${yymm}-${String(seq).padStart(4, "0")}`;
}
