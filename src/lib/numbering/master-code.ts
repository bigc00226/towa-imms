/**
 * マスタの新規登録で、コードの初期値を決める（例：C0020 まであれば C0021）。
 * いちばん多い「接頭辞＋桁数」の形を見つけ、その形の最大値の次を返す。
 * コードは利用者が書き換えてよい。重複は業務処理で確かめる。
 */
export function nextMasterCode(codes: readonly string[], fallback: { prefix: string; width: number }): string {
  const groups = new Map<string, { prefix: string; width: number; max: number; count: number }>();
  for (const code of codes) {
    const m = /^(.*?)(\d+)$/.exec(code.trim());
    if (!m) continue;
    const prefix = m[1]!;
    const digits = m[2]!;
    const key = `${prefix}#${digits.length}`;
    const g = groups.get(key) ?? { prefix, width: digits.length, max: 0, count: 0 };
    g.max = Math.max(g.max, Number(digits));
    g.count += 1;
    groups.set(key, g);
  }
  const best = [...groups.values()].sort((a, b) => b.count - a.count || b.max - a.max)[0];
  if (!best) return `${fallback.prefix}${"1".padStart(fallback.width, "0")}`;
  const used = new Set(codes.map((c) => c.trim().toUpperCase()));
  let n = best.max + 1;
  let candidate = `${best.prefix}${String(n).padStart(best.width, "0")}`;
  while (used.has(candidate.toUpperCase())) {
    n += 1;
    candidate = `${best.prefix}${String(n).padStart(best.width, "0")}`;
  }
  return candidate;
}
