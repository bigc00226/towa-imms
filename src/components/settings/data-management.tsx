"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Download, RotateCcw, Upload } from "lucide-react";
import { toast } from "sonner";
import { Callout } from "@/components/common/callout";
import { useConfirm } from "@/components/common/confirm-dialog";
import { Stat, StatGrid } from "@/components/common/stat";
import { Button } from "@/components/ui/button";
import { downloadText } from "@/lib/csv";
import { formatDate, formatDateTime, formatNumber } from "@/lib/formatting";
import { getStorage } from "@/lib/storage";
import { backupFileName, createBackupText, parseBackupText } from "@/lib/storage/backup";
import { useDbStore } from "@/stores/db-store";
import type { Database } from "@/types/database";

/** 件数を見せるデータ（画面の分類の順） */
const COUNTS: { group: string; items: { label: string; count: (db: Database) => number }[] }[] = [
  {
    group: "マスタ",
    items: [
      { label: "顧客", count: (db) => db.customers.length },
      { label: "仕入先", count: (db) => db.suppliers.length },
      { label: "社員", count: (db) => db.employees.length },
      { label: "製品", count: (db) => db.products.length },
      { label: "材料", count: (db) => db.materials.length },
    ],
  },
  {
    group: "営業・購買・生産",
    items: [
      { label: "見積", count: (db) => db.quotations.length },
      { label: "受注", count: (db) => db.salesOrders.length },
      { label: "発注", count: (db) => db.purchaseOrders.length },
      { label: "入荷", count: (db) => db.receipts.length },
      { label: "生産指示", count: (db) => db.productionOrders.length },
      { label: "作業実績", count: (db) => db.workRecords.length },
    ],
  },
  {
    group: "在庫・販売・請求",
    items: [
      { label: "入出庫", count: (db) => db.inventoryTransactions.length },
      { label: "棚卸", count: (db) => db.stocktakes.length },
      { label: "出荷", count: (db) => db.shipments.length },
      { label: "売上", count: (db) => db.sales.length },
      { label: "請求", count: (db) => db.invoices.length },
      { label: "入金", count: (db) => db.payments.length },
    ],
  },
  {
    group: "勤怠・記録",
    items: [
      { label: "勤怠", count: (db) => db.attendance.length },
      { label: "操作ログ", count: (db) => db.auditLogs.length },
    ],
  },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

/** データ管理：保存の状態・バックアップ・復元・初期状態へ戻す */
export function DataManagement() {
  const router = useRouter();
  const confirm = useConfirm();
  const db = useDbStore((s) => s.db);
  const lastSavedAt = useDbStore((s) => s.lastSavedAt);
  const saveState = useDbStore((s) => s.saveState);
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  // 退避したデータの有無（削除したら表示を消す）
  const [evacuated, setEvacuated] = useState(() => getStorage().readBackup() !== null);

  // 保存するたびに、保存しているデータの大きさを測り直す
  const size = useMemo(() => (lastSavedAt ? getStorage().size() : 0), [lastSavedAt]);

  const backup = () => {
    // まだ保存していない変更も含めて書き出す
    useDbStore.getState().flush();
    const now = new Date();
    downloadText(backupFileName(now), createBackupText(useDbStore.getState().db, now), "application/json");
    toast.success("バックアップを保存しました");
  };

  const restore = async (file: File) => {
    setBusy(true);
    try {
      const parsed = parseBackupText(await file.text());
      if (!parsed.ok) {
        toast.error(parsed.reason);
        return;
      }
      const next = parsed.db;
      const ok = await confirm({
        title: "バックアップから復元しますか？",
        description: (
          <span className="block space-y-1.5">
            <span className="block">
              「{file.name}」の内容（{parsed.exportedAt ? `${formatDateTime(parsed.exportedAt)} に保存` : "保存日時不明"}・受注 {formatNumber(next.salesOrders.length)}件・請求 {formatNumber(next.invoices.length)}件）で、今のデータをすべて置き換えます。
            </span>
            <span className="block">置き換えた後は元に戻せません。必要なら、先に今のデータのバックアップを保存してください。</span>
          </span>
        ),
        confirmLabel: "復元する",
        destructive: true,
      });
      if (!ok) return;
      const result = useDbStore.getState().replace(next);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success("バックアップから復元しました");
      router.push("/dashboard");
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const reset = async () => {
    const ok = await confirm({
      title: "初期状態に戻しますか？",
      description: "登録・変更したデータはすべて消え、今日を基準にした初期データ（約1年分の取引）に置き換わります。元に戻せません。必要なら、先にバックアップを保存してください。",
      confirmLabel: "初期状態に戻す",
      destructive: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      const result = useDbStore.getState().resetToInitial();
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success("初期状態に戻しました");
      router.push("/dashboard");
    } finally {
      setBusy(false);
    }
  };

  const downloadEvacuated = () => {
    const text = getStorage().readBackup();
    if (text === null) return;
    downloadText(`退避した業務データ_${formatDate(new Date().toISOString(), "yyyyMMdd")}.txt`, text, "text/plain;charset=utf-8");
  };

  const deleteEvacuated = async () => {
    const ok = await confirm({ title: "退避したデータを削除しますか？", description: "読み込めなかった以前の保存データを削除します。元に戻せません。", confirmLabel: "削除する", destructive: true });
    if (!ok) return;
    getStorage().clearBackup();
    setEvacuated(false);
    toast.success("退避したデータを削除しました");
  };

  return (
    <div className="space-y-4">
      <Callout tone="muted" title="データはこのブラウザに保存しています">
        業務データは、使っているブラウザ（localStorage）に保存しています。別のブラウザ・別の端末とは共有されません。ブラウザの閲覧データを消すと業務データも消えるため、定期的にバックアップを保存してください。
      </Callout>

      <StatGrid>
        <Stat label="保存しているデータの大きさ" value={formatBytes(size)} note="圧縮して保存しています" />
        <Stat label="最後に保存した日時" value={lastSavedAt ? formatDateTime(lastSavedAt) : "—"} note={saveState === "pending" ? "保存待ちの変更があります" : saveState === "error" ? "保存できませんでした" : "変更はすぐに保存されます"} />
        <Stat label="初期データの基準日" value={formatDate(db.meta.seedBaseDate)} note="初期データはこの日を基準に作りました" />
        <Stat label="データの版" value={db.meta.schemaVersion} note="バックアップの互換性の確認に使います" />
      </StatGrid>

      <section className="rounded-lg border bg-card" aria-label="登録件数">
        <header className="border-b px-4 py-2.5">
          <h2 className="text-sm font-semibold">登録件数</h2>
        </header>
        <div className="grid gap-x-6 gap-y-4 p-4 sm:grid-cols-2 lg:grid-cols-4">
          {COUNTS.map((g) => (
            <dl key={g.group} className="space-y-1 text-sm">
              <p className="text-xs font-medium text-muted-foreground">{g.group}</p>
              {g.items.map((item) => (
                <div key={item.label} className="flex justify-between gap-3 border-b border-dashed py-0.5 last:border-0">
                  <dt className="text-muted-foreground">{item.label}</dt>
                  <dd className="num">{formatNumber(item.count(db))}件</dd>
                </div>
              ))}
            </dl>
          ))}
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-3">
        <section className="flex flex-col rounded-lg border bg-card" aria-label="バックアップ">
          <header className="border-b px-4 py-2.5">
            <h2 className="text-sm font-semibold">バックアップ</h2>
          </header>
          <div className="flex flex-1 flex-col gap-3 p-4 text-[13px] text-muted-foreground">
            <p className="flex-1">今の業務データ（マスタ・取引・設定・操作ログ）をすべて、1つのファイル（.json）に保存します。</p>
            <Button type="button" variant="outline" onClick={backup} disabled={busy} className="self-start">
              <Download aria-hidden />
              バックアップを保存
            </Button>
          </div>
        </section>

        <section className="flex flex-col rounded-lg border bg-card" aria-label="復元">
          <header className="border-b px-4 py-2.5">
            <h2 className="text-sm font-semibold">復元</h2>
          </header>
          <div className="flex flex-1 flex-col gap-3 p-4 text-[13px] text-muted-foreground">
            <p className="flex-1">保存したバックアップのファイルを選ぶと、その内容で今のデータを置き換えます。古い版のファイルは今の版に合わせて読み込みます。</p>
            <input
              ref={fileRef}
              type="file"
              accept=".json,application/json"
              className="sr-only"
              aria-label="バックアップのファイルを選ぶ"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void restore(file);
              }}
            />
            <Button type="button" variant="outline" onClick={() => fileRef.current?.click()} disabled={busy} className="self-start">
              <Upload aria-hidden />
              ファイルを選んで復元
            </Button>
          </div>
        </section>

        <section className="flex flex-col rounded-lg border border-red-200 bg-card" aria-label="初期状態に戻す">
          <header className="border-b border-red-200 px-4 py-2.5">
            <h2 className="text-sm font-semibold text-red-700">初期状態に戻す</h2>
          </header>
          <div className="flex flex-1 flex-col gap-3 p-4 text-[13px] text-muted-foreground">
            <p className="flex-1">すべてのデータを消して、今日を基準にした初期データ（マスタと約1年分の取引）を作り直します。</p>
            <Button type="button" variant="destructive" onClick={() => void reset()} disabled={busy} className="self-start">
              <RotateCcw aria-hidden />
              初期状態に戻す
            </Button>
          </div>
        </section>
      </div>

      {evacuated && (
        <Callout
          tone="warning"
          title="読み込めなかった以前のデータを退避しています"
          action={
            <>
              <Button type="button" size="sm" variant="outline" onClick={downloadEvacuated}>
                ダウンロード
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => void deleteEvacuated()}>
                削除
              </Button>
            </>
          }
        >
          以前に保存していたデータを、形式の違いなどで読み込めなかったため、初期データで開始しました。以前のデータはこのブラウザに退避してあります。
        </Callout>
      )}
    </div>
  );
}
