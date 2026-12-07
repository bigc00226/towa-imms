/**
 * 製品の標準原価の目安。
 * 標準原価 = (材料費 + 加工費 + 段取費) × (1 + 間接費の配賦率)、10円単位に丸める。
 * - 材料費 = Σ 材料の単価 × 1個あたりの使用量
 * - 加工費 = Σ 工程のチャージ（円/時間）× 1個あたりの標準時間
 * - 段取費 = Σ 工程のチャージ × 段取時間 ÷ ロット数（ロットで按分）
 * 初期データの製品の標準原価も同じ考え方で決めている。
 */

/** 間接費の配賦率 */
export const OVERHEAD_RATE = 0.25;

export interface CostBomLine {
  quantityPerUnit: number;
  unitPrice: number;
}

export interface CostRoutingStep {
  setupMinutes: number;
  minutesPerUnit: number;
  /** チャージ（円/時間） */
  chargeRate: number;
}

export interface CostEstimate {
  material: number;
  processing: number;
  setup: number;
  overhead: number;
  /** 10円単位に丸めた標準原価 */
  total: number;
}

export function estimateStandardCost(bom: readonly CostBomLine[], routing: readonly CostRoutingStep[], lotSize: number): CostEstimate {
  const lot = Math.max(1, lotSize);
  const material = bom.reduce((s, b) => s + b.unitPrice * b.quantityPerUnit, 0);
  const processing = routing.reduce((s, r) => s + (r.minutesPerUnit * r.chargeRate) / 60, 0);
  const setup = routing.reduce((s, r) => s + (r.setupMinutes * r.chargeRate) / 60 / lot, 0);
  const direct = material + processing + setup;
  const overhead = direct * OVERHEAD_RATE;
  return { material, processing, setup, overhead, total: Math.round((direct + overhead) / 10) * 10 };
}
