import type { Metadata } from "next";
import Link from "next/link";
import { FileQuestion } from "lucide-react";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = { title: "ページが見つかりません" };

export default function NotFound() {
  return (
    <div className="flex min-h-svh items-center justify-center bg-background px-4">
      <div className="w-full max-w-md rounded-lg border bg-card p-8 text-center shadow-xs">
        <p className="num text-4xl font-bold tracking-tight text-primary">404</p>
        <FileQuestion className="mx-auto mt-4 size-8 text-muted-foreground" />
        <h1 className="mt-3 text-lg font-semibold">ページが見つかりません</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          URL が間違っているか、ページが移動した可能性があります。
          サイドバーのメニューか、ダッシュボードから目的の画面を開いてください。
        </p>
        <Button asChild className="mt-6">
          <Link href="/dashboard">ダッシュボードへ戻る</Link>
        </Button>
      </div>
    </div>
  );
}
