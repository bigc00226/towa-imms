"use client";

import { Bar, BarChart, CartesianGrid, Rectangle, Tooltip, XAxis, YAxis, type TooltipContentProps } from "recharts";
import { ChartContainer, type ChartConfig } from "@/components/ui/chart";
import { formatNumber, formatYen } from "@/lib/formatting";
import type { DepartmentHours, MonthPoint } from "@/selectors/dashboard";

/**
 * ダッシュボードのグラフ。
 * 色は検証済みの配色（1系列は青、2系列は青と橙）を使い、文字は色を付けずに文字色で書く。
 * 棒は細く（最大24px）、データ側の角だけ丸め、目盛り線は実線の細線にする。
 */
export const VIZ = {
  series1: "#257de0",
  series2: "#f47230",
  /** 今月（途中）の棒。同じ色を薄くして、まだ確定していないことを示す */
  partialOpacity: 0.45,
  grid: "#e7e7e7",
  axis: "#c2c2c2",
  surface: "#ffffff",
} as const;

/** 金額の目盛り（例：500万、1,000万、1.2億） */
export function yenAxisTick(value: number): string {
  if (value === 0) return "0";
  if (Math.abs(value) >= 100_000_000) return `${formatNumber(value / 100_000_000, 1)}億`;
  if (Math.abs(value) >= 10_000) return `${formatNumber(Math.round(value / 10_000))}万`;
  return formatNumber(value);
}

/** 0 から始まる切りのよい目盛り（1・2・2.5・5 × 10ⁿ 刻みで4〜5本） */
export function niceTicks(max: number, target = 4): number[] {
  if (max <= 0) return [0, 1];
  const raw = max / target;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= raw) ?? 10 * power;
  const ticks: number[] = [];
  for (let v = 0; v < max + step; v += step) ticks.push(Math.round(v * 1e6) / 1e6);
  return ticks;
}

function TooltipBox({ title, children }: { title: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="min-w-36 rounded-md border bg-popover px-2.5 py-2 text-xs shadow-md">
      <p className="mb-1 font-medium text-foreground">{title}</p>
      <div className="space-y-0.5 text-muted-foreground">{children}</div>
    </div>
  );
}

function Swatch({ color, opacity = 1 }: { color: string; opacity?: number }) {
  return <span className="inline-block size-2.5 shrink-0 rounded-[3px]" style={{ background: color, opacity }} aria-hidden />;
}

/** 月別の金額（売上・受注）の棒グラフ。件数はツールチップと表で示す */
export function MonthlyAmountChart({ data, amountLabel, countLabel }: { data: MonthPoint[]; amountLabel: string; countLabel: string }) {
  const config: ChartConfig = { amount: { label: amountLabel, color: VIZ.series1 } };
  const ticks = niceTicks(Math.max(...data.map((d) => d.amount)));
  return (
    <ChartContainer config={config} className="aspect-auto h-[220px] w-full">
      <BarChart data={data} margin={{ top: 8, right: 4, bottom: 0, left: 0 }} barCategoryGap="28%" accessibilityLayer>
        <CartesianGrid vertical={false} stroke={VIZ.grid} />
        <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: VIZ.axis }} tickMargin={6} interval={0} fontSize={10} tickFormatter={(v: string) => v.replace(/^\d{4}年/, "")} />
        <YAxis tickLine={false} axisLine={false} width={56} fontSize={11} tickFormatter={yenAxisTick} ticks={ticks} domain={[0, ticks[ticks.length - 1]!]} />
        <Tooltip
          cursor={{ fill: "rgba(37,125,224,0.06)" }}
          content={(props: TooltipContentProps) => {
            const p = props.active ? (props.payload?.[0]?.payload as MonthPoint | undefined) : undefined;
            if (!p) return null;
            return (
              <TooltipBox title={`${p.month.replace("-", "年")}月${p.current ? "（今日まで）" : ""}`}>
                <p className="flex items-center gap-1.5">
                  <Swatch color={VIZ.series1} opacity={p.current ? VIZ.partialOpacity : 1} />
                  {amountLabel}
                  <span className="num ml-auto font-medium text-foreground">{formatYen(p.amount)}</span>
                </p>
                <p className="flex items-center gap-1.5 pl-4">
                  {countLabel}
                  <span className="num ml-auto text-foreground">{formatNumber(p.count)}件</span>
                </p>
              </TooltipBox>
            );
          }}
        />
        <Bar
          dataKey="amount"
          fill={VIZ.series1}
          maxBarSize={24}
          radius={[4, 4, 0, 0]}
          isAnimationActive={false}
          shape={(props) => {
            const point = (props as { payload?: MonthPoint }).payload;
            return <Rectangle {...props} fillOpacity={point?.current ? VIZ.partialOpacity : 1} />;
          }}
        />
      </BarChart>
    </ChartContainer>
  );
}

/** 部署別の作業工数（月ごとの積み上げ棒）。系列は部署で、色は部署の並び順で固定する */
export function DepartmentHoursChart({ departments, months }: { departments: { id: string; name: string }[]; months: DepartmentHours[] }) {
  const colors = [VIZ.series1, VIZ.series2];
  const config: ChartConfig = Object.fromEntries(departments.map((d, i) => [d.id, { label: d.name, color: colors[i % colors.length] }]));
  const data = months.map((m) => ({ label: m.label, month: m.month, current: m.current, ...m.hours }));
  const ticks = niceTicks(Math.max(...months.map((m) => Object.values(m.hours).reduce((a, b) => a + b, 0))));
  return (
    <ChartContainer config={config} className="aspect-auto h-[200px] w-full">
      <BarChart data={data} margin={{ top: 8, right: 4, bottom: 0, left: 0 }} barCategoryGap="30%" accessibilityLayer>
        <CartesianGrid vertical={false} stroke={VIZ.grid} />
        <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: VIZ.axis }} tickMargin={6} fontSize={11} />
        <YAxis tickLine={false} axisLine={false} width={44} fontSize={11} tickFormatter={(v: number) => formatNumber(v)} ticks={ticks} domain={[0, ticks[ticks.length - 1]!]} />
        <Tooltip
          cursor={{ fill: "rgba(37,125,224,0.06)" }}
          content={(props: TooltipContentProps) => {
            const row = props.active ? (props.payload?.[0]?.payload as (typeof data)[number] | undefined) : undefined;
            if (!row) return null;
            const total = departments.reduce((s, d) => s + Number((row as Record<string, unknown>)[d.id] ?? 0), 0);
            return (
              <TooltipBox title={`${row.month.replace("-", "年")}月${row.current ? "（今日まで）" : ""}`}>
                {departments.map((d, i) => (
                  <p key={d.id} className="flex items-center gap-1.5">
                    <Swatch color={colors[i % colors.length]!} />
                    {d.name}
                    <span className="num ml-auto pl-3 text-foreground">{formatNumber(Number((row as Record<string, unknown>)[d.id] ?? 0), 1)}時間</span>
                  </p>
                ))}
                <p className="flex items-center gap-1.5 border-t pt-0.5 pl-4">
                  合計<span className="num ml-auto font-medium text-foreground">{formatNumber(total, 1)}時間</span>
                </p>
              </TooltipBox>
            );
          }}
        />
        {departments.map((d, i) => (
          <Bar
            key={d.id}
            dataKey={d.id}
            stackId="hours"
            fill={colors[i % colors.length]}
            maxBarSize={24}
            // 積み上げの境目は面の色の2px の隙間で分ける。いちばん上の系列だけ角を丸める
            stroke={VIZ.surface}
            strokeWidth={2}
            radius={i === departments.length - 1 ? [4, 4, 0, 0] : 0}
            isAnimationActive={false}
          />
        ))}
      </BarChart>
    </ChartContainer>
  );
}

/** 凡例（色の見本と名前）。名前は文字色で書く */
export function ChartLegend({ items }: { items: { label: string; color: string }[] }) {
  return (
    <ul className="mb-1 flex flex-wrap gap-x-4 gap-y-1 px-1 text-xs text-muted-foreground">
      {items.map((it) => (
        <li key={it.label} className="flex items-center gap-1.5">
          <Swatch color={it.color} />
          {it.label}
        </li>
      ))}
    </ul>
  );
}
