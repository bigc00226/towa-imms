"use client";

import { useDeferredValue, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  createPaginatedRowModel,
  createSortedRowModel,
  rowPaginationFeature,
  rowSortingFeature,
  tableFeatures,
  useTable,
  type ColumnDef,
  type RowData,
  type SortingState,
} from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Download, Search, SearchX, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { csvFileName, downloadText, toCsv, type CsvValue } from "@/lib/csv";
import { formatNumber } from "@/lib/formatting";
import { cn } from "@/lib/utils";
import { useToday } from "@/stores/db-store";
import { EmptyState } from "./empty-state";

/**
 * 一覧表の共通部品。
 * 検索・並べ替え・ページ送り・行クリックでの詳細表示・データなしの表示をまとめて受け持つ。
 * 絞り込み（ステータスなど）は画面ごとに data を絞ってから渡し、操作部品は filters に置く。
 */

export interface DataTableColumn<T> {
  id: string;
  header: string;
  cell: (row: T) => React.ReactNode;
  /** 並べ替えに使う値。指定した列だけ並べ替えできる */
  sortValue?: (row: T) => string | number | null | undefined;
  align?: "left" | "right" | "center";
  /** 狭い画面では隠す列 */
  hideBelow?: "sm" | "md" | "lg" | "xl";
  className?: string;
  headerClassName?: string;
  /** CSV に出す値。省略すると並べ替えの値を使い、false なら CSV に出さない */
  csv?: ((row: T) => CsvValue) | false;
  /** CSV の見出し（省略すると header） */
  csvHeader?: string;
}

export interface DataTableProps<T> {
  data: readonly T[];
  columns: DataTableColumn<T>[];
  getRowId: (row: T) => string;
  /** 検索の対象にする文字列（指定すると検索欄を出す） */
  searchText?: (row: T) => string;
  searchPlaceholder?: string;
  /** 検索欄の横に置く絞り込み */
  filters?: React.ReactNode;
  /** 絞り込みが掛かっているか（「条件をクリア」の表示に使う） */
  filtered?: boolean;
  onClearFilters?: () => void;
  /** 表の右上に置く操作（CSV出力など） */
  actions?: React.ReactNode;
  initialSort?: { id: string; desc?: boolean };
  pageSize?: number;
  /** 行を押したときの移動先 */
  rowHref?: (row: T) => string | null;
  /** 行を押したときの処理（画面を移らずに詳細を開くときなど。rowHref より優先） */
  onRowClick?: (row: T) => void;
  /** 選択中の行（強調して表示する） */
  selectedRowId?: string | null;
  rowClassName?: (row: T) => string | undefined;
  /** 元のデータが0件のときの表示 */
  empty?: { title: string; description?: React.ReactNode; action?: React.ReactNode };
  /** 表の下に置く合計など */
  footer?: React.ReactNode;
  /** 件数表示の単位（件・名・品目など） */
  unit?: string;
  dense?: boolean;
  /** CSV 出力（検索・絞り込み・並べ替えの結果を、ページに関係なくすべて出す） */
  csv?: { fileName: string; extra?: { header: string; value: (row: T) => CsvValue }[] };
}

const features = tableFeatures({
  rowSortingFeature,
  rowPaginationFeature,
  sortedRowModel: createSortedRowModel(),
  paginatedRowModel: createPaginatedRowModel(),
});
type Features = typeof features;

const HIDE: Record<NonNullable<DataTableColumn<unknown>["hideBelow"]>, string> = {
  // 印刷では、隠した列もすべて出す
  sm: "hidden sm:table-cell print:table-cell",
  md: "hidden md:table-cell print:table-cell",
  lg: "hidden lg:table-cell print:table-cell",
  xl: "hidden xl:table-cell print:table-cell",
};
const ALIGN = { left: "text-left", right: "text-right", center: "text-center" } as const;
const INTERACTIVE = "a,button,input,select,textarea,label,[role=menuitem],[role=menu],[role=dialog],[role=alertdialog]";
const collator = new Intl.Collator("ja", { numeric: true, sensitivity: "base" });

function compareValues(a: unknown, b: unknown): number {
  const emptyA = a === null || a === undefined || a === "";
  const emptyB = b === null || b === undefined || b === "";
  if (emptyA || emptyB) return emptyA === emptyB ? 0 : emptyA ? 1 : -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return collator.compare(String(a), String(b));
}

/** 全角・半角、大文字・小文字の違いを無視して検索する */
export function normalizeSearch(value: string): string {
  return value.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

export function DataTable<T extends RowData>({
  data,
  columns,
  getRowId,
  searchText,
  searchPlaceholder = "キーワードで検索",
  filters,
  filtered = false,
  onClearFilters,
  actions,
  initialSort,
  pageSize = 20,
  rowHref,
  onRowClick,
  selectedRowId,
  rowClassName,
  empty,
  footer,
  unit = "件",
  dense = false,
  csv,
}: DataTableProps<T>) {
  const router = useRouter();
  const today = useToday();
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [sorting, setSorting] = useState<SortingState>(initialSort ? [{ id: initialSort.id, desc: initialSort.desc ?? false }] : []);
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize });

  const rows = useMemo(() => {
    const words = normalizeSearch(deferredQuery).split(" ").filter(Boolean);
    if (!searchText || words.length === 0) return data as T[];
    return data.filter((row) => {
      const text = normalizeSearch(searchText(row));
      return words.every((w) => text.includes(w));
    });
  }, [data, deferredQuery, searchText]);

  const tableColumns = useMemo<ColumnDef<Features, T>[]>(
    () =>
      columns.map((c) => ({
        id: c.id,
        accessorFn: (row: T) => (c.sortValue ? c.sortValue(row) : null),
        header: c.header,
        enableSorting: Boolean(c.sortValue),
        sortFn: (a, b, columnId) => compareValues(a.getValue(columnId), b.getValue(columnId)),
        sortUndefined: "last",
      })),
    [columns],
  );

  // 検索や絞り込みで件数が変わったら1ページ目に戻る
  const [lastRows, setLastRows] = useState(rows);
  if (lastRows !== rows) {
    setLastRows(rows);
    if (pagination.pageIndex !== 0) setPagination((p) => ({ ...p, pageIndex: 0 }));
  }

  const table = useTable({
    features,
    columns: tableColumns,
    data: rows,
    getRowId: (row) => getRowId(row),
    state: { sorting, pagination },
    onSortingChange: setSorting,
    onPaginationChange: setPagination,
    autoResetPageIndex: false,
  });

  const columnById = new Map(columns.map((c) => [c.id, c]));
  const pageRows = table.getRowModel().rows;
  const total = rows.length;
  const pageCount = Math.max(1, Math.ceil(total / pagination.pageSize));
  const from = total === 0 ? 0 : pagination.pageIndex * pagination.pageSize + 1;
  const to = Math.min(total, (pagination.pageIndex + 1) * pagination.pageSize);
  const hasConditions = query.trim() !== "" || filtered;

  const clearAll = () => {
    setQuery("");
    onClearFilters?.();
  };

  const exportCsv = () => {
    if (!csv) return;
    const target = table.getPrePaginatedRowModel().rows.map((r) => r.original);
    const cols = columns.filter((c) => c.csv !== false && (c.csv || c.sortValue));
    const headers = [...cols.map((c) => c.csvHeader ?? c.header), ...(csv.extra ?? []).map((e) => e.header)];
    const rowsOut = target.map((row) => [
      ...cols.map((c) => (c.csv ? c.csv(row) : (c.sortValue?.(row) ?? ""))),
      ...(csv.extra ?? []).map((e) => e.value(row)),
    ]);
    downloadText(csvFileName(csv.fileName, today), toCsv(headers, rowsOut));
    toast.success(`${formatNumber(target.length)}${unit}を CSV に出力しました`);
  };

  const open = (row: T) => {
    if (onRowClick) return onRowClick(row);
    const href = rowHref?.(row);
    if (href) router.push(href);
  };

  return (
    <div className="space-y-3">
      {(searchText || filters || actions || csv) && (
        <div className="no-print flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            {searchText && (
              <div className="relative w-full sm:w-64">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={searchPlaceholder}
                  aria-label={searchPlaceholder}
                  className="h-8 bg-card pr-8 pl-8 text-sm"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery("")}
                    className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                    aria-label="検索語を消す"
                  >
                    <X className="size-3.5" />
                  </button>
                )}
              </div>
            )}
            {filters}
            {hasConditions && (
              <Button variant="ghost" size="sm" className="h-8 text-muted-foreground" onClick={clearAll}>
                <X className="size-3.5" />
                条件をクリア
              </Button>
            )}
          </div>
          {(actions || csv) && (
            <div className="flex flex-wrap items-center gap-2">
              {actions}
              {csv && (
                <Button variant="outline" size="sm" className="h-8" onClick={exportCsv} disabled={total === 0}>
                  <Download className="size-3.5" />
                  CSV出力
                </Button>
              )}
            </div>
          )}
        </div>
      )}

      <div className="overflow-hidden rounded-lg border bg-card">
        <div className="relative w-full overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/60">
              {table.getHeaderGroups().map((group) => (
                <tr key={group.id} className="border-b">
                  {group.headers.map((header) => {
                    const col = columnById.get(header.column.id)!;
                    const sorted = header.column.getIsSorted();
                    const align = ALIGN[col.align ?? "left"];
                    return (
                      <th
                        key={header.id}
                        scope="col"
                        aria-sort={sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : undefined}
                        className={cn(
                          "h-9 px-3 text-xs font-medium whitespace-nowrap text-muted-foreground",
                          align,
                          col.hideBelow && HIDE[col.hideBelow],
                          col.headerClassName,
                        )}
                      >
                        {header.column.getCanSort() ? (
                          <button
                            type="button"
                            onClick={header.column.getToggleSortingHandler()}
                            className={cn(
                              "inline-flex items-center gap-1 rounded hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                              col.align === "right" && "flex-row-reverse",
                              sorted && "text-foreground",
                            )}
                            title="並べ替え"
                          >
                            {col.header}
                            {sorted === "asc" ? (
                              <ArrowUp className="size-3 print:hidden" aria-hidden />
                            ) : sorted === "desc" ? (
                              <ArrowDown className="size-3 print:hidden" aria-hidden />
                            ) : (
                              <ArrowUpDown className="size-3 opacity-40 print:hidden" aria-hidden />
                            )}
                          </button>
                        ) : (
                          col.header
                        )}
                      </th>
                    );
                  })}
                </tr>
              ))}
            </thead>
            <tbody>
              {pageRows.map((row) => {
                const href = onRowClick ? "#" : rowHref?.(row.original);
                const selected = selectedRowId != null && row.id === selectedRowId;
                return (
                  <tr
                    key={row.id}
                    onClick={
                      href
                        ? (e) => {
                            // 行の中のボタン・リンク・メニュー（ポータルに出るものも含む）を押したときは、行を開かない
                            if ((e.target as HTMLElement).closest(INTERACTIVE)) return;
                            open(row.original);
                          }
                        : undefined
                    }
                    onKeyDown={
                      href
                        ? (e) => {
                            if (e.key === "Enter" && e.target === e.currentTarget) open(row.original);
                          }
                        : undefined
                    }
                    tabIndex={href ? 0 : undefined}
                    aria-selected={selectedRowId !== undefined ? selected : undefined}
                    className={cn(
                      "border-b last:border-0",
                      selected && "bg-accent",
                      href && "cursor-pointer hover:bg-accent/60 focus-visible:bg-accent/60 focus-visible:outline-none",
                      rowClassName?.(row.original),
                    )}
                  >
                    {columns.map((col) => (
                      <td
                        key={col.id}
                        className={cn(
                          "px-3 align-middle",
                          dense ? "py-1.5" : "py-2",
                          ALIGN[col.align ?? "left"],
                          col.align === "right" && "num whitespace-nowrap",
                          col.hideBelow && HIDE[col.hideBelow],
                          col.className,
                        )}
                      >
                        {col.cell(row.original)}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {total === 0 &&
          (data.length === 0 ? (
            <EmptyState title={empty?.title ?? "データがありません"} description={empty?.description} action={empty?.action} />
          ) : (
            <EmptyState
              icon={SearchX}
              title="条件に合うデータがありません"
              description="検索語や絞り込みの条件を変えてください"
              action={
                <Button variant="outline" size="sm" onClick={clearAll}>
                  条件をクリア
                </Button>
              }
            />
          ))}
        {footer && total > 0 && <div className="border-t bg-muted/40 px-3 py-2 text-sm">{footer}</div>}
      </div>

      {total > 0 && (
        <div className="no-print flex flex-col gap-2 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
          <p className="num">
            {formatNumber(total)}
            {unit}中 {formatNumber(from)}〜{formatNumber(to)}
            {unit}を表示
            {total !== data.length && <span>（全{formatNumber(data.length)}{unit}）</span>}
          </p>
          <div className="flex items-center gap-2">
            <Select value={String(pagination.pageSize)} onValueChange={(v) => setPagination({ pageIndex: 0, pageSize: Number(v) })}>
              <SelectTrigger size="sm" className="h-7 w-auto min-w-[92px] gap-1.5 bg-card text-xs" aria-label="1ページの表示件数">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {[...new Set([pageSize, 20, 50, 100])].sort((a, b) => a - b).map((n) => (
                  <SelectItem key={n} value={String(n)}>
                    {n}
                    {unit}ずつ
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <div className="flex items-center gap-1">
              <Button variant="outline" size="icon" className="size-7" onClick={() => table.setPageIndex(0)} disabled={pagination.pageIndex === 0} aria-label="最初のページ">
                <ChevronsLeft className="size-3.5" />
              </Button>
              <Button variant="outline" size="icon" className="size-7" onClick={() => table.previousPage()} disabled={pagination.pageIndex === 0} aria-label="前のページ">
                <ChevronLeft className="size-3.5" />
              </Button>
              <span className="num min-w-16 text-center">
                {pagination.pageIndex + 1} / {pageCount}
              </span>
              <Button variant="outline" size="icon" className="size-7" onClick={() => table.nextPage()} disabled={pagination.pageIndex >= pageCount - 1} aria-label="次のページ">
                <ChevronRight className="size-3.5" />
              </Button>
              <Button variant="outline" size="icon" className="size-7" onClick={() => table.setPageIndex(pageCount - 1)} disabled={pagination.pageIndex >= pageCount - 1} aria-label="最後のページ">
                <ChevronsRight className="size-3.5" />
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
