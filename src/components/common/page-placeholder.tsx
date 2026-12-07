import { PageHeader } from "@/components/layout/page-header";
import { DataGate } from "./data-gate";

/** 開発中の画面。各フェーズで本実装に置き換える。 */
export function PagePlaceholder({ title, phase }: { title: string; phase: number }) {
  return (
    <>
      <PageHeader title={title} />
      <DataGate>
        <div className="rounded-lg border border-dashed bg-card p-10 text-center text-sm text-muted-foreground">
          この画面は PHASE {phase} で実装します。
        </div>
      </DataGate>
    </>
  );
}
