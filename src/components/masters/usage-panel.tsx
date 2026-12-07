"use client";

import { CircleCheck, Link2 } from "lucide-react";
import { Panel } from "@/components/dashboard/panel";
import { masterUsageOf } from "@/selectors/master-usage";
import { useDb } from "@/stores/db-store";
import type { ID } from "@/types/common";
import type { MasterCollection } from "@/types/database";
import { MASTER_META } from "./master-config";

/** このマスタがどこで使われているか（削除できるかどうかの目安） */
export function UsagePanel({ collection, id }: { collection: MasterCollection; id: ID }) {
  const usage = useDb((db) => masterUsageOf(db, collection, id));
  const noun = MASTER_META[collection].noun;
  return (
    <Panel title="使用状況" description={usage.length > 0 ? "使われているため削除できません（無効にはできます）" : undefined}>
      {usage.length === 0 ? (
        <p className="flex items-start gap-2 px-4 py-3 text-sm text-muted-foreground">
          <CircleCheck className="mt-0.5 size-4 shrink-0 text-emerald-600" aria-hidden />
          この{noun}はまだどこにも使われていません。不要なら削除できます。
        </p>
      ) : (
        <ul className="divide-y text-sm">
          {usage.map((u) => (
            <li key={u.label} className="flex items-center justify-between gap-2 px-4 py-2">
              <span className="flex items-center gap-2">
                <Link2 className="size-3.5 text-muted-foreground" aria-hidden />
                {u.label}
              </span>
              <span className="num text-muted-foreground">{u.count.toLocaleString("ja-JP")}件</span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
