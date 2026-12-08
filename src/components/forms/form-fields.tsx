"use client";

import { useId } from "react";
import { Controller, type Control, type ControllerFieldState, type ControllerRenderProps, type FieldValues, type Path } from "react-hook-form";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { Combobox, type ComboboxOption } from "./combobox";
import { NumberInput } from "./number-input";

/**
 * React Hook Form と組み合わせる入力欄。
 * どの欄も「項目名（必須の印）・入力欄・補足・エラー」を同じ並びで出し、
 * エラーは入力欄の aria-invalid / aria-describedby で読み上げにも伝える。
 */

// フォームの入力値と、チェック後の値の型が異なる（数値の null など）ため、ここでは型を問わない
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type FormControl<T extends FieldValues> = Control<T, any, any>;

export interface FieldBaseProps<T extends FieldValues> {
  control: FormControl<T>;
  name: Path<T>;
  label: string;
  required?: boolean;
  description?: React.ReactNode;
  className?: string;
  disabled?: boolean;
  /** 表の中などで項目名を画面に出さない（読み上げには残す） */
  hideLabel?: boolean;
}

interface FieldA11y {
  id: string;
  invalid: boolean;
  describedBy: string | undefined;
}

export function FormField<T extends FieldValues>({
  control,
  name,
  label,
  required,
  description,
  className,
  horizontal = false,
  hideLabel = false,
  children,
}: Omit<FieldBaseProps<T>, "disabled"> & {
  horizontal?: boolean;
  children: (field: ControllerRenderProps<T, Path<T>>, a11y: FieldA11y, state: ControllerFieldState) => React.ReactNode;
}) {
  const id = useId();
  const descId = `${id}-desc`;
  const errId = `${id}-err`;
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => {
        const describedBy = [fieldState.error ? errId : null, description ? descId : null].filter(Boolean).join(" ") || undefined;
        return (
          <Field data-invalid={fieldState.invalid || undefined} orientation={horizontal ? "horizontal" : "vertical"} className={cn("gap-1.5", hideLabel && "relative", className)}>
            {hideLabel ? (
              // 見出しを画面に出さない欄（明細の表の中など）。Field は直下の .sr-only の幅を auto に戻すため、
              // 欄（relative）を基準に置き、表の横スクロールの枠の外へはみ出さないようにする
              <label htmlFor={id} className="sr-only">
                {label}
              </label>
            ) : (
              <FieldLabel htmlFor={id} className="text-[13px] font-medium">
                {label}
                {required && (
                  <span className="text-xs font-normal text-destructive" aria-hidden>
                    必須
                  </span>
                )}
              </FieldLabel>
            )}
            {children(field, { id, invalid: fieldState.invalid, describedBy }, fieldState)}
            {description && (
              <FieldDescription id={descId} className="text-xs">
                {description}
              </FieldDescription>
            )}
            <FieldError id={errId} className="text-xs" errors={[fieldState.error]} />
          </Field>
        );
      }}
    />
  );
}

export function TextField<T extends FieldValues>({
  placeholder,
  type = "text",
  autoComplete = "off",
  inputMode,
  maxLength,
  inputClassName,
  list,
  ...props
}: FieldBaseProps<T> & {
  /** 入力候補（datalist の id） */
  list?: string;
  placeholder?: string;
  type?: "text" | "email" | "tel" | "url";
  autoComplete?: string;
  inputMode?: React.HTMLAttributes<HTMLInputElement>["inputMode"];
  maxLength?: number;
  inputClassName?: string;
}) {
  return (
    <FormField {...props}>
      {(field, a) => (
        <Input
          {...field}
          value={(field.value as string | null | undefined) ?? ""}
          id={a.id}
          type={type}
          placeholder={placeholder}
          autoComplete={autoComplete}
          inputMode={inputMode}
          maxLength={maxLength}
          list={list}
          disabled={props.disabled}
          aria-invalid={a.invalid || undefined}
          aria-describedby={a.describedBy}
          aria-required={props.required || undefined}
          className={inputClassName}
        />
      )}
    </FormField>
  );
}

export function TextareaField<T extends FieldValues>({ placeholder, rows = 3, ...props }: FieldBaseProps<T> & { placeholder?: string; rows?: number }) {
  return (
    <FormField {...props}>
      {(field, a) => (
        <Textarea
          {...field}
          value={(field.value as string | null | undefined) ?? ""}
          id={a.id}
          rows={rows}
          placeholder={placeholder}
          disabled={props.disabled}
          aria-invalid={a.invalid || undefined}
          aria-describedby={a.describedBy}
          className="min-h-0 text-sm"
        />
      )}
    </FormField>
  );
}

export function NumberField<T extends FieldValues>({
  suffix,
  prefix,
  maxDecimals,
  placeholder,
  inputClassName,
  ...props
}: FieldBaseProps<T> & { suffix?: React.ReactNode; prefix?: React.ReactNode; maxDecimals?: number; placeholder?: string; inputClassName?: string }) {
  return (
    <FormField {...props}>
      {(field, a) => (
        <NumberInput
          ref={field.ref}
          name={field.name}
          value={field.value as number | null}
          onChange={field.onChange}
          onBlur={field.onBlur}
          id={a.id}
          suffix={suffix}
          prefix={prefix}
          maxDecimals={maxDecimals}
          placeholder={placeholder}
          disabled={props.disabled}
          aria-invalid={a.invalid || undefined}
          aria-describedby={a.describedBy}
          className={inputClassName}
        />
      )}
    </FormField>
  );
}

export interface SelectOption {
  value: string;
  label: string;
  group?: string;
  disabled?: boolean;
}

const NONE = "__none__";

/** 選択欄（選択肢が少ないもの）。nullable なら「未選択」を選べる */
export function SelectField<T extends FieldValues>({
  options,
  placeholder = "選んでください",
  nullable = false,
  noneLabel = "（指定なし）",
  numeric = false,
  onValueChange,
  ...props
}: FieldBaseProps<T> & {
  options: readonly SelectOption[];
  placeholder?: string;
  nullable?: boolean;
  noneLabel?: string;
  /** 値を数値として扱う */
  numeric?: boolean;
  /** 選んだときに呼ぶ（ほかの欄の連動用） */
  onValueChange?: (value: string | null) => void;
}) {
  const groups = [...new Set(options.map((o) => o.group ?? ""))];
  return (
    <FormField {...props}>
      {(field, a) => {
        const raw = field.value as string | number | null | undefined;
        const value = raw === null || raw === undefined || raw === "" ? (nullable ? NONE : "") : String(raw);
        return (
          <Select
            value={value}
            onValueChange={(v) => {
              field.onChange(v === NONE ? null : numeric ? Number(v) : v);
              onValueChange?.(v === NONE ? null : v);
            }}
            disabled={props.disabled}
            name={field.name}
          >
            <SelectTrigger
              ref={field.ref}
              id={a.id}
              onBlur={field.onBlur}
              aria-invalid={a.invalid || undefined}
              aria-describedby={a.describedBy}
              className="w-full"
            >
              <SelectValue placeholder={placeholder} />
            </SelectTrigger>
            <SelectContent>
              {nullable && <SelectItem value={NONE}>{noneLabel}</SelectItem>}
              {groups.map((g) =>
                g ? (
                  <SelectGroup key={g}>
                    <SelectLabel>{g}</SelectLabel>
                    {options
                      .filter((o) => o.group === g)
                      .map((o) => (
                        <SelectItem key={o.value} value={o.value} disabled={o.disabled}>
                          {o.label}
                        </SelectItem>
                      ))}
                  </SelectGroup>
                ) : (
                  options
                    .filter((o) => !o.group)
                    .map((o) => (
                      <SelectItem key={o.value} value={o.value} disabled={o.disabled}>
                        {o.label}
                      </SelectItem>
                    ))
                ),
              )}
            </SelectContent>
          </Select>
        );
      }}
    </FormField>
  );
}

export function ComboboxField<T extends FieldValues>({
  options,
  placeholder,
  clearable,
  onValueChange,
  ...props
}: FieldBaseProps<T> & {
  options: readonly ComboboxOption[];
  placeholder?: string;
  clearable?: boolean;
  /** 値が変わったあとに呼ぶ（選んだ製品の単価を入れるなど） */
  onValueChange?: (value: string | null, previous: string | null) => void;
}) {
  return (
    <FormField {...props}>
      {(field, a) => (
        <Combobox
          ref={field.ref}
          id={a.id}
          value={field.value as string | null}
          onChange={(value) => {
            const previous = (field.value as string | null | undefined) || null;
            field.onChange(value);
            if (value !== previous) onValueChange?.(value, previous);
          }}
          onBlur={field.onBlur}
          options={options}
          placeholder={placeholder}
          clearable={clearable}
          disabled={props.disabled}
          invalid={a.invalid}
          aria-describedby={a.describedBy}
        />
      )}
    </FormField>
  );
}

export function DateField<T extends FieldValues>(props: FieldBaseProps<T> & { min?: string; max?: string; onValueChange?: (value: string) => void }) {
  const { min, max, onValueChange, ...rest } = props;
  return (
    <FormField {...rest}>
      {(field, a) => (
        <Input
          {...field}
          onChange={(e) => {
            field.onChange(e);
            onValueChange?.(e.target.value);
          }}
          value={(field.value as string | null | undefined) ?? ""}
          id={a.id}
          type="date"
          min={min}
          max={max}
          disabled={props.disabled}
          aria-invalid={a.invalid || undefined}
          aria-describedby={a.describedBy}
          className="num"
        />
      )}
    </FormField>
  );
}

export function TimeField<T extends FieldValues>({ step = 300, ...props }: FieldBaseProps<T> & { step?: number }) {
  return (
    <FormField {...props}>
      {(field, a) => (
        <Input
          {...field}
          value={(field.value as string | null | undefined) ?? ""}
          id={a.id}
          type="time"
          step={step}
          disabled={props.disabled}
          aria-invalid={a.invalid || undefined}
          aria-describedby={a.describedBy}
          className="num"
        />
      )}
    </FormField>
  );
}

/** 日時（YYYY-MM-DDTHH:mm） */
export function DateTimeField<T extends FieldValues>(props: FieldBaseProps<T> & { min?: string; max?: string }) {
  const { min, max, ...rest } = props;
  return (
    <FormField {...rest}>
      {(field, a) => (
        <Input
          {...field}
          value={(field.value as string | null | undefined) ?? ""}
          id={a.id}
          type="datetime-local"
          step={300}
          min={min}
          max={max}
          disabled={props.disabled}
          aria-invalid={a.invalid || undefined}
          aria-describedby={a.describedBy}
          className="num"
        />
      )}
    </FormField>
  );
}

/** オン・オフの切り替え（有効／無効など） */
export function SwitchField<T extends FieldValues>({ onLabel = "有効", offLabel = "無効", ...props }: FieldBaseProps<T> & { onLabel?: string; offLabel?: string }) {
  return (
    <FormField {...props}>
      {(field, a) => (
        <div className="flex h-8 items-center gap-2">
          <Switch
            ref={field.ref}
            id={a.id}
            checked={Boolean(field.value)}
            onCheckedChange={field.onChange}
            onBlur={field.onBlur}
            disabled={props.disabled}
            aria-describedby={a.describedBy}
          />
          <span className="text-sm text-muted-foreground">{field.value ? onLabel : offLabel}</span>
        </div>
      )}
    </FormField>
  );
}
