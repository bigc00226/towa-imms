"use client";

import Link from "next/link";
import { useEffect } from "react";
import { RotateCcw, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";

export default function AppError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="mx-auto mt-10 max-w-lg rounded-lg border bg-card p-6 text-center shadow-xs">
      <TriangleAlert className="mx-auto size-8 text-destructive" />
      <h1 className="mt-3 text-lg font-semibold">画面を表示できませんでした</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        処理中にエラーが発生しました。もう一度表示するか、ダッシュボードに戻ってください。
        入力済みの業務データはブラウザに保存されています。
      </p>
      {error.digest && (
        <p className="mt-2 font-mono text-xs text-muted-foreground">エラー番号：{error.digest}</p>
      )}
      <div className="mt-5 flex justify-center gap-2">
        <Button onClick={() => retry()}>
          <RotateCcw />
          もう一度表示する
        </Button>
        <Button variant="outline" asChild>
          <Link href="/dashboard">ダッシュボードへ</Link>
        </Button>
      </div>
    </div>
  );
}
