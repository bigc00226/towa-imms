"use client";

import { useMemo, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { ChevronLeft, ChevronRight, Plus, Trash2 } from "lucide-react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { useConfirm } from "@/components/common/confirm-dialog";
import { DataTable, type DataTableColumn } from "@/components/common/data-table";
import { Stat, StatGrid } from "@/components/common/stat";
import { DateField } from "@/components/forms/form-fields";
import { applyRunResult, countErrors, notifyInvalid } from "@/components/forms/form-layout";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { countBusinessDays, defaultCompanyHolidays, getHolidays } from "@/lib/dates";
import { formatDate, formatDateShort } from "@/lib/formatting";
import { dateText } from "@/lib/validation/common";
import { addCompanyHolidays, holidayConflict, removeCompanyHoliday } from "@/services/settings";
import { useDb, useRun, useToday } from "@/stores/db-store";
import type { ISODate } from "@/types/common";

const addSchema = z.object({ date: dateText("日付") });
type AddInput = z.input<typeof addSchema>;

interface HolidayRow {
  date: ISODate;
  /** 土日・祝日と重なるとき、その理由（会社休日でなくても休み） */
  overlap: string | null;
}

/** 会社休日（土日・祝日のほかの休み）。営業日の計算（納期・生産日程・勤怠の出勤日）に使う */
export function HolidaySettings() {
  const run = useRun();
  const confirm = useConfirm();
  const today = useToday();
  const thisYear = Number(today.slice(0, 4));
  const holidays = useDb((db) => db.settings.companyHolidays);
  const [year, setYear] = useState(thisYear);

  const years = useMemo(() => {
    const set = new Set<number>([thisYear - 1, thisYear, thisYear + 1]);
    for (const d of holidays) set.add(Number(d.slice(0, 4)));
    return [...set].sort((a, b) => a - b);
  }, [holidays, thisYear]);

  const rows = useMemo<HolidayRow[]>(
    () => holidays.filter((d) => d.startsWith(`${year}-`)).map((date) => ({ date, overlap: holidayConflict(date) })),
    [holidays, year],
  );
  const businessDays = useMemo(() => countBusinessDays(`${year}-01-01`, `${year}-12-31`, new Set(holidays)), [holidays, year]);
  const nationalHolidays = useMemo(() => getHolidays(year).size, [year]);
  const ownDays = rows.filter((r) => !r.overlap).length;

  const form = useForm<AddInput>({ resolver: zodResolver(addSchema), defaultValues: { date: "" }, mode: "onSubmit" });
  const add = form.handleSubmit(
    ({ date }) => {
      const result = run(addCompanyHolidays, { dates: [date] });
      if (!applyRunResult(form, result)) return;
      toast.success(`${formatDateShort(date)} を会社休日に追加しました`);
      form.reset({ date: "" });
      const y = Number(date.slice(0, 4));
      if (y !== year) setYear(y);
    },
    (errors) => notifyInvalid(countErrors(errors)),
  );

  const addStandard = () => {
    const result = run(addCompanyHolidays, { dates: defaultCompanyHolidays([year]), skipConflicts: true, reason: "年末年始・夏季休暇" });
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    if (result.value === 0) toast.info(`${year}年の年末年始・夏季休暇は、すべて登録済みか土日・祝日です`);
    else toast.success(`${year}年の年末年始・夏季休暇を ${result.value}日 追加しました`);
  };

  const remove = async (row: HolidayRow) => {
    const ok = await confirm({
      title: `${formatDateShort(row.date)} を会社休日から外しますか？`,
      description: row.overlap ? `${row.overlap}。外しても休みのままです。` : "この日は営業日になり、納期・生産日程・勤怠の出勤日の計算に入ります。",
      confirmLabel: "外す",
      destructive: true,
    });
    if (!ok) return;
    const result = run(removeCompanyHoliday, { date: row.date });
    if (result.ok) toast.success(`${formatDateShort(row.date)} を会社休日から外しました`);
    else toast.error(result.error);
  };

  const columns: DataTableColumn<HolidayRow>[] = [
    { id: "date", header: "日付", cell: (r) => <span className="num font-medium">{formatDateShort(r.date)}</span>, sortValue: (r) => r.date, csv: (r) => formatDate(r.date), className: "w-36" },
    {
      id: "kind",
      header: "区分",
      cell: (r) => (r.overlap ? <span className="text-muted-foreground">{r.overlap.replace(/のため、もともと休みです$/, "")}（もともと休み）</span> : "会社休日"),
      sortValue: (r) => (r.overlap ? 1 : 0),
      csv: (r) => (r.overlap ? `${r.overlap.replace(/のため、もともと休みです$/, "")}（もともと休み）` : "会社休日"),
    },
    {
      id: "actions",
      header: "操作",
      align: "right",
      csv: false,
      className: "w-24",
      cell: (r) => (
        <Button type="button" size="xs" variant="ghost" className="text-destructive hover:text-destructive" onClick={() => void remove(r)} aria-label={`${formatDateShort(r.date)} を会社休日から外す`}>
          <Trash2 aria-hidden />
          外す
        </Button>
      ),
    },
  ];

  const yearIndex = years.indexOf(year);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="icon-sm" onClick={() => setYear(years[yearIndex - 1]!)} disabled={yearIndex <= 0} aria-label="前の年へ">
          <ChevronLeft aria-hidden />
        </Button>
        <Select value={String(year)} onValueChange={(v) => setYear(Number(v))}>
          <SelectTrigger size="sm" className="h-8 w-28 bg-card" aria-label="表示する年">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {years.map((y) => (
              <SelectItem key={y} value={String(y)}>
                {y}年
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button type="button" variant="outline" size="icon-sm" onClick={() => setYear(years[yearIndex + 1]!)} disabled={yearIndex >= years.length - 1} aria-label="次の年へ">
          <ChevronRight aria-hidden />
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => setYear(thisYear)} disabled={year === thisYear}>
          今年
        </Button>
      </div>

      <StatGrid>
        <Stat label={`${year}年の営業日`} value={`${businessDays}日`} note="土日・祝日・会社休日を除く" />
        <Stat label="会社休日" value={`${ownDays}日`} note={rows.length > ownDays ? `平日の休み（土日・祝日と重なる${rows.length - ownDays}日を除く）` : "平日の休み"} />
        <Stat label="祝日" value={`${nationalHolidays}日`} note="振替休日・国民の休日を含む（自動で計算）" />
      </StatGrid>

      <section className="rounded-lg border bg-card" aria-label="会社休日の追加">
        <header className="border-b px-4 py-2.5">
          <h2 className="text-sm font-semibold">会社休日を追加</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">土日と祝日は自動で休みになります。それ以外の休み（年末年始・夏季休暇・創立記念日など）を登録してください。</p>
        </header>
        <form onSubmit={add} noValidate className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start">
          <DateField control={form.control} name="date" label="日付" required className="sm:w-56" />
          <div className="flex flex-wrap gap-2 sm:pt-6">
            <Button type="submit">
              <Plus aria-hidden />
              追加
            </Button>
            <Button type="button" variant="outline" onClick={addStandard}>
              {year}年の年末年始・夏季休暇を追加
            </Button>
          </div>
        </form>
      </section>

      <DataTable
        data={rows}
        columns={columns}
        getRowId={(r) => r.date}
        initialSort={{ id: "date" }}
        pageSize={50}
        unit="日"
        empty={{ title: `${year}年の会社休日はありません`, description: "上の「会社休日を追加」から登録してください。" }}
        csv={{ fileName: `会社休日_${year}年` }}
      />
    </div>
  );
}
