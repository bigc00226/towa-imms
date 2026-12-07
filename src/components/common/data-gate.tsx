"use client";

import { TriangleAlertIcon } from "lucide-react";
import { useDbStore } from "@/stores/db-store";
import { PageSkeleton } from "./page-skeleton";

/**
 * 業務データの読み込みが終わるまで中身を描画しない。
 * サーバーでは常に読み込み中の表示になるため、日付や保存データに依存する描画は
 * この内側に置けばプリレンダリングと Hydration の問題を起こさない。
 */
export function DataGate({
  children,
  fallback,
}: {
  children: React.ReactNode;
  fallback?: React.ReactNode;
}) {
  const status = useDbStore((s) => s.status);
  const error = useDbStore((s) => s.error);

  if (status === "error") {
    return (
      <div className="flex items-start gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm">
        <TriangleAlertIcon className="mt-0.5 size-4 shrink-0 text-destructive" />
        <div>
          <p className="font-medium text-destructive">業務データを読み込めませんでした</p>
          <p className="mt-1 text-muted-foreground">{error}</p>
          <p className="mt-1 text-muted-foreground">
            ブラウザの設定で、このサイトのデータ保存（Cookie とサイトデータ）が許可されているか確認してください。
          </p>
        </div>
      </div>
    );
  }
  if (status !== "ready") return fallback ?? <PageSkeleton />;
  return children;
}
