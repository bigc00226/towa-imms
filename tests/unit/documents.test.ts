import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { Font, renderToBuffer } from "@react-pdf/renderer";
import { beforeAll, describe, expect, it } from "vitest";
import { DocumentPdf } from "@/components/print/pdf-document";
import { createInitialData } from "@/data/initial-data";
import { calcDocumentTotals } from "@/lib/calculations/documents";
import { buildDocument, DOC_TYPES, safeFileName, type DocType } from "@/lib/documents";
import type { Database } from "@/types/database";

/**
 * 帳票（見積書・注文書・製造指示書・納品書・請求書）の内容と PDF。
 * 印刷プレビューと PDF は同じ内容（buildDocument）から描くので、内容の正しさと PDF が作れることを確かめる。
 * PDF_OUT にフォルダを指定すると、作った PDF をそこに書き出す（見た目の確認用）。
 */

let db: Database;

beforeAll(() => {
  db = createInitialData(new Date(2026, 11, 8, 9, 0));
  const fonts = join(process.cwd(), "public", "fonts");
  Font.register({
    family: "NotoSansJP",
    fonts: [
      { src: join(fonts, "NotoSansJP-Regular.ttf"), fontWeight: 400 },
      { src: join(fonts, "NotoSansJP-Bold.ttf"), fontWeight: 700 },
    ],
  });
});

/** 種類ごとに、帳票にできる伝票を1件選ぶ（明細の多いもの） */
function sampleId(doc: DocType): string {
  switch (doc) {
    case "quotation":
      return [...db.quotations].sort((a, b) => b.lines.length - a.lines.length)[0]!.id;
    case "purchase-order":
      return [...db.purchaseOrders].filter((p) => p.state !== "cancelled").sort((a, b) => b.lines.length - a.lines.length)[0]!.id;
    case "production-order":
      return db.productionOrders.find((p) => p.status !== "cancelled" && p.steps.length >= 3)!.id;
    case "delivery-note":
      return db.shipments.find((s) => s.state === "shipped")!.id;
    case "invoice":
      return [...db.invoices].filter((i) => i.state === "issued").sort((a, b) => b.saleIds.length - a.saleIds.length)[0]!.id;
  }
}

describe("帳票の内容", () => {
  it("見積書の金額は見積の明細から計算した合計と同じ", () => {
    const q = db.quotations.find((x) => x.id === sampleId("quotation"))!;
    const model = buildDocument(db, "quotation", q.id)!;
    const totals = calcDocumentTotals(q.lines, q.taxRate, db.settings.taxRounding);
    expect(model.party!.amount).toBe(totals.total);
    expect(model.tables[0]!.rows).toHaveLength(q.lines.length);
    expect(model.fileBase).toMatch(/^見積書_QT-\d{4}-\d{4}_/);
  });

  it("請求書は適格請求書の記載事項（登録番号・税率ごとの対象額と消費税）を持ち、明細の合計が請求額の税抜と合う", () => {
    const inv = db.invoices.find((x) => x.id === sampleId("invoice"))!;
    const model = buildDocument(db, "invoice", inv.id)!;
    expect(model.issuer!.registrationNo).toMatch(/^登録番号 T\d{13}$/);
    expect(model.totals!.rows.map((r) => r.label)).toEqual([`${inv.taxRate}%対象（税抜）`, `消費税（${inv.taxRate}%）`, "ご請求金額（税込）"]);
    expect(model.party!.amount).toBe(inv.total);
    const lineTotal = model.tables[0]!.rows.reduce((s, r) => s + Number(r[6]!.text.replace(/,/g, "")), 0);
    expect(lineTotal).toBe(inv.subtotal);
    expect(model.terms.find((t) => t.label === "お振込先")!.value).toContain("\n");
  });

  it("取り消した伝票・ない伝票は帳票にしない", () => {
    expect(buildDocument(db, "invoice", "unknown-id")).toBeNull();
    const cancelledPo = db.purchaseOrders.find((p) => p.state === "cancelled");
    if (cancelledPo) expect(buildDocument(db, "purchase-order", cancelledPo.id)).toBeNull();
    const cancelledShipment = db.shipments.find((s) => s.state === "cancelled");
    if (cancelledShipment) expect(buildDocument(db, "delivery-note", cancelledShipment.id)).toBeNull();
  });

  it("ファイル名に使えない文字は除く", () => {
    expect(safeFileName('見積書_QT-1_A/B:C*?"<>|社 ')).toBe("見積書_QT-1_ABC社");
  });
});

describe("PDF", () => {
  it.each(Object.keys(DOC_TYPES) as DocType[])("%s の PDF を作れる", async (doc) => {
    const model = buildDocument(db, doc, sampleId(doc))!;
    const buffer = await renderToBuffer(createElement(DocumentPdf, { model }) as Parameters<typeof renderToBuffer>[0]);
    expect(buffer.subarray(0, 5).toString()).toBe("%PDF-");
    // 日本語フォントのサブセットが埋め込まれている
    expect(buffer.toString("latin1")).toContain("NotoSansJP");
    if (process.env.PDF_OUT) {
      mkdirSync(process.env.PDF_OUT, { recursive: true });
      writeFileSync(join(process.env.PDF_OUT, `${doc}.pdf`), buffer);
    }
  }, 60_000);
});
