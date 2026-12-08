"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, Printer } from "lucide-react";
import { EmptyState } from "@/components/common/empty-state";
import { Button } from "@/components/ui/button";
import { buildDocument, cancelledDocumentMessage, DOC_TYPES, findDocumentRecord, isDocType, type DocModel, type DocTable } from "@/lib/documents";
import { formatYen } from "@/lib/formatting";
import { cn } from "@/lib/utils";
import { memoByDb } from "@/selectors/memo";
import { useDb } from "@/stores/db-store";
import { PdfDownloadButton } from "./pdf-download-button";

/** 帳票の内容（業務データが変わらなければ同じ参照を返す） */
const documentModel = memoByDb(buildDocument);

export function PrintView() {
  const { doc, id } = useParams<{ doc: string; id: string }>();
  const record = useDb((db) => findDocumentRecord(db, doc, id));
  const model = useDb((db) => (isDocType(doc) ? documentModel(db, doc, id) : null));

  if (!isDocType(doc)) {
    return (
      <Toolbar title="帳票">
        <Missing title="この帳票は印刷できません" description="URL が正しいか確かめてください。" href="/dashboard" label="ダッシュボードへ" />
      </Toolbar>
    );
  }
  const meta = DOC_TYPES[doc];
  const cancelled = record ? cancelledDocumentMessage(doc, record) : null;
  if (!record || cancelled || !model) {
    return (
      <Toolbar title={meta.label}>
        <Missing
          title={cancelled ? cancelled.title : `${meta.label}の元になる伝票が見つかりません`}
          description={cancelled ? cancelled.description : "削除されたか、URL が間違っている可能性があります。"}
          href={cancelled ? meta.back(id) : meta.list}
          label={cancelled ? cancelled.label : `${meta.listLabel}へ`}
        />
      </Toolbar>
    );
  }
  return (
    <Toolbar
      title={`${meta.label}　${model.number}`}
      backHref={meta.back(id)}
      actions={
        <>
          <PdfDownloadButton doc={doc} id={id} variant="default" />
          <Button size="sm" variant="outline" onClick={() => window.print()}>
            <Printer className="size-4" />
            印刷
          </Button>
        </>
      }
    >
      <DocumentSheet model={model} />
    </Toolbar>
  );
}

function Toolbar({ title, backHref, actions, children }: { title: string; backHref?: string; actions?: React.ReactNode; children: React.ReactNode }) {
  return (
    <>
      <div className="no-print sticky top-0 z-10 border-b bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-[210mm] items-center justify-between gap-3 px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            {backHref && (
              <Button asChild variant="ghost" size="sm">
                <Link href={backHref}>
                  <ArrowLeft className="size-4" />
                  戻る
                </Link>
              </Button>
            )}
            <h1 className="truncate text-sm font-medium">{title}</h1>
          </div>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </div>
      </div>
      {actions && <p className="no-print mx-auto mt-3 max-w-[210mm] px-4 text-xs text-neutral-600">「PDFで保存」で、文字を検索・コピーできる PDF ファイルを保存します。用紙は A4 縦です。</p>}
      <div className="px-4 py-4 print:p-0">{children}</div>
    </>
  );
}

function Missing({ title, description, href, label }: { title: string; description: string; href: string; label: string }) {
  return (
    <div className="mx-auto max-w-xl rounded-lg border bg-white">
      <EmptyState
        title={title}
        description={description}
        action={
          <Button asChild size="sm" variant="outline">
            <Link href={href}>{label}</Link>
          </Button>
        }
      />
    </div>
  );
}

/** 印刷するときのファイル名（ブラウザの PDF 保存の既定の名前）になるよう、タブの題名を変える */
function useDocumentTitle(title: string) {
  useEffect(() => {
    const before = document.title;
    document.title = title;
    return () => {
      document.title = before;
    };
  }, [title]);
}

/** A4 の用紙。画面では影つきの紙、印刷ではそのまま */
function DocumentSheet({ model: m }: { model: DocModel }) {
  useDocumentTitle(m.fileBase);
  return (
    <article
      aria-label={`${m.label} ${m.number}`}
      className="mx-auto min-h-[297mm] w-[210mm] max-w-full bg-white px-[14mm] py-[12mm] text-[10.5pt] leading-relaxed text-neutral-900 shadow-md print:min-h-0 print:w-auto print:p-0 print:shadow-none"
    >
      <header className="mb-6">
        <h2 className="border-b-2 border-double border-neutral-800 pb-1 text-center text-[20pt] font-bold tracking-[0.6em] indent-[0.6em]">{m.title}</h2>
        <dl className="mt-3 ml-auto grid w-64 grid-cols-[6.5em_1fr] gap-y-0.5 text-[9pt]">
          {m.meta.map((p) => (
            <div key={p.label} className="contents">
              <dt className="text-neutral-600">{p.label}</dt>
              <dd className="num text-right">{p.value}</dd>
            </div>
          ))}
        </dl>
      </header>

      {m.party && (
        <div className="flex items-start justify-between gap-8">
          <div className="min-w-0 flex-1">
            <p className="border-b border-neutral-800 pb-0.5 text-[14pt] font-bold">
              {m.party.recipient}
              <span className="ml-3 text-[11pt] font-normal">御中</span>
            </p>
            {m.party.attention && <p className="mt-1 text-[9.5pt]">{m.party.attention}</p>}
            <p className="mt-4 text-[9.5pt]">{m.party.greeting}</p>
            {m.party.subject && (
              <p className="mt-2 text-[10.5pt]">
                <span className="mr-3 text-neutral-600">件名</span>
                {m.party.subject}
              </p>
            )}
            <div className="mt-4 inline-flex items-baseline gap-6 border-b-2 border-neutral-800 pr-2 pb-1">
              <span className="text-[11pt] font-bold">{m.party.amountLabel}</span>
              <span className="num text-[18pt] font-bold">{formatYen(m.party.amount)}</span>
              <span className="text-[9pt]">（税込）</span>
            </div>
          </div>
          {m.issuer && <Issuer issuer={m.issuer} />}
        </div>
      )}

      {m.info && (
        <table className="w-full border-collapse text-[9.5pt]">
          <tbody>
            {Array.from({ length: Math.ceil(m.info.length / 2) }, (_, r) => (
              <tr key={r}>
                {m.info!.slice(r * 2, r * 2 + 2).map((i) => (
                  <InfoCell key={i.label} label={i.label} value={i.value} />
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {m.terms.length > 0 && (
        <dl className="mt-4 grid grid-cols-[7em_1fr] gap-y-1 text-[9.5pt]">
          {m.terms.map((t) => (
            <div key={t.label} className="contents">
              <dt className="text-neutral-600">{t.label}</dt>
              <dd className="whitespace-pre-line">{t.value}</dd>
            </div>
          ))}
        </dl>
      )}

      {m.tables.map((t, i) => (
        <DocumentTable key={t.title ?? i} table={t} />
      ))}

      {m.totals && (
        <div className="mt-3 flex items-start justify-between gap-6">
          <p className="text-[8.5pt] text-neutral-600">{m.totals.note}</p>
          <table className="w-80 shrink-0 border-collapse text-[9.5pt]">
            <tbody>
              {m.totals.rows.map((r) => (
                <tr key={r.label}>
                  <th className={cn("border border-neutral-400 bg-neutral-100 px-2 py-1 text-left", r.strong ? "font-bold" : "font-normal")}>{r.label}</th>
                  <td className={cn("num border border-neutral-400 px-2 py-1 text-right", r.strong && "font-bold")}>{r.value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <section className="mt-5 break-inside-avoid">
        <h3 className="text-[9.5pt] font-bold">備考</h3>
        <div className="mt-1 min-h-[4.5em] border border-neutral-400 px-2 py-1.5 text-[9.5pt] whitespace-pre-wrap">{m.note}</div>
      </section>

      {m.stamps && (
        <div className="mt-6 flex justify-end break-inside-avoid">
          <table className="border-collapse text-center text-[9pt]">
            <thead>
              <tr>
                {m.stamps.map((s) => (
                  <th key={s} className={cn("border border-neutral-500 bg-neutral-100 py-1 font-normal", m.stamps!.length === 1 ? "w-28" : "w-20")}>
                    {s}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                {m.stamps.map((s) => (
                  <td key={s} className={cn("border border-neutral-500", m.stamps!.length === 1 ? "h-20" : "h-16")} />
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      )}
      {m.footnote && <p className="mt-3 text-[8.5pt] text-neutral-600">{m.footnote}</p>}
    </article>
  );
}

function Issuer({ issuer }: { issuer: NonNullable<DocModel["issuer"]> }) {
  return (
    <div className="text-[9pt] leading-snug">
      <p className="text-[11.5pt] font-bold">{issuer.name}</p>
      {issuer.lines.map((l) => (
        <p key={l} className="num">
          {l}
        </p>
      ))}
      {issuer.person && <p className="mt-1">{issuer.person}</p>}
      {issuer.registrationNo && <p className="num mt-1">{issuer.registrationNo}</p>}
    </div>
  );
}

const ALIGN = { left: "text-left", center: "text-center", right: "text-right" } as const;

function DocumentTable({ table: t }: { table: DocTable }) {
  const blanks = t.emptyText ? 0 : Math.max(0, (t.minRows ?? 0) - t.rows.length);
  const cell = cn("border px-2", t.tall ? "border-neutral-500 py-1.5" : "border-neutral-400 py-1");
  return (
    <section className={t.title ? "mt-5" : undefined}>
      {t.title && <h3 className="mb-1 text-[10pt] font-bold">{t.title}</h3>}
      <table className={cn("w-full border-collapse", t.title ? "text-[9pt]" : "mt-5 text-[9.5pt]")}>
        <thead>
          <tr className="bg-neutral-100 whitespace-nowrap">
            {t.columns.map((c) => (
              <th key={c.header} className={cn(cell, "font-normal")} style={c.width ? { width: `${c.width}%` } : undefined}>
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {t.rows.length === 0 && t.emptyText ? (
            <tr>
              <td colSpan={t.columns.length} className={cn(cell, "text-center text-neutral-600")}>
                {t.emptyText}
              </td>
            </tr>
          ) : (
            t.rows.map((row, r) => (
              <tr key={r} className="break-inside-avoid">
                {row.map((c, i) => (
                  <td key={i} className={cn(cell, ALIGN[t.columns[i]?.align ?? "left"], t.columns[i]?.align === "right" && "num", "whitespace-pre-line")}>
                    {c.text}
                    {c.sub && <span className="block text-[8.5pt] text-neutral-600">{c.sub}</span>}
                  </td>
                ))}
              </tr>
            ))
          )}
          {Array.from({ length: blanks }, (_, i) => (
            <tr key={`blank-${i}`} aria-hidden>
              {t.columns.map((c, j) => (
                <td key={c.header} className={cn(cell, j === 0 && "h-[2.1em]")} />
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function InfoCell({ label, value }: { label: string; value: string }) {
  return (
    <>
      <th className="w-[6.5em] border border-neutral-500 bg-neutral-100 px-1.5 py-1 text-left font-medium whitespace-nowrap">{label}</th>
      <td className="border border-neutral-500 px-1.5 py-1">{value}</td>
    </>
  );
}
