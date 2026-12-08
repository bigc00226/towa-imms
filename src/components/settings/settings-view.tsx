"use client";

import { useCallback, useRef } from "react";
import { useConfirm } from "@/components/common/confirm-dialog";
import { PageHeader } from "@/components/layout/page-header";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useUrlFilters } from "@/hooks/use-url-filters";
import { AuditLogList } from "./audit-log-list";
import { CompanySettingsForm } from "./company-settings-form";
import { DataManagement } from "./data-management";
import { HolidaySettings } from "./holiday-settings";

const TABS = [
  { value: "company", label: "自社情報・税" },
  { value: "holidays", label: "会社休日" },
  { value: "data", label: "データ管理" },
  { value: "logs", label: "操作ログ" },
] as const;

/** システム設定（自社情報・税・会社休日・データ管理・操作ログ） */
export function SettingsView() {
  const confirm = useConfirm();
  const tab = useUrlFilters({ tab: "company" });
  const current = TABS.some((t) => t.value === tab.values.tab) ? tab.values.tab : "company";
  // 自社情報の入力途中でタブを替えると入力が消えるため、確かめてから替える
  const dirty = useRef(false);
  const onDirtyChange = useCallback((value: boolean) => {
    dirty.current = value;
  }, []);

  const change = async (value: string) => {
    if (current === "company" && dirty.current) {
      const ok = await confirm({
        title: "入力内容を破棄しますか？",
        description: "自社情報・税の設定に、保存していない入力内容があります。",
        confirmLabel: "破棄する",
        cancelLabel: "入力を続ける",
        destructive: true,
      });
      if (!ok) return;
      dirty.current = false;
    }
    tab.set("tab", value);
  };

  return (
    <div className="space-y-4">
      <PageHeader title="システム設定" description="帳票に印字する自社情報、税と期首月、会社休日、業務データの保存と操作の記録を管理します" />
      <Tabs value={current} onValueChange={(v) => void change(v)} className="gap-4">
        <TabsList className="h-auto flex-wrap">
          {TABS.map((t) => (
            <TabsTrigger key={t.value} value={t.value}>
              {t.label}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="company">
          <CompanySettingsForm onDirtyChange={onDirtyChange} />
        </TabsContent>
        <TabsContent value="holidays">
          <HolidaySettings />
        </TabsContent>
        <TabsContent value="data">
          <DataManagement />
        </TabsContent>
        <TabsContent value="logs">
          <AuditLogList />
        </TabsContent>
      </Tabs>
    </div>
  );
}
