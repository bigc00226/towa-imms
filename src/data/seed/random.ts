/** 固定シードの乱数（mulberry32）。同じシードなら毎回同じ並びになる。 */
export interface Random {
  /** 0 以上 1 未満 */
  next(): number;
  /** min 以上 max 以下の整数 */
  int(min: number, max: number): number;
  /** 確率 p で true */
  chance(p: number): boolean;
  pick<T>(items: readonly T[]): T;
  /** 重み付きで1つ選ぶ */
  weighted<T>(items: readonly T[], weight: (item: T) => number): T;
  /** 重複なしで n 個選ぶ */
  sample<T>(items: readonly T[], n: number): T[];
}

export function createRandom(seed: number): Random {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min: number, max: number) => min + Math.floor(next() * (max - min + 1));
  return {
    next,
    int,
    chance: (p) => next() < p,
    pick: (items) => items[Math.floor(next() * items.length)]!,
    weighted: (items, weight) => {
      const total = items.reduce((s, x) => s + weight(x), 0);
      let r = next() * total;
      for (const item of items) {
        r -= weight(item);
        if (r < 0) return item;
      }
      return items[items.length - 1]!;
    },
    sample: (items, n) => {
      const pool = [...items];
      const result = [];
      while (result.length < n && pool.length > 0) result.push(pool.splice(Math.floor(next() * pool.length), 1)[0]!);
      return result;
    },
  };
}
