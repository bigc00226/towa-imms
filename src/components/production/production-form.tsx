"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Plus, RotateCcw, Send, Trash2 } from "lucide-react";
import { useFieldArray, useFormState, useWatch, type UseFormReturn } from "react-hook-form";
import { toast } from "sonner";
import { Callout } from "@/components/common/callout";
import type { ComboboxOption } from "@/components/forms/combobox";
import { ComboboxField, DateField, NumberField, SelectField, TextareaField, TextField } from "@/components/forms/form-fields";
import { applyRunResult, FormActions, FormSection } from "@/components/forms/form-layout";
import { useDocumentForm } from "@/components/forms/use-document-form";
import { departmentOptions, employeeOptions, nameById, processOptions, productOptions } from "@/components/masters/options";
import { MaterialNeedsTable } from "@/components/purchasing/material-needs";
import { num } from "@/components/sales/sales-parts";
import { Button } from "@/components/ui/button";
import { roundQty } from "@/lib/calculations/money";
import { standardMinutes } from "@/lib/calculations/progress";
import { formatDuration } from "@/lib/calculations/time";
import { countBusinessDays, nextBusinessDay, parseDate, toISODate } from "@/lib/dates";
import { formatDate, formatDateTime, formatNumber, formatQty } from "@/lib/formatting";
import { PRIORITY } from "@/lib/status";
import { MAX_STEPS, PRIORITIES, productionOrderSchema, type ProductionOrderFormValues, type ProductionOrderInput } from "@/lib/validation/production";
import { stepActualsOf, stepTimeOf } from "@/selectors/production";
import { lineFulfillment } from "@/selectors/sales";
import { createProductionOrder, defaultAssignee, productionQtyLimit, releaseProductionOrder, scheduleSteps, stepsFromRouting, updateProductionOrder } from "@/services/production";
import { useDbStore, useRun, useToday } from "@/stores/db-store";
import type { ID, ISODate } from "@/types/common";
import type { Database } from "@/types/database";
import type { Priority, ProductionOrder } from "@/types/transactions";

type StepValues = NonNullable<ProductionOrderFormValues["steps"]>[number];
type ProductionFormApi = UseFormReturn<ProductionOrderFormValues, unknown, ProductionOrderInput>;

/** 新規登録画面に URL で渡す初期値（受注の明細・製品マスタから） */
export interface ProductionPreset {
  salesOrderLineId?: ID | null;
  productId?: ID | null;
}

function routingSteps(db: Database, productId: ID): StepValues[] {
  return stepsFromRouting(db, productId).map((s) => ({ processId: s.processId, assigneeId: s.assigneeId, setupMinutes: s.setupMinutes, minutesPerUnit: s.minutesPerUnit, note: "" }));
}

function firstBusinessDay(db: Database, today: ISODate): ISODate {
  return toISODate(nextBusinessDay(parseDate(today), new Set(db.settings.companyHolidays)));
}

/** 製品の最初の工程の担当部門（なければ最初の製造部門） */
function defaultDepartment(db: Database, productId: ID | undefined): ID {
  const product = db.products.find((p) => p.id === productId);
  const process = db.processes.find((p) => p.id === product?.routing[0]?.processId);
  const dept = db.departments.find((d) => d.id === process?.departmentId && d.active);
  return dept?.id ?? db.departments.find((d) => d.active && d.kind === "production")?.id ?? "";
}

/** 納期までの営業日と製品の標準製造日数から、優先度の目安を決める */
function priorityForDue(db: Database, productId: ID, start: ISODate, due: ISODate | null): Priority {
  if (!due) return "normal";
  const product = db.products.find((p) => p.id === productId);
  const holidays = new Set(db.settings.companyHolidays);
  const span = due >= start ? countBusinessDays(start, due, holidays) - 1 : -countBusinessDays(due, start, holidays);
  const slack = span - (product?.leadTimeDays ?? 0);
  return slack < 0 ? "urgent" : slack < 3 ? "high" : "normal";
}

function lineContext(db: Database, lineId: ID | null | undefined) {
  if (!lineId) return null;
  const order = db.salesOrders.find((o) => o.lines.some((l) => l.id === lineId));
  const line = order?.lines.find((l) => l.id === lineId);
  if (!order || !line) return null;
  return { order, line };
}

function newValues(db: Database, today: ISODate, preset: ProductionPreset): ProductionOrderFormValues {
  const start = firstBusinessDay(db, today);
  const me = db.employees.find((e) => e.id === db.settings.currentUserId && e.active)?.id ?? null;
  const ctx = lineContext(db, preset.salesOrderLineId);
  if (ctx && !ctx.order.cancelled) {
    const limit = productionQtyLimit(db, ctx.line.id);
    const product = db.products.find((p) => p.id === ctx.line.productId && p.active);
    if (product && limit && limit.base > 0) {
      return {
        salesOrderId: ctx.order.id,
        salesOrderLineId: ctx.line.id,
        productId: product.id,
        quantity: Math.ceil(limit.base - 1e-9),
        plannedStart: start,
        plannedEnd: null,
        departmentId: defaultDepartment(db, product.id),
        managerId: db.employees.some((e) => e.id === ctx.order.productionManagerId && e.active) ? ctx.order.productionManagerId : me,
        priority: priorityForDue(db, product.id, start, ctx.line.confirmedDate),
        note: "",
        steps: routingSteps(db, product.id),
      };
    }
  }
  const product = db.products.find((p) => p.id === preset.productId && p.active);
  return {
    salesOrderId: null,
    salesOrderLineId: null,
    productId: product?.id ?? "",
    quantity: null,
    plannedStart: start,
    plannedEnd: null,
    departmentId: defaultDepartment(db, product?.id),
    managerId: me,
    priority: "normal",
    note: "",
    steps: product ? routingSteps(db, product.id) : [],
  };
}

function orderToValues(db: Database, order: ProductionOrder): ProductionOrderFormValues {
  return {
    salesOrderId: order.salesOrderId,
    salesOrderLineId: order.salesOrderLineId,
    productId: order.productId,
    quantity: order.quantity,
    plannedStart: order.plannedStart,
    // 完了予定日は、工程から自動で決めたものかどうかを区別していないので、そのまま入れる
    plannedEnd: order.plannedEnd,
    departmentId: order.departmentId,
    managerId: order.managerId,
    priority: order.priority,
    note: order.note,
    steps: order.steps.map((s, i) => ({
      id: s.id,
      processId: s.processId,
      assigneeId: s.assigneeId,
      ...stepTimeOf(db, order, s, i),
      plannedStart: s.plannedStart,
      plannedEnd: s.plannedEnd,
      note: s.note,
    })),
  };
}

export function ProductionForm({ order, preset = {} }: { order?: ProductionOrder; preset?: ProductionPreset }) {
  const router = useRouter();
  const run = useRun();
  const today = useToday();
  const db = useDbStore((s) => s.db);
  const [defaults] = useState<ProductionOrderFormValues>(() => {
    const current = useDbStore.getState().db;
    return order ? orderToValues(current, order) : newValues(current, today, preset);
  });
  const { form, dirty, submitting, handle } = useDocumentForm({ schema: productionOrderSchema, defaultValues: defaults });
  const control = form.control;

  const lineId = useWatch({ control, name: "salesOrderLineId" });
  const productId = useWatch({ control, name: "productId" });
  const quantity = num(useWatch({ control, name: "quantity" }));
  const ctx = lineContext(db, lineId);
  const limit = useMemo(() => (lineId ? productionQtyLimit(db, lineId, order?.id) : null), [db, lineId, order?.id]);
  const product = db.products.find((p) => p.id === productId);
  const unit = nameById(db.units, product?.unitId);
  const started = useMemo(() => (order ? order.steps.some((s) => stepActualsOf(db, s.id).records > 0) : false), [db, order]);

  // 手配元に選べる受注明細（取消でない受注の、未手配がある明細）
  const lineOptions: ComboboxOption[] = useMemo(() => {
    if (order) return [];
    const customers = new Map(db.customers.map((c) => [c.id, c.shortName || c.name]));
    const options: ComboboxOption[] = [];
    for (const so of [...db.salesOrders].sort((a, b) => b.number.localeCompare(a.number))) {
      if (so.cancelled) continue;
      for (const l of so.lines) {
        const f = lineFulfillment(db, l);
        if (f.unarrangedQty <= 0) continue;
        const p = db.products.find((x) => x.id === l.productId);
        if (!p?.active) continue;
        options.push({
          value: l.id,
          label: `${so.number}　${l.itemName}`,
          description: `${customers.get(so.customerId) ?? ""}・未手配 ${formatQty(f.unarrangedQty, nameById(db.units, p.unitId))}・納期 ${formatDate(l.confirmedDate, "M/d")}`,
          group: customers.get(so.customerId) ?? "",
        });
      }
    }
    return options;
  }, [db, order]);

  const onLineChange = (value: string | null) => {
    const opts = { shouldDirty: true, shouldValidate: form.formState.isSubmitted };
    const c = lineContext(db, value);
    if (!c) {
      form.setValue("salesOrderId", null, opts);
      return;
    }
    const l = productionQtyLimit(db, c.line.id);
    form.setValue("salesOrderId", c.order.id, opts);
    if (form.getValues("productId") !== c.line.productId) {
      form.setValue("productId", c.line.productId, opts);
      form.setValue("steps", routingSteps(db, c.line.productId), opts);
      form.setValue("departmentId", defaultDepartment(db, c.line.productId), opts);
    }
    if (l) form.setValue("quantity", Math.ceil(l.base - 1e-9), opts);
    form.setValue("priority", priorityForDue(db, c.line.productId, form.getValues("plannedStart") || today, c.line.confirmedDate), opts);
    if (c.order.productionManagerId && db.employees.some((e) => e.id === c.order.productionManagerId && e.active)) form.setValue("managerId", c.order.productionManagerId, opts);
  };

  const onProductChange = (value: string | null) => {
    if (!value) return;
    const opts = { shouldDirty: true, shouldValidate: form.formState.isSubmitted };
    form.setValue("steps", routingSteps(db, value), opts);
    form.setValue("departmentId", defaultDepartment(db, value), opts);
  };

  const submit = handle((values, intent) => {
    const release = intent === "release";
    if (order) {
      const result = run(updateProductionOrder, { ...values, id: order.id });
      if (!applyRunResult(form, result)) return false;
      if (release && order.status === "planned") {
        const released = run(releaseProductionOrder, { id: order.id });
        if (!released.ok) {
          toast.error(`変更は保存しましたが、指示を発行できませんでした：${released.error}`);
          router.push(`/production/${order.id}`);
          return true;
        }
        toast.success(`生産指示 ${order.number} を保存し、製造指示を発行しました`);
      } else {
        toast.success(`生産指示 ${order.number} を保存しました`);
      }
      router.push(`/production/${order.id}`);
      return true;
    }
    const result = run(createProductionOrder, { ...values, release });
    if (!applyRunResult(form, result)) return false;
    const number = useDbStore.getState().db.productionOrders.find((p) => p.id === result.value)?.number ?? "";
    toast.success(release ? `生産指示 ${number} を登録し、製造指示を発行しました` : `生産指示 ${number} を計画として登録しました`);
    router.push(`/production/${result.value}`);
    return true;
  });

  const quantityHint = (() => {
    if (limit) {
      const own = order ? "（この指示の未完成分を含む）" : "";
      return `受注の未手配 ${formatQty(limit.base, unit)}${own}と予備 ${formatNumber(limit.spare)} の合計 ${formatQty(limit.max, unit)} まで`;
    }
    if (product) return "受注と紐付けない見込生産です。完成品は在庫になります";
    return undefined;
  })();

  const isPlanned = !order || order.status === "planned";

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      {order && started && (
        <Callout tone="info" title="作業実績がある生産指示です">
          実績のある工程は削除・工程の種類の変更ができません。生産数量は最初の工程の実績数と完成入庫済みの数以上にしてください。工程の予定日時は自動では割り付け直しません。
        </Callout>
      )}
      <FormSection title="生産の内容">
        <ComboboxField
          control={control}
          name="salesOrderLineId"
          label="手配元の受注明細"
          options={order ? (ctx ? [{ value: ctx.line.id, label: `${ctx.order.number}　${ctx.line.itemName}` }] : []) : lineOptions}
          clearable={!order}
          placeholder="見込生産（受注と紐付けない）"
          onValueChange={onLineChange}
          disabled={!!order}
          description={order ? "紐付ける受注は変更できません" : ctx ? `納期 ${formatDate(ctx.line.confirmedDate)}・受注数量 ${formatQty(ctx.line.quantity, unit)}` : "未手配の数がある受注明細を選べます"}
          className="lg:col-span-2"
        />
        <ComboboxField
          control={control}
          name="productId"
          label="製品"
          required
          options={productOptions(db, [order?.productId, ctx?.line.productId])}
          placeholder="製品を選んでください"
          onValueChange={onProductChange}
          disabled={!!order || !!ctx}
          description={order ? "製品は変更できません" : ctx ? "受注明細の製品です" : product ? `標準製造日数 ${product.leadTimeDays}営業日` : undefined}
        />
        <NumberField control={control} name="quantity" label="生産数量" required suffix={unit || "個"} maxDecimals={0} description={quantityHint} />
        <DateField control={control} name="plannedStart" label="開始予定日" required />
        <DateField control={control} name="plannedEnd" label="完了予定日" description="未入力なら、工程の予定から自動で決めます" />
        <SelectField control={control} name="departmentId" label="担当部署" required options={departmentOptions(db, "production", order?.departmentId)} placeholder="選んでください" />
        <ComboboxField control={control} name="managerId" label="生産担当" options={employeeOptions(db, order?.managerId)} clearable placeholder="選んでください" />
        <SelectField control={control} name="priority" label="優先度" required options={PRIORITIES.map((p) => ({ value: p, label: PRIORITY[p].label }))} description={ctx && !order ? "納期までの営業日と標準製造日数から目安を入れています" : undefined} />
        <TextareaField control={control} name="note" label="備考（製造指示書に載ります）" className="sm:col-span-2 lg:col-span-3" rows={3} placeholder="例：初品は寸法検査成績書を添付" />
      </FormSection>

      <StepsEditor form={form} db={db} order={order} started={started} />

      <section className="rounded-lg border bg-card" aria-label="必要な材料">
        <header className="border-b px-4 py-2.5">
          <h2 className="text-sm font-semibold">必要な材料</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">製品マスタの材料構成 × 生産数量。材料出庫は生産指示の詳細画面から行います</p>
        </header>
        <div className="p-4">
          <MaterialNeedsTable
            needs={(product?.bom ?? []).map((b) => ({ materialId: b.materialId, required: roundQty(b.quantityPerUnit * quantity) }))}
            empty={product ? (quantity > 0 ? "この製品には材料が登録されていません" : "生産数量を入れると、必要な材料を計算します") : "製品を選ぶと、必要な材料を計算します"}
            productionOrderId={order?.id}
          />
        </div>
      </section>

      <FormActions
        dirty={dirty}
        submitting={submitting}
        cancelHref={order ? `/production/${order.id}` : "/production"}
        submitLabel={order ? "変更を保存する" : "計画として保存"}
        submitVariant={order ? "default" : "outline"}
        extra={
          isPlanned ? (
            <Button type="submit" variant={order ? "outline" : "default"} disabled={submitting} data-intent="release" className={order ? undefined : "order-last"}>
              <Send className="size-4" />
              {order ? "保存して指示を発行" : "登録して指示を発行"}
            </Button>
          ) : undefined
        }
      />
    </form>
  );
}

/* ───────── 工程 ───────── */

function StepsEditor({ form, db, order, started }: { form: ProductionFormApi; db: Database; order?: ProductionOrder; started: boolean }) {
  const control = form.control;
  const { fields, append, remove, move, replace } = useFieldArray({ control, name: "steps" });
  const steps = useWatch({ control, name: "steps" }) ?? [];
  const productId = useWatch({ control, name: "productId" });
  const quantity = num(useWatch({ control, name: "quantity" }));
  const plannedStart = useWatch({ control, name: "plannedStart" });
  const { errors } = useFormState({ control, name: "steps" });
  const listError = errors.steps?.root?.message ?? errors.steps?.message;

  const recordsOf = useMemo(() => {
    const map = new Map<ID, number>();
    for (const s of order?.steps ?? []) map.set(s.id, stepActualsOf(db, s.id).records);
    return map;
  }, [db, order]);

  const minutes = steps.map((s) => standardMinutes(num(s?.setupMinutes), num(s?.minutesPerUnit), quantity));
  const totalMinutes = minutes.reduce((a, b) => a + b, 0);

  // 新規、または着手前で開始日・数量・工程が変わったときは、保存時に予定を割り付け直す
  const changed =
    !order ||
    plannedStart !== order.plannedStart ||
    quantity !== order.quantity ||
    steps.length !== order.steps.length ||
    steps.some((s, i) => s?.id !== order.steps[i]?.id || s?.processId !== order.steps[i]?.processId || minutes[i] !== order.steps[i]?.standardMinutes);
  const reschedule = !started && changed;
  // 工程の数は多くても20なので、毎回計算する
  const preview =
    reschedule && plannedStart && /^d{4}-d{2}-d{2}$/.test(plannedStart)
      ? scheduleSteps(
          minutes.map((m) => ({ standardMinutes: m })),
          plannedStart,
          new Set(db.settings.companyHolidays),
        )
      : null;

  const resetToRouting = () => {
    if (!productId) return;
    replace(routingSteps(db, productId));
  };

  const options = processOptions(
    db,
    steps.map((s) => s?.processId),
  );
  const assignees = employeeOptions(db, ...steps.map((s) => s?.assigneeId));

  return (
    <FormSection
      title={`工程（${fields.length}）`}
      description={
        <>
          作業する順に並べます。計画工数 = 段取時間 + 1個あたりの時間 × 生産数量。合計 <span className="num font-medium text-foreground">{formatDuration(totalMinutes)}</span>（時間:分）
          {reschedule ? "。予定日時は保存するときに開始予定日から就業時間（8:30〜17:30、昼休み1時間）に割り付けます" : ""}
        </>
      }
      actions={
        <div className="flex shrink-0 gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={resetToRouting} disabled={!productId || started} title={started ? "作業実績があるため標準工程に戻せません" : undefined}>
            <RotateCcw className="size-3.5" />
            標準工程に戻す
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              const processId = options[0]?.value ?? "";
              append({ processId, assigneeId: processId ? defaultAssignee(db, processId, fields.length) : null, setupMinutes: 0, minutesPerUnit: 0, note: "" });
            }}
            disabled={fields.length >= MAX_STEPS}
          >
            <Plus className="size-3.5" />
            工程を追加
          </Button>
        </div>
      }
    >
      <div className="col-span-full overflow-x-auto">
        {listError && (
          <p role="alert" className="mb-2 text-xs text-destructive">
            {String(listError)}
          </p>
        )}
        {fields.length === 0 ? (
          <p className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">{productId ? "工程がありません。「工程を追加」から設定してください。" : "製品を選ぶと、製品マスタの標準工程が入ります。"}</p>
        ) : (
          <table className="w-full min-w-[1120px] text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th className="w-12 pb-2 font-medium">番号</th>
                <th className="w-40 pb-2 font-medium">工程</th>
                <th className="w-44 pb-2 font-medium">担当者</th>
                <th className="w-24 pb-2 font-medium">段取時間</th>
                <th className="w-28 pb-2 font-medium">1個あたり</th>
                <th className="w-20 pr-3 pb-2 text-right font-medium">計画工数</th>
                <th className="w-40 pb-2 font-medium">予定</th>
                <th className="pb-2 font-medium">指示事項</th>
                <th className="w-24 pb-2" aria-label="操作" />
              </tr>
            </thead>
            <tbody>
              {fields.map((f, i) => {
                const step = steps[i];
                const n = i + 1;
                const records = step?.id ? (recordsOf.get(step.id) ?? 0) : 0;
                const locked = records > 0;
                const start = preview?.[i]?.plannedStart ?? step?.plannedStart;
                const end = preview?.[i]?.plannedEnd ?? step?.plannedEnd;
                return (
                  <tr key={f.id} className="border-b align-top last:border-b-0">
                    <td className="num pt-2.5 text-muted-foreground">{n * 10}</td>
                    <td className="py-1.5 pr-3">
                      <SelectField
                        control={control}
                        name={`steps.${i}.processId`}
                        label={`工程（${n}番目）`}
                        hideLabel
                        options={options}
                        placeholder="選んでください"
                        disabled={locked}
                      />
                      {locked && <p className="mt-1 text-[11px] text-muted-foreground">作業実績 {records}件</p>}
                    </td>
                    <td className="py-1.5 pr-3">
                      <ComboboxField control={control} name={`steps.${i}.assigneeId`} label={`担当者（${n}番目）`} hideLabel options={assignees} clearable placeholder="未定" />
                    </td>
                    <td className="py-1.5 pr-3">
                      <NumberField control={control} name={`steps.${i}.setupMinutes`} label={`段取時間（${n}番目）`} hideLabel suffix="分" maxDecimals={0} />
                    </td>
                    <td className="py-1.5 pr-3">
                      <NumberField control={control} name={`steps.${i}.minutesPerUnit`} label={`1個あたりの時間（${n}番目）`} hideLabel suffix="分" maxDecimals={2} />
                    </td>
                    <td className="num pt-2 pr-3 text-right">{formatDuration(minutes[i] ?? 0)}</td>
                    <td className="num pt-1.5 pr-3 text-xs leading-relaxed text-muted-foreground">
                      {start && end ? (
                        <>
                          <p>{formatDateTime(start)}〜</p>
                          <p>{formatDateTime(end)}</p>
                        </>
                      ) : (
                        "保存時に決めます"
                      )}
                      {preview && order && <p className="text-[11px] text-amber-700">割り付け直し後</p>}
                    </td>
                    <td className="py-1.5 pr-3">
                      <TextField control={control} name={`steps.${i}.note`} label={`指示事項（${n}番目）`} hideLabel maxLength={100} placeholder="任意" />
                    </td>
                    <td className="py-1.5 text-right whitespace-nowrap">
                      <Button type="button" variant="ghost" size="icon-sm" onClick={() => move(i, i - 1)} disabled={i === 0 || started} aria-label={`${n}番目の工程を上へ`}>
                        <ArrowUp className="size-3.5" />
                      </Button>
                      <Button type="button" variant="ghost" size="icon-sm" onClick={() => move(i, i + 1)} disabled={i === fields.length - 1 || started} aria-label={`${n}番目の工程を下へ`}>
                        <ArrowDown className="size-3.5" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        onClick={() => remove(i)}
                        disabled={fields.length === 1 || locked}
                        aria-label={`${n}番目の工程を削除`}
                        title={locked ? "作業実績がある工程は削除できません" : undefined}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </FormSection>
  );
}
