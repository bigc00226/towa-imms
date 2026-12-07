import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { DataGate } from "./data-gate";
import { PageSkeleton } from "./page-skeleton";

/**
 * 業務画面の本体（Client Component）を置く枠。
 * - URL の値（useParams・useSearchParams）を読む画面はプリレンダリングできないため Suspense で包む。
 * - 業務データの読み込みが終わるまでは、サーバーと同じ読み込み中の表示を出す（Hydration の不一致を防ぐ）。
 */
export function ClientView({ children, fallback }: { children: React.ReactNode; fallback?: React.ReactNode }) {
  const fb = fallback ?? <PageSkeleton />;
  return (
    <Suspense fallback={fb}>
      <DataGate fallback={fb}>{children}</DataGate>
    </Suspense>
  );
}

/** 詳細・入力画面の読み込み中表示 */
export function DetailSkeleton() {
  return (
    <div className="space-y-4" role="status" aria-label="読み込み中">
      <div className="space-y-2">
        <Skeleton className="h-6 w-64" />
        <Skeleton className="h-4 w-40" />
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-20 w-full" />
        ))}
      </div>
      <div className="rounded-lg border bg-card p-4">
        <div className="grid gap-4 sm:grid-cols-2">
          {Array.from({ length: 8 }, (_, i) => (
            <div key={i} className="space-y-1.5">
              <Skeleton className="h-3 w-20" />
              <Skeleton className="h-4 w-48" />
            </div>
          ))}
        </div>
      </div>
      <span className="sr-only">読み込み中です</span>
    </div>
  );
}
