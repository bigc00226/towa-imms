/** 工程の進捗率 = 良品数 ÷ 計画数（0〜1） */
export function stepProgress(goodQty: number, plannedQty: number, completed = false): number {
  if (completed) return 1;
  if (plannedQty <= 0) return 0;
  return Math.min(1, Math.max(0, goodQty / plannedQty));
}

/** 計画工数で重み付けした進捗率（0〜1） */
export function weightedProgress(items: readonly { progress: number; weight: number }[]): number {
  let weightSum = 0;
  let total = 0;
  for (const item of items) {
    const w = Math.max(0, item.weight);
    weightSum += w;
    total += item.progress * w;
  }
  if (weightSum === 0) {
    if (items.length === 0) return 0;
    return items.reduce((s, i) => s + i.progress, 0) / items.length;
  }
  return total / weightSum;
}

/** 計画工数（分）= 段取時間 + 1個あたりの標準時間 × 数量 */
export function standardMinutes(setupMinutes: number, minutesPerUnit: number, quantity: number): number {
  return Math.round(setupMinutes + minutesPerUnit * quantity);
}
