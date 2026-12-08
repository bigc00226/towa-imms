"use client";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { ID } from "@/types/common";
import type { EntityType } from "@/types/transactions";
import { AuditHistory } from "./detail-parts";

export interface RecordTab {
  value: string;
  label: string;
  content: React.ReactNode;
}

/** 伝票の詳細画面のタブ。最後に「変更履歴」（このデータの操作ログ）を付ける */
export function RecordTabs({ tabs, history }: { tabs: RecordTab[]; history: { entityType: EntityType; entityId: ID } }) {
  return (
    <Tabs defaultValue={tabs[0]?.value ?? "history"} className="gap-3">
      <TabsList className="max-w-full justify-start overflow-x-auto">
        {tabs.map((t) => (
          <TabsTrigger key={t.value} value={t.value}>
            {t.label}
          </TabsTrigger>
        ))}
        <TabsTrigger value="history">変更履歴</TabsTrigger>
      </TabsList>
      {tabs.map((t) => (
        <TabsContent key={t.value} value={t.value}>
          {t.content}
        </TabsContent>
      ))}
      <TabsContent value="history">
        <section className="rounded-lg border bg-card" aria-label="変更履歴">
          <AuditHistory entityType={history.entityType} entityId={history.entityId} />
        </section>
      </TabsContent>
    </Tabs>
  );
}
