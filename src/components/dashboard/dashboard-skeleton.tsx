import { Skeleton } from "@/components/ui/skeleton";

/** ダッシュボードの読み込み中表示（読み込み後と同じ配置にして、表示が跳ねないようにする） */
export function DashboardSkeleton() {
  return (
    <div className="space-y-4" role="status" aria-label="読み込み中">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-9">
        {Array.from({ length: 9 }, (_, i) => (
          <div key={i} className="space-y-3 rounded-lg border bg-card p-3">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-6 w-20" />
            <Skeleton className="h-3 w-28" />
          </div>
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 3 }, (_, i) => (
          <div key={i} className="rounded-lg border bg-card">
            <div className="border-b px-4 py-3">
              <Skeleton className="h-4 w-32" />
            </div>
            <div className="p-4">
              <Skeleton className="h-[200px] w-full" />
            </div>
          </div>
        ))}
      </div>
      <span className="sr-only">業務データを読み込んでいます</span>
    </div>
  );
}
