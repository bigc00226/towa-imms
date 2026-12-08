"use client";

import { useMemo } from "react";
import Link from "next/link";
import { DataTable, type DataTableColumn } from "@/components/common/data-table";
import { ALL, FilterSelect, type FilterOption } from "@/components/common/filter-select";
import { useUrlFilters } from "@/hooks/use-url-filters";
import { addDaysISO } from "@/lib/dates";
import { formatDateTime } from "@/lib/formatting";
import { auditRows, SYSTEM_USER, type AuditRow } from "@/selectors/audit-views";
import { ENTITY_LABEL, ENTITY_TYPES } from "@/selectors/entity-links";
import { useDb, useToday } from "@/stores/db-store";
import type { FieldChange } from "@/types/transactions";

const PERIOD_OPTIONS: FilterOption[] = [
  { value: "today", label: "今日" },
  { value: "7d", label: "直近7日" },
  { value: "30d", label: "直近30日" },
];

/** 変更内容の表示で出す項目の数（残りは「ほか n項目」） */
const CHANGE_PREVIEW = 3;

const changeText = (c: FieldChange) => `${c.label}：${c.before || "（空欄）"} → ${c.after || "（空欄）"}`;

/** 操作ログ（誰が・いつ・何に・何をしたか）。対象のデータへ移動できる */
export function AuditLogList() {
  const today = useToday();
  const rows = useDb(auditRows);
  const { values, set, clear, filtered } = useUrlFilters({ type: ALL, user: ALL, period: ALL });

  const typeOptions = useMemo<FilterOption[]>(() => {
    const present = new Set(rows.map((r) => r.log.entityType));
    return ENTITY_TYPES.filter((t) => present.has(t)).map((t) => ({ value: t, label: ENTITY_LABEL[t] }));
  }, [rows]);

  const userOptions = useMemo<FilterOption[]>(() => {
    const users = new Map<string, string>();
    for (const r of rows) users.set(r.log.userId ?? SYSTEM_USER, r.userName);
    return [...users].map(([value, label]) => ({ value, label })).sort((a, b) => (a.value === SYSTEM_USER ? 1 : b.value === SYSTEM_USER ? -1 : a.label.localeCompare(b.label, "ja")));
  }, [rows]);

  const data = useMemo(() => {
    const since = values.period === "today" ? today : values.period === "7d" ? addDaysISO(today, -6) : values.period === "30d" ? addDaysISO(today, -29) : "";
    return rows.filter(
      (r) =>
        (values.type === ALL || r.log.entityType === values.type) &&
        (values.user === ALL || (r.log.userId ?? SYSTEM_USER) === values.user) &&
        (!since || r.date >= since),
    );
  }, [rows, values, today]);

  const columns: DataTableColumn<AuditRow>[] = [
    { id: "at", header: "日時", cell: (r) => <span className="num whitespace-nowrap">{formatDateTime(r.log.at)}</span>, sortValue: (r) => r.log.at, csv: (r) => formatDateTime(r.log.at), className: "w-36" },
    { id: "user", header: "操作者", cell: (r) => <span className="whitespace-nowrap">{r.userName}</span>, sortValue: (r) => r.userName, className: "w-28", hideBelow: "md" },
    { id: "type", header: "種類", cell: (r) => <span className="whitespace-nowrap text-muted-foreground">{r.typeLabel}</span>, sortValue: (r) => r.typeLabel, className: "w-24", hideBelow: "sm" },
    {
      id: "target",
      header: "対象",
      cell: (r) =>
        r.href && r.href !== "/settings" ? (
          <Link href={r.href} className="num font-medium whitespace-nowrap text-primary hover:underline">
            {r.log.entityLabel}
          </Link>
        ) : (
          <span className="num font-medium whitespace-nowrap">{r.log.entityLabel}</span>
        ),
      sortValue: (r) => r.log.entityLabel,
      className: "max-w-56",
    },
    { id: "action", header: "操作", cell: (r) => <span className="whitespace-nowrap">{r.log.action}</span>, sortValue: (r) => r.log.action, className: "w-28" },
    {
      id: "summary",
      header: "内容",
      cell: (r) => (
        <div className="min-w-48 text-[13px]">
          <p>{r.log.summary}</p>
          {r.log.changes.length > 0 && (
            <ul className="mt-0.5 space-y-0.5 text-xs text-muted-foreground">
              {r.log.changes.slice(0, CHANGE_PREVIEW).map((c, i) => (
                <li key={i} className="break-all">
                  {changeText(c)}
                </li>
              ))}
              {r.log.changes.length > CHANGE_PREVIEW && <li>ほか {r.log.changes.length - CHANGE_PREVIEW}項目</li>}
            </ul>
          )}
        </div>
      ),
      csv: (r) => r.log.summary,
    },
  ];

  return (
    <DataTable
      data={data}
      columns={columns}
      getRowId={(r) => r.log.id}
      searchText={(r) => `${r.log.entityLabel} ${r.log.action} ${r.log.summary} ${r.userName} ${r.typeLabel} ${r.log.changes.map((c) => `${c.label} ${c.before} ${c.after}`).join(" ")}`}
      searchPlaceholder="伝票番号・名称・操作・内容・操作者"
      filters={
        <>
          <FilterSelect label="期間" value={values.period} onChange={(v) => set("period", v)} options={PERIOD_OPTIONS} />
          <FilterSelect label="種類" value={values.type} onChange={(v) => set("type", v)} options={typeOptions} />
          <FilterSelect label="操作者" value={values.user} onChange={(v) => set("user", v)} options={userOptions} />
        </>
      }
      filtered={filtered}
      onClearFilters={clear}
      initialSort={{ id: "at", desc: true }}
      pageSize={50}
      empty={{ title: "操作ログはありません", description: "登録・更新・取消などの操作をすると、ここに記録されます。" }}
      csv={{
        fileName: "操作ログ",
        extra: [{ header: "変更内容", value: (r) => r.log.changes.map(changeText).join(" / ") }],
      }}
    />
  );
}
