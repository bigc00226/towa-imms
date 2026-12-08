/**
 * CSV の作成とダウンロード。
 * Excel で開いても文字化けしないよう UTF-8（BOM 付き）・改行 CRLF で出力する。
 */

export type CsvValue = string | number | boolean | null | undefined;

function escapeCell(value: CsvValue): string {
  if (value === null || value === undefined) return "";
  const text = typeof value === "boolean" ? (value ? "はい" : "いいえ") : String(value);
  // 先頭が = + - @ の文字列は表計算ソフトで式として扱われるため、先頭に ' を付けて文字として扱わせる
  const safe = typeof value === "string" && /^[=+\-@\t\r]/.test(text) && !/^-?\d+(\.\d+)?$/.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function toCsv(headers: readonly string[], rows: readonly (readonly CsvValue[])[]): string {
  const lines = [headers.map(escapeCell).join(","), ...rows.map((r) => r.map(escapeCell).join(","))];
  return `﻿${lines.join("\r\n")}\r\n`;
}

/** ファイル名：<名前>_<YYYYMMDD>.csv */
export function csvFileName(base: string, date: string): string {
  return `${base}_${date.replace(/-/g, "")}.csv`;
}

/** ブラウザでファイルとして保存させる */
export function downloadText(fileName: string, content: string, type = "text/csv;charset=utf-8"): void {
  downloadBlob(fileName, new Blob([content], { type }));
}

/** ブラウザでファイル（PDF など）として保存させる */
export function downloadBlob(fileName: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // ダウンロードが始まってから URL を解放する
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
