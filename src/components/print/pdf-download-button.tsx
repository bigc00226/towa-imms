"use client";

import { useState } from "react";
import { FileDown, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { downloadBlob } from "@/lib/csv";
import { buildDocument, DOC_TYPES, type DocType } from "@/lib/documents";
import { useDbStore } from "@/stores/db-store";

/**
 * 帳票を PDF ファイルで保存する。
 * PDF を作る部品（ライブラリと日本語フォント）は、初めて保存するときに読み込む。
 */
export async function saveDocumentPdf(doc: DocType, id: string): Promise<boolean> {
  const model = buildDocument(useDbStore.getState().db, doc, id);
  if (!model) {
    toast.error(`${DOC_TYPES[doc].label}にできる伝票が見つかりません（取り消した伝票は帳票にできません）`);
    return false;
  }
  const toastId = toast.loading(`${model.label}の PDF を作成しています…`);
  try {
    const { renderDocumentPdf } = await import("./pdf-document");
    const blob = await renderDocumentPdf(model);
    downloadBlob(`${model.fileBase}.pdf`, blob);
    toast.success(`${model.fileBase}.pdf を保存しました`, { id: toastId });
    return true;
  } catch (e) {
    console.warn("PDF の作成に失敗しました", e);
    toast.error("PDF を作成できませんでした。通信状態を確かめて、もう一度お試しください", { id: toastId });
    return false;
  }
}

export function PdfDownloadButton({ doc, id, variant = "outline", label = "PDFで保存" }: { doc: DocType; id: string; variant?: "default" | "outline"; label?: string }) {
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    await saveDocumentPdf(doc, id);
    setBusy(false);
  };
  return (
    <Button size="sm" variant={variant} onClick={() => void save()} disabled={busy} aria-busy={busy}>
      {busy ? <Loader2 className="size-4 animate-spin" /> : <FileDown className="size-4" />}
      {busy ? "PDFを作成中…" : label}
    </Button>
  );
}
