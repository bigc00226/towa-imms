"use client";

import "./globals.css";

/** ルートレイアウト自体でエラーになったときの画面 */
export default function GlobalError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  return (
    <html lang="ja">
      <body className="flex min-h-svh items-center justify-center bg-background px-4 font-sans">
        <div className="w-full max-w-md rounded-lg border bg-card p-8 text-center">
          <h1 className="text-lg font-semibold">システムを表示できませんでした</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            時間をおいてから、もう一度表示してください。
          </p>
          {error.digest && (
            <p className="mt-2 font-mono text-xs text-muted-foreground">エラー番号：{error.digest}</p>
          )}
          <button
            type="button"
            onClick={() => retry()}
            className="mt-6 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
          >
            もう一度表示する
          </button>
        </div>
      </body>
    </html>
  );
}
