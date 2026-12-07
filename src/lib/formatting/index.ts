import { format, parseISO } from "date-fns";
import { ja } from "date-fns/locale";

const yenFormatter = new Intl.NumberFormat("ja-JP", { maximumFractionDigits: 0 });
const numberFormatters = new Map<number, Intl.NumberFormat>();

function numberFormatter(digits: number): Intl.NumberFormat {
  let f = numberFormatters.get(digits);
  if (!f) {
    f = new Intl.NumberFormat("ja-JP", { maximumFractionDigits: digits, minimumFractionDigits: 0 });
    numberFormatters.set(digits, f);
  }
  return f;
}

/** 1234567 → "1,234,567" */
export function formatNumber(value: number | null | undefined, digits = 0): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return numberFormatter(digits).format(value);
}

/** 1234567 → "¥1,234,567" */
export function formatYen(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return `${value < 0 ? "-" : ""}¥${yenFormatter.format(Math.abs(value))}`;
}

/** 金額を「万円」「億円」でまとめる（KPI 用） */
export function formatYenCompact(value: number): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? "-" : "";
  if (abs >= 100_000_000) return `${sign}${(abs / 100_000_000).toFixed(2)}億円`;
  if (abs >= 10_000) return `${sign}${formatNumber(Math.round(abs / 10_000))}万円`;
  return `${sign}${formatNumber(abs)}円`;
}

/** 数量（小数は第3位まで） + 単位 */
export function formatQty(value: number | null | undefined, unit?: string): string {
  const n = formatNumber(value, 3);
  return unit ? `${n} ${unit}` : n;
}

/** 0.256 → "25.6%" */
export function formatPercent(ratio: number | null | undefined, digits = 1): string {
  if (ratio === null || ratio === undefined || Number.isNaN(ratio)) return "—";
  return `${(ratio * 100).toFixed(digits)}%`;
}

/** "2026-12-07" → "2026/12/07" */
export function formatDate(value: string | null | undefined, pattern = "yyyy/MM/dd"): string {
  if (!value) return "—";
  return format(parseISO(value), pattern, { locale: ja });
}

/** "2026-12-07" → "2026年12月7日" */
export function formatDateJa(value: string | null | undefined): string {
  return formatDate(value, "yyyy年M月d日");
}

/** "2026-12-07T08:30" → "2026/12/07 08:30" */
export function formatDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  return format(parseISO(value), "yyyy/MM/dd HH:mm", { locale: ja });
}

/** "2026-12-07" → "12/07（月）" */
export function formatDateShort(value: string | null | undefined): string {
  if (!value) return "—";
  return format(parseISO(value), "MM/dd（E）", { locale: ja });
}

/** "2026-12" → "2026年12月" */
export function formatYearMonth(value: string): string {
  const [y, m] = value.split("-");
  return `${y}年${Number(m)}月`;
}
