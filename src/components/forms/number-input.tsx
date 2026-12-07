"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";

/**
 * 数値の入力欄。
 * - 全角数字・カンマ付きでも入力でき、入力中は書いたまま、欄を離れると3桁区切りで表示する。
 * - 未入力は null、数値として読めない文字は NaN を onChange に渡す（メッセージは入力チェックで出す）。
 */
export interface NumberInputProps extends Omit<React.ComponentProps<"input">, "value" | "onChange" | "type" | "prefix"> {
  value: number | null | undefined;
  onChange: (value: number | null) => void;
  /** 表示する小数の桁数の上限 */
  maxDecimals?: number;
  /** 欄の右に出す単位（円・分・kg など） */
  suffix?: React.ReactNode;
  prefix?: React.ReactNode;
}

export function parseNumberText(text: string): number | null {
  const s = text.normalize("NFKC").replace(/[,\s]/g, "").replace(/[ー－−]/g, "-");
  if (s === "") return null;
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(s)) return Number.NaN;
  return Number(s);
}

function formatNumberText(value: number | null | undefined, maxDecimals: number): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "";
  return value.toLocaleString("ja-JP", { maximumFractionDigits: maxDecimals });
}

export function NumberInput({ value, onChange, maxDecimals = 4, suffix, prefix, className, onBlur, onFocus, ...props }: NumberInputProps) {
  const [editing, setEditing] = useState<string | null>(null);
  const display = editing ?? formatNumberText(value, maxDecimals);

  return (
    <div
      className={cn(
        "flex h-8 w-full min-w-0 items-center rounded-lg border border-input bg-transparent transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 has-[input[aria-invalid=true]]:border-destructive has-[input[aria-invalid=true]]:ring-3 has-[input[aria-invalid=true]]:ring-destructive/20 has-[input:disabled]:cursor-not-allowed has-[input:disabled]:bg-input/50 has-[input:disabled]:opacity-50 dark:bg-input/30",
        className,
      )}
    >
      {prefix && <span className="pl-2.5 text-sm text-muted-foreground">{prefix}</span>}
      <input
        {...props}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        value={display}
        onFocus={(e) => {
          setEditing(value === null || value === undefined || Number.isNaN(value) ? (editing ?? "") : String(value));
          onFocus?.(e);
        }}
        onChange={(e) => {
          setEditing(e.target.value);
          onChange(parseNumberText(e.target.value));
        }}
        onBlur={(e) => {
          const parsed = parseNumberText(e.target.value);
          // 読めない文字は、直せるようにそのまま残す
          setEditing(parsed !== null && Number.isNaN(parsed) ? e.target.value : null);
          onBlur?.(e);
        }}
        className="num h-full w-full min-w-0 bg-transparent px-2.5 text-right text-sm outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed"
      />
      {suffix && <span className="shrink-0 pr-2.5 text-sm whitespace-nowrap text-muted-foreground">{suffix}</span>}
    </div>
  );
}
