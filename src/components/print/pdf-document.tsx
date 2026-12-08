/**
 * 帳票の PDF。@react-pdf/renderer で、文字を検索・コピーできる A4 縦の PDF を作る。
 * このファイルは「PDFで保存」を押したときだけ読み込む（ライブラリとフォントで数 MB あるため）。
 */
import { Document, Font, Page, pdf, StyleSheet, Text, View } from "@react-pdf/renderer";
import type { DocCell, DocModel, DocTable } from "@/lib/documents";
import { formatYen } from "@/lib/formatting";

const FONT = "NotoSansJP";
let fontsRegistered = false;

/** 日本語フォント（Noto Sans JP の JIS 第1・第2水準のサブセット。public/fonts） */
function registerFonts() {
  if (fontsRegistered) return;
  const base = typeof window === "undefined" ? "" : window.location.origin;
  Font.register({
    family: FONT,
    fonts: [
      { src: `${base}/fonts/NotoSansJP-Regular.ttf`, fontWeight: 400 },
      { src: `${base}/fonts/NotoSansJP-Bold.ttf`, fontWeight: 700 },
    ],
  });
  fontsRegistered = true;
}

const INK = "#171717";
const MUTED = "#525252";
const RULE = "#a3a3a3";
const RULE_DARK = "#737373";
const HEAD_BG = "#f5f5f5";

const s = StyleSheet.create({
  page: { fontFamily: FONT, fontSize: 9.5, color: INK, paddingTop: 34, paddingBottom: 40, paddingHorizontal: 40 },
  title: { textAlign: "center", fontSize: 20, fontWeight: 700, letterSpacing: 10, paddingLeft: 10, paddingBottom: 3 },
  titleRule: { borderBottomWidth: 1.2, borderBottomColor: INK },
  titleRule2: { borderBottomWidth: 0.6, borderBottomColor: INK, marginTop: 1.5 },
  meta: { marginTop: 8, marginLeft: "auto", width: 190, fontSize: 9 },
  metaRow: { flexDirection: "row", justifyContent: "space-between", marginBottom: 1 },
  muted: { color: MUTED },
  partyRow: { flexDirection: "row", justifyContent: "space-between", marginTop: 16 },
  partyLeft: { flexGrow: 1, flexShrink: 1, flexBasis: 0, paddingRight: 24 },
  recipient: { flexDirection: "row", alignItems: "flex-end", borderBottomWidth: 0.75, borderBottomColor: INK, paddingBottom: 2 },
  recipientName: { fontSize: 14, fontWeight: 700 },
  honorific: { fontSize: 11, marginLeft: 8, marginBottom: 1 },
  amountBox: { flexDirection: "row", alignItems: "flex-end", alignSelf: "flex-start", marginTop: 12, borderBottomWidth: 1.5, borderBottomColor: INK, paddingRight: 6, paddingBottom: 2 },
  issuer: { width: 225, fontSize: 9 },
  infoRow: { flexDirection: "row" },
  infoLabel: { width: 72, backgroundColor: HEAD_BG, borderWidth: 0.75, borderColor: RULE_DARK, paddingHorizontal: 4, paddingVertical: 3, fontWeight: 700 },
  infoValue: { flexGrow: 1, flexBasis: 0, borderWidth: 0.75, borderColor: RULE_DARK, paddingHorizontal: 4, paddingVertical: 3 },
  terms: { marginTop: 12 },
  termRow: { flexDirection: "row", marginBottom: 2 },
  termLabel: { width: 72, color: MUTED },
  termValue: { flexGrow: 1, flexBasis: 0 },
  table: { marginTop: 14, borderTopWidth: 0.75, borderLeftWidth: 0.75 },
  tr: { flexDirection: "row" },
  sub: { fontSize: 8, color: MUTED },
  totalsRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", marginTop: 8 },
  totals: { width: 240, borderTopWidth: 0.75, borderLeftWidth: 0.75, borderColor: RULE },
  remarksTitle: { marginTop: 14, fontWeight: 700 },
  remarks: { marginTop: 3, minHeight: 46, borderWidth: 0.75, borderColor: RULE, paddingHorizontal: 5, paddingVertical: 4 },
  stamps: { flexDirection: "row", justifyContent: "flex-end", marginTop: 16 },
  footnote: { marginTop: 8, fontSize: 8.5, color: MUTED },
  pageNumber: { position: "absolute", bottom: 18, right: 40, fontSize: 8, color: MUTED },
});

function Cell({ cell, width, align, border, tall, header }: { cell: DocCell; width?: number; align?: "left" | "center" | "right"; border: string; tall?: boolean; header?: boolean }) {
  return (
    <View
      style={{
        ...(width ? { width: `${width}%` } : { flexGrow: 1, flexBasis: 0 }),
        borderRightWidth: 0.75,
        borderBottomWidth: 0.75,
        borderColor: border,
        paddingHorizontal: 4,
        paddingVertical: tall ? 4 : 3,
        backgroundColor: header ? HEAD_BG : undefined,
      }}
    >
      <Text style={{ textAlign: header ? "center" : (align ?? "left") }}>{cell.text}</Text>
      {cell.sub ? <Text style={[s.sub, { textAlign: align ?? "left" }]}>{cell.sub}</Text> : null}
    </View>
  );
}

function PdfTable({ table: t }: { table: DocTable }) {
  const border = t.tall ? RULE_DARK : RULE;
  const blanks = t.emptyText ? 0 : Math.max(0, (t.minRows ?? 0) - t.rows.length);
  return (
    <View style={t.title ? { marginTop: 14 } : undefined}>
      {t.title ? <Text style={{ fontSize: 10, fontWeight: 700, marginBottom: 3 }}>{t.title}</Text> : null}
      <View style={[s.table, { borderColor: border, marginTop: t.title ? 0 : 14, fontSize: t.title ? 9 : 9.5 }]}>
        <View style={s.tr} wrap={false}>
          {t.columns.map((c) => (
            <Cell key={c.header} cell={{ text: c.header }} width={c.width} border={border} header />
          ))}
        </View>
        {t.rows.length === 0 && t.emptyText ? (
          <View style={s.tr}>
            <Cell cell={{ text: t.emptyText }} align="center" border={border} />
          </View>
        ) : (
          t.rows.map((row, r) => (
            <View key={r} style={s.tr} wrap={false}>
              {row.map((c, i) => (
                <Cell key={i} cell={c} width={t.columns[i]?.width} align={t.columns[i]?.align} border={border} tall={t.tall} />
              ))}
            </View>
          ))
        )}
        {Array.from({ length: blanks }, (_, r) => (
          <View key={`blank-${r}`} style={[s.tr, { height: 20 }]} wrap={false}>
            {t.columns.map((c) => (
              <Cell key={c.header} cell={{ text: "" }} width={c.width} border={border} />
            ))}
          </View>
        ))}
      </View>
    </View>
  );
}

export function DocumentPdf({ model: m }: { model: DocModel }) {
  return (
    <Document title={m.fileBase} author={m.issuer?.name ?? ""} subject={`${m.label} ${m.number}`} creator="統合生産管理システム" producer="統合生産管理システム" language="ja">
      <Page size="A4" style={s.page}>
        <View>
          <Text style={s.title}>{m.title}</Text>
          <View style={s.titleRule} />
          <View style={s.titleRule2} />
        </View>
        <View style={s.meta}>
          {m.meta.map((p) => (
            <View key={p.label} style={s.metaRow}>
              <Text style={s.muted}>{p.label}</Text>
              <Text>{p.value}</Text>
            </View>
          ))}
        </View>

        {m.party ? (
          <View style={s.partyRow}>
            <View style={s.partyLeft}>
              <View style={s.recipient}>
                <Text style={s.recipientName}>{m.party.recipient}</Text>
                <Text style={s.honorific}>御中</Text>
              </View>
              {m.party.attention ? <Text style={{ marginTop: 3 }}>{m.party.attention}</Text> : null}
              <Text style={{ marginTop: 10 }}>{m.party.greeting}</Text>
              {m.party.subject ? (
                <View style={{ flexDirection: "row", marginTop: 5, fontSize: 10.5 }}>
                  <Text style={[s.muted, { marginRight: 8 }]}>件名</Text>
                  <Text style={{ flexGrow: 1, flexBasis: 0 }}>{m.party.subject}</Text>
                </View>
              ) : null}
              <View style={s.amountBox}>
                <Text style={{ fontSize: 11, fontWeight: 700, marginRight: 16, marginBottom: 2 }}>{m.party.amountLabel}</Text>
                <Text style={{ fontSize: 18, fontWeight: 700 }}>{formatYen(m.party.amount)}</Text>
                <Text style={{ fontSize: 9, marginLeft: 10, marginBottom: 3 }}>（税込）</Text>
              </View>
            </View>
            {m.issuer ? (
              <View style={s.issuer}>
                <Text style={{ fontSize: 11.5, fontWeight: 700 }}>{m.issuer.name}</Text>
                {m.issuer.lines.map((l) => (
                  <Text key={l}>{l}</Text>
                ))}
                {m.issuer.person ? <Text style={{ marginTop: 3 }}>{m.issuer.person}</Text> : null}
                {m.issuer.registrationNo ? <Text style={{ marginTop: 3 }}>{m.issuer.registrationNo}</Text> : null}
              </View>
            ) : null}
          </View>
        ) : null}

        {m.info ? (
          <View style={{ marginTop: 6 }}>
            {Array.from({ length: Math.ceil(m.info.length / 2) }, (_, r) => (
              <View key={r} style={s.infoRow} wrap={false}>
                {m.info!.slice(r * 2, r * 2 + 2).map((i) => (
                  <View key={i.label} style={{ flexDirection: "row", width: "50%" }}>
                    <Text style={s.infoLabel}>{i.label}</Text>
                    <Text style={s.infoValue}>{i.value}</Text>
                  </View>
                ))}
              </View>
            ))}
          </View>
        ) : null}

        {m.terms.length > 0 ? (
          <View style={s.terms}>
            {m.terms.map((t) => (
              <View key={t.label} style={s.termRow} wrap={false}>
                <Text style={s.termLabel}>{t.label}</Text>
                <Text style={s.termValue}>{t.value}</Text>
              </View>
            ))}
          </View>
        ) : null}

        {m.tables.map((t, i) => (
          <PdfTable key={t.title ?? i} table={t} />
        ))}

        {m.totals ? (
          <View style={s.totalsRow} wrap={false}>
            <Text style={{ flexGrow: 1, flexBasis: 0, fontSize: 8.5, color: MUTED, paddingRight: 16 }}>{m.totals.note ?? ""}</Text>
            <View style={s.totals}>
              {m.totals.rows.map((r) => (
                <View key={r.label} style={s.tr}>
                  <Text style={{ width: "58%", backgroundColor: HEAD_BG, borderRightWidth: 0.75, borderBottomWidth: 0.75, borderColor: RULE, paddingHorizontal: 5, paddingVertical: 3, fontWeight: r.strong ? 700 : 400 }}>{r.label}</Text>
                  <Text style={{ width: "42%", textAlign: "right", borderRightWidth: 0.75, borderBottomWidth: 0.75, borderColor: RULE, paddingHorizontal: 5, paddingVertical: 3, fontWeight: r.strong ? 700 : 400 }}>{r.value}</Text>
                </View>
              ))}
            </View>
          </View>
        ) : null}

        <View wrap={false}>
          <Text style={s.remarksTitle}>備考</Text>
          <Text style={s.remarks}>{m.note}</Text>
        </View>

        {m.stamps ? (
          <View style={s.stamps} wrap={false}>
            {m.stamps.map((label, i) => (
              <View key={label} style={{ width: m.stamps!.length === 1 ? 84 : 60, borderWidth: 0.75, borderLeftWidth: i === 0 ? 0.75 : 0, borderColor: RULE_DARK }}>
                <Text style={{ textAlign: "center", fontSize: 9, backgroundColor: HEAD_BG, borderBottomWidth: 0.75, borderColor: RULE_DARK, paddingVertical: 2 }}>{label}</Text>
                <View style={{ height: m.stamps!.length === 1 ? 58 : 48 }} />
              </View>
            ))}
          </View>
        ) : null}
        {m.footnote ? <Text style={s.footnote}>{m.footnote}</Text> : null}

        <Text style={s.pageNumber} render={({ pageNumber, totalPages }) => (totalPages > 1 ? `${m.number}　${pageNumber} / ${totalPages}` : "")} fixed />
      </Page>
    </Document>
  );
}

/** 帳票の PDF を作る */
export async function renderDocumentPdf(model: DocModel): Promise<Blob> {
  registerFonts();
  return pdf(<DocumentPdf model={model} />).toBlob();
}
