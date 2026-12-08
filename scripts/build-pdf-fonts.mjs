/**
 * PDF 保存で使う日本語フォントを作る。
 *
 *   npm run fonts:pdf -- <NotoSansJP[wght].ttf のパス>
 *
 * Noto Sans JP（SIL Open Font License 1.1、https://github.com/google/fonts/tree/main/ofl/notosansjp）の
 * 可変フォントから、標準（400）と太字（700）の2つを取り出し、使う文字だけに絞って public/fonts に書き出す。
 * 絞る文字：ASCII・半角カナ・JIS X 0208（第1・第2水準漢字、かな、記号）・NEC 特殊文字（①・㈱ など）・
 * このプロジェクトのソースに出てくる文字（初期データの社名・品名など）。
 * フォントは PDF 保存を押したときだけ読み込むので、画面の表示速度には影響しない。
 */
import { readFileSync, readdirSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import subsetFont from "subset-font";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const input = process.argv[2];
if (!input) {
  console.error("使い方: npm run fonts:pdf -- <NotoSansJP[wght].ttf のパス>");
  process.exit(1);
}

const chars = new Set();
// ASCII
for (let c = 0x20; c <= 0x7e; c++) chars.add(String.fromCodePoint(c));
// 半角カナ
for (let c = 0xff61; c <= 0xff9f; c++) chars.add(String.fromCodePoint(c));
// JIS X 0208（Shift_JIS の 2 バイト文字。0x87 は NEC 特殊文字）
const sjis = new TextDecoder("shift_jis", { fatal: true });
const leads = [];
for (let b = 0x81; b <= 0x9f; b++) leads.push(b);
for (let b = 0xe0; b <= 0xea; b++) leads.push(b);
for (const lead of leads) {
  for (let trail = 0x40; trail <= 0xfc; trail++) {
    if (trail === 0x7f) continue;
    try {
      const ch = sjis.decode(new Uint8Array([lead, trail]));
      if (ch && ch !== "�") chars.add(ch);
    } catch {
      // 割り当てのない符号
    }
  }
}
// 表記ゆれしやすい記号（波ダッシュ・全角チルダ・マイナス・円記号など）
for (const ch of "〜～−‐–—―¥￥©®™°±×÷€№℡…‥・") chars.add(ch);
// ソースに出てくる文字
function walk(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path);
    else if (/\.(ts|tsx)$/.test(name)) for (const ch of readFileSync(path, "utf8")) if (ch.codePointAt(0) > 0x7e) chars.add(ch);
  }
}
walk(join(root, "src"));

const text = [...chars].join("");
const source = readFileSync(resolve(input));
const outDir = join(root, "public", "fonts");
mkdirSync(outDir, { recursive: true });
for (const [name, wght] of [
  ["NotoSansJP-Regular", 400],
  ["NotoSansJP-Bold", 700],
]) {
  const out = await subsetFont(source, text, { targetFormat: "truetype", variationAxes: { wght } });
  writeFileSync(join(outDir, `${name}.ttf`), out);
  console.log(`${name}.ttf  ${chars.size}文字  ${(out.length / 1024).toFixed(0)}KB`);
}
